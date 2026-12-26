'use strict';

const fs = require('node:fs/promises');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { verifyPack, manifest } = require('./pack');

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

async function startServer(signal) {
  const { executable, weights, vision } = await verifyPack(undefined, { signal });
  const dir = await fs.mkdtemp('/tmp/slipstream-');
  const socketPath = dir + '/model.sock';
  const child = spawn('/bin/sh', ['-c', RUN_UNTIL_EOF, 'slipstream-local', executable,
    '--host', socketPath, '--offline', '--no-ui', '--log-disable', '--no-chat-input-special',
    '--alias', manifest.model, '--parallel', '1', '--ctx-size', '8192', '-m', weights, '--mmproj', vision,
    '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0', '--flash-attn', 'on',
    '--reasoning', 'off', '--cache-ram', '0', '--no-cache-prompt', '--no-cache-idle-slots',
    '--no-warmup', '--threads', '4',
  ], { cwd: dir, stdio: ['pipe', 'ignore', 'ignore'], env: { PATH: '/usr/bin:/bin', HOME: dir, TMPDIR: dir } });
  let stopped = false;
  const close = () => { if (!stopped) child.stdin.end(); stopped = true; };
  child.stdin.on('error', close);
  child.on('error', close);
  child.once('close', () => {
    stopped = true;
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
    close();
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

// Share a single boot and one inference slot. The card owns only its request.
// Releasing the last card schedules an unload even if it cancelled at startup.
function createEngine({ start = startServer, idleMs = 45000 } = {}) {
  let current = null;
  let underPressure = false;
  function close() {
    if (!current) return;
    const state = current;
    current = null;
    clearTimeout(state.timer);
    state.controller.abort();
    state.instance?.close();
  }

  function setMemoryPressure(active) {
    underPressure = active;
    if (active && current?.users === 0) close();
  }

  function boot() {
    const state = { controller: new AbortController(), users: 0 };
    current = state;
    state.ready = start(state.controller.signal).then(instance => {
      state.instance = instance;
      if (state.controller.signal.aborted) instance.close();
      return instance;
    }, error => {
      if (current === state) current = null;
      throw error;
    });
    return state;
  }

  async function use(operation, signal, prepare) {
    signal?.throwIfAborted();
    const state = current || boot();
    const preparation = prepare && new AbortController();
    const requestSignal = AbortSignal.any([signal, state.controller.signal, preparation?.signal].filter(Boolean));
    let connected = false;
    state.users++;
    clearTimeout(state.timer);
    try {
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
        current = null;
        state.instance.close();
      }
      throw error;
    } finally {
      preparation?.abort();
      state.users--;
      if (!state.users && current === state) {
        // Even under pressure leave one short handoff between transcription
        // and translation. Never abort another card, including during boot.
        state.timer = setTimeout(close, underPressure ? Math.min(1000, idleMs) : idleMs);
        state.timer.unref();
      }
    }
  }
  return { use, close, setMemoryPressure };
}

module.exports = { createEngine, completionEvents };
