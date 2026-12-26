'use strict';

const path = require('node:path');
const { formulaMessage } = require('./formula-errors');

const cancelled = () => Object.assign(new Error('Formula OCR cancelled'), { isCancellation: true });
const unavailable = () => new Error('formula-worker-failed');
const timeout = () => new Error('formula-ocr-timeout');

// Never pass a native diagnostic, file path or input back to the UI.
function failure(code) {
  if (code === 'ENOENT' || code === 'formula-model-missing') {
    return Object.assign(new Error('formula-model-missing'), { code: 'ENOENT' });
  }
  return formulaMessage(code) ? new Error(code) : unavailable();
}

function launch(modelDir, fork, onExit, onStalled) {
  const child = fork(path.join(__dirname, 'formula-worker.js'), [modelDir], {
    env: { PATH: '/usr/bin:/bin' }, stdio: 'ignore', serviceName: 'Slipstream Formula OCR',
  });
  let closing = false, stalled = false, pending, sequence = 0, finish, watchdog;
  const stopped = new Promise(resolve => { finish = resolve; });

  function settle(error, value) {
    if (!pending) return;
    const task = pending;
    pending = null;
    clearTimeout(task.timer);
    if (error) task.reject(error);
    else task.resolve(value);
  }

  function stop(error = cancelled()) {
    if (closing) return stopped;
    closing = true;
    settle(error);
    // Do not accumulate a second set of weights if termination is delayed.
    // Until the OS confirms exit, fail new work within a bounded interval.
    watchdog = setTimeout(() => {
      stalled = true;
      finish();
      onStalled();
    }, 2000);
    watchdog.unref?.();
    // A card can close between fork() and the native spawn notification.
    const kill = () => {
      try { return child.kill(); } catch { return false; }
    };
    if (!kill()) child.once('spawn', kill);
    return stopped;
  }

  child.once('exit', () => {
    clearTimeout(watchdog);
    closing = true;
    settle(unavailable());
    finish();
    onExit();
  });
  child.on('error', () => stop(unavailable()));
  child.on('message', message => {
    if (!pending || message?.id !== pending.id) return;
    if (message.error) {
      const error = failure(message.error);
      // A single illegible glyph does not invalidate a loaded model.
      if (['formula-invalid-latex', 'formula-token-limit'].includes(error.message)) settle(error);
      else stop(error);
      return;
    }
    const value = message.result;
    const valid = pending.kind === 'detect' ? value instanceof Float32Array
      : typeof value?.latex === 'string' && Number.isFinite(value.confidence);
    if (!valid) stop(unavailable());
    else settle(null, value);
  });

  function request(kind, input, deadline) {
    const remaining = deadline - Date.now();
    if (closing || pending) throw unavailable();
    if (!(remaining > 0)) throw timeout();
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending = { id, kind, resolve, reject, timer: setTimeout(() => stop(timeout()), remaining) };
      try { child.postMessage({ id, kind, input, deadline }); } catch { stop(unavailable()); }
    });
  }
  return { request, stop, get closing() { return closing; }, get stalled() { return stalled; } };
}

// Keep a whole image (including any confirmation crops) on one process.
// A queued cancellation must release the image without touching the active job.
function createFormulaRuntime(modelDir, { fork = (...args) => require('electron').utilityProcess.fork(...args) } = {}) {
  const waiting = new Set();
  let worker, current, idle, pressure = false;

  function setMemoryPressure(active) {
    pressure = active;
    if (active && !current) worker?.stop();
  }

  // Lifetime callbacks belong to the runtime, not the first image that
  // happened to start it. Never retain a completed screenshot on the worker.
  function onExit() {
    if (current) current.failed = true;
    worker = null;
    drain();
  }

  function onStalled() {
    for (const job of waiting) {
      job.signal?.removeEventListener('abort', job.cancel);
      job.reject(unavailable());
    }
    waiting.clear();
  }

  async function drain() {
    if (current) return;
    clearTimeout(idle);
    if (worker?.stalled) return onStalled();
    if (worker?.closing) return; // exit notification resumes the queue
    const job = waiting.values().next().value;
    if (!job) {
      if (worker) {
        idle = setTimeout(() => worker?.stop(), pressure ? 1000 : 45000);
        idle.unref?.();
      }
      return;
    }
    current = job;
    waiting.delete(job);
    function send(kind, input, deadline) {
      if (current !== job || job.cancelled) throw cancelled();
      if (job.failed) throw unavailable();
      if (!worker) {
        try { worker = launch(modelDir, fork, onExit, onStalled); } catch { throw unavailable(); }
      }
      return worker.request(kind, input, deadline);
    }
    try {
      const value = await job.operation({
        warm: Boolean(worker),
        detect: (input, deadline) => send('detect', input, deadline),
        crop: (input, deadline) => send('crop', input, deadline),
      });
      job.resolve(value);
    } catch (error) { job.reject(error); }
    finally {
      job.signal?.removeEventListener('abort', job.cancel);
      current = null;
      drain();
    }
  }

  function run(signal, operation) {
    if (signal?.aborted) return Promise.reject(cancelled());
    return new Promise((resolve, reject) => {
      const job = { signal, operation, resolve, reject, cancel() {
        job.cancelled = true;
        waiting.delete(job);
        signal?.removeEventListener('abort', job.cancel);
        if (current === job) worker?.stop();
        reject(cancelled());
      } };
      waiting.add(job);
      signal?.addEventListener('abort', job.cancel, { once: true });
      drain();
    });
  }

  function cleanup() {
    clearTimeout(idle);
    for (const job of waiting) job.cancel();
    current?.cancel();
    return worker?.stop() ?? Promise.resolve();
  }
  return { run, setMemoryPressure, cleanup };
}

module.exports = { createFormulaRuntime };
