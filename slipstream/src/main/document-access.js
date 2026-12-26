'use strict';

const path = require('node:path');

// macOS may suspend an open() indefinitely during its privacy dialog. Even
// detached promises on Node's shared thread pool can then prevent app.quit().
// The helper opens and closes a directory only. It never performs a write.
function createDocumentAccess(directory, {
  fork = (...args) => require('electron').utilityProcess.fork(...args),
} = {}) {
  let current, closed = false;

  function start() {
    const child = fork(path.join(__dirname, 'document-access-check.js'), [], {
      serviceName: 'Slipstream Documents', stdio: 'ignore', env: { PATH: '/usr/bin:/bin' },
    });
    const pending = Promise.withResolvers();
    current = pending;
    const timer = setTimeout(() => finish('waiting'), 45000);
    timer.unref?.();
    function stop() {
      try { return child.kill(); } catch { return false; }
    }
    function finish(status, exited = false) {
      if (current !== pending) return;
      current = null;
      clearTimeout(timer);
      if (!exited && !stop()) child.once('spawn', stop);
      pending.resolve(status);
    }
    pending.cancel = () => finish('unavailable');
    child.once('exit', () => finish('unavailable', true));
    child.on('error', pending.cancel);
    child.once('message', value => finish(value === 'ready' || value === 'denied' ? value : 'unavailable'));
    try { child.postMessage(directory); } catch { pending.cancel(); }
    return pending;
  }

  async function check({ quick = false } = {}) {
    if (closed) throw new Error('documents-unavailable');
    let pending;
    try { pending = current || start(); }
    catch { throw new Error('documents-unavailable'); }
    // A saved-card match is optional. A write must never be queued behind
    // a permission prompt after the user has left or seen a failure.
    let timer;
    const result = quick ? await Promise.race([pending.promise, new Promise(resolve => {
      timer = setTimeout(() => resolve('waiting'), 750);
    })]) : await pending.promise;
    clearTimeout(timer);
    if (closed) throw new Error('documents-unavailable');
    if (result !== 'ready') throw new Error('documents-' + result);
  }

  return {
    check,
    dispose() {
      closed = true;
      current?.cancel();
    },
  };
}

function documentIssue(error) {
  if (error?.message === 'documents-denied' || ['EACCES', 'EPERM'].includes(error?.code)) return 'denied';
  if (error?.message === 'documents-waiting') return 'waiting';
  return '';
}

module.exports = { createDocumentAccess, documentIssue };
