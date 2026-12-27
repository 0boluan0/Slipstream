'use strict';

const fs = require('node:fs/promises');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { verifyPack, manifest, verifyHandwriting, handwriting,
  verifyFormula, formula, verifyUniMumer, unimumer } = require('./pack');

// Only these internal profiles can select a verifier and model alias.
const profiles = new Map([
  ['reader', { verify: verifyPack, pack: manifest }],
  ['text', { verify: verifyPack, pack: manifest }],
  ['handwriting', { verify: verifyHandwriting, pack: handwriting }],
  ['ink-formula', { verify: verifyFormula, pack: formula }],
  ['ink-unimumer', { verify: verifyUniMumer, pack: unimumer }],
]);
const { modelMemory } = require('../model-memory');

function request(socketPath, path, payload, signal) {
  signal.throwIfAborted();
  const data = payload ? JSON.stringify(payload) : '';
  return new Promise((resolve, reject) => {
    const req = http.request({
      socketPath, path, method: data ? 'POST' : 'GET', signal, agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
    }, response => {
      if (response.statusCode === 200) return resolve(response);
      response.destroy();
      reject(new Error(response.statusCode === 400 ? 'local-reader-too-large' : 'local-reader-unavailable'));
    });
    req.on('error', reject);
    req.end(data);
  });
}

async function* completionEvents(response) {
  let buffer = '', count = 0;
  for await (const chunk of response) {
    count += chunk.length;
    if (count > 3_500_000) throw new Error('local-reader-invalid');
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line || line.startsWith(':')) continue;
      if (!line.startsWith('data:')) throw new Error('local-reader-invalid');
      const raw = line.slice(5).trim();
      if (raw === '[DONE]') return;
      let event;
      try { event = JSON.parse(raw); } catch { throw new Error('local-reader-invalid'); }
      if (!event || event.error || typeof event !== 'object') throw new Error('local-reader-invalid');
      yield event;
    }
  }
  throw new Error('local-reader-incomplete');
}

// The pipe is kept open only by the Electron main process. EOF stops the
// server even on an unexpected app exit. No user data is interpolated here.
const RUN_UNTIL_EOF = [
  '"$@" </dev/null &',
  'worker=$!',
  'trap "kill $worker 2>/dev/null" EXIT',
  'IFS= read -r line || :',
  'kill "$worker" 2>/dev/null || :',
  'wait "$worker"',
  'trap - EXIT',
  // The parent might already be gone when the final socket closes.
  '/bin/rm -f ./model.sock',
  '/bin/rmdir "$PWD" 2>/dev/null || :',
].join('\n');

async function startServer(signal, profile, onVerified) {
  const { verify, pack } = profiles.get(profile);
  const { executable, weights, vision } = await verify(undefined, { signal });
  signal.throwIfAborted();
  onVerified();
  const dir = await fs.mkdtemp('/tmp/slipstream-');
  const socketPath = dir + '/model.sock';
  const child = spawn('/bin/sh', ['-c', RUN_UNTIL_EOF, 'slipstream-local', executable,
    '--host', socketPath, '--offline', '--no-ui', '--log-disable', '--no-chat-input-special',
    '--alias', pack.model, '--parallel', '1', '--ctx-size', '8192', '-m', weights,
    ...(profile === 'text' ? [] : ['--mmproj', vision]),
    '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0', '--flash-attn', 'on',
    '--reasoning', 'off', '--cache-ram', '0', '--no-cache-prompt', '--no-cache-idle-slots',
    '--no-warmup', '--threads', '4',
  ], { cwd: dir, stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin', HOME: dir, TMPDIR: dir } });
  let stopped = false;
  const exited = Promise.withResolvers();
  const close = () => {
    if (!stopped) child.stdin.end();
    stopped = true;
    return exited.promise;
  };
  child.stdin.on('error', close);
  child.on('error', close);
  child.once('close', () => {
    stopped = true;
    exited.resolve();
    fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  });
  try {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(35000)]);
    while (!stopped) {
      deadline.throwIfAborted();
      try {
        const response = await request(socketPath, '/health', null, deadline);
        response.resume();
        break;
      } catch {
        await delay(130, undefined, { signal: deadline });
      }
    }
    signal.throwIfAborted();
    if (stopped) throw new Error('local-reader-unavailable');
    return {
      close,
      async *events(payload, requestSignal) {
        const response = await request(socketPath, '/v1/chat/completions', payload, requestSignal);
        response.setEncoding('utf8');
        try { yield* completionEvents(response); }
        finally { response.destroy(); }
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

function waitForServer(ready, signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    ready.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

// The full reader can answer text too. A text-only worker has no vision
// projector. Handwriting uses a different model and shares neither profile.
function supports(worker, profile) {
  return worker.profile === profile || (worker.profile === 'reader' && profile === 'text');
}

// One process holds the weights. Compatible cards share a boot. Other
// requests wait their turn, including actual exit of the previous process.
function createEngine({ start = startServer, idleMs = 45000 } = {}) {
  let current = null, retiring = null;
  const memory = modelMemory(() => { if (current?.users === 0) retire(); });
  const pending = [];

  function retire(abort = true) {
    if (!current) return;
    const state = current;
    current = null;
    memory.cancel();
    if (abort) state.controller.abort();
    const stopped = state.instance ? Promise.resolve(state.instance.close())
      : state.ready.then(server => server.close(), () => {});
    retiring = stopped;
    stopped.then(() => { if (retiring === stopped) retiring = null; }, () => {});
  }

  function close() {
    for (const job of pending.splice(0)) {
      job.detach();
      job.reject(new DOMException('Stopping', 'AbortError'));
    }
    retire();
  }

  function boot(profile) {
    const state = { profile, controller: new AbortController(), users: 0, stage: 'queued', listeners: new Set() };
    current = state;
    const report = stage => {
      if (current !== state || stage === state.stage) return;
      state.stage = stage;
      for (const listener of state.listeners) listener(stage);
    };
    const launch = async () => {
      state.controller.signal.throwIfAborted();
      report('verifying');
      return start(state.controller.signal, profile, () => report('starting'));
    };
    state.ready = (retiring ? retiring.then(launch) : launch()).then(instance => {
      state.instance = instance;
      report('ready');
      return instance;
    }, error => {
      if (current === state) current = null;
      throw error;
    });
    return state;
  }

  // Keep FIFO order between profiles, batch neighbouring cards of one
  // profile. No image processing or timer for an idle model behind the queue.
  function drain() {
    while (pending.length) {
      const job = pending[0];
      if (current && !supports(current, job.profile)) {
        if (current.users) break;
        retire();
      }
      pending.shift();
      job.detach();
      job.resolve(run(job));
    }
  }

  async function use(operation, signal, prepare, profile = 'reader', { onlyIfIdle = false, onStage } = {}) {
    signal?.throwIfAborted();
    if (!profiles.has(profile)) throw new Error('local-reader-unsupported');
    if (onlyIfIdle && (memory.urgent() || pending.length || !current?.instance
      || !supports(current, profile) || current.users)) return null;
    return new Promise((resolve, reject) => {
      let last;
      const report = stage => {
        if (!onStage || signal?.aborted || stage === last || (!last && stage === 'ready')) return;
        last = stage;
        try { onStage(stage); } catch { /* an observer cannot block other cards */ }
      };
      const job = { operation, signal, prepare, profile, resolve, reject, report };
      const cancel = () => {
        const index = pending.indexOf(job);
        if (index < 0) return;
        pending.splice(index, 1);
        reject(signal.reason);
        drain();
      };
      job.detach = () => signal?.removeEventListener('abort', cancel);
      signal?.addEventListener('abort', cancel, { once: true });
      pending.push(job);
      drain();
      if (pending.includes(job)) report('queued');
    });
  }

  async function run({ profile, operation, signal, prepare, report }) {
    const state = current || boot(profile);
    const preparation = prepare && new AbortController();
    const requestSignal = AbortSignal.any([signal, state.controller.signal, preparation?.signal].filter(Boolean));
    let connected = false;
    state.users++;
    memory.cancel();
    try {
      if (!state.instance) state.listeners.add(report);
      report(state.stage);
      // Prepare the selected image during boot. If either side fails, release
      // this card's work without destroying a server being used by other cards.
      const [server, input] = await Promise.all([
        waitForServer(state.ready, requestSignal),
        prepare && Promise.resolve().then(() => {
          requestSignal.throwIfAborted();
          return prepare(requestSignal);
        }),
      ]);
      requestSignal.throwIfAborted();
      connected = true;
      const result = await operation(server, requestSignal, input);
      requestSignal.throwIfAborted();
      return result;
    } catch (error) {
      // Aborting one stream can itself surface as ECONNRESET. Never retire
      // a shared model or turn this into a failure of the other card.
      requestSignal.throwIfAborted();
      if (connected && current === state && state.instance
        && ['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'EPIPE'].includes(error.code)) {
        // Do not replay a request which might already have streamed text.
        // A user retry must start with a fresh verified process and socket.
        retire(false);
      }
      throw error;
    } finally {
      state.listeners.delete(report);
      preparation?.abort();
      state.users--;
      if (pending.length) drain();
      if (!state.users && current === state) {
        // Even under pressure leave one short handoff between transcription
        // and translation. Never abort another card, including during boot.
        if (state.instance) memory.idle(idleMs);
        else retire(); // No card is waiting for this cold start anymore.
      }
    }
  }
  return { use, close, setMemoryPressure: memory.setMemoryPressure };
}

module.exports = { createEngine, completionEvents };
