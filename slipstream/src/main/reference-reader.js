'use strict';

const { documentIssue } = require('./document-access');

// The active paper and all its definitions share one file across every card.
// Only a request from an open reference window can start a download.
function createReferenceReader(store, publish, hasViewer) {
  let version = 0, firstRead, status = '', until = 0, timer;
  function stopWatching() {
    clearTimeout(timer);
    until = 0;
    if (status === 'requested') status = 'deferred';
  }

  function pending(error, requested = false, delay = 1000) {
    const accepted = error?.message === 'reference-download-requested';
    if (!accepted && error?.message !== 'reference-not-downloaded') return false;
    if (accepted && requested) until = Date.now() + 240000;
    if (!hasViewer()) stopWatching();
    if (until > Date.now()) {
      status = 'requested';
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (hasViewer()) void refresh(false, Math.min(delay * 2, 10000));
        else stopWatching();
      }, delay);
      timer.unref();
    } else {
      status = until || requested ? 'retry' : 'deferred';
      stopWatching();
    }
    return true;
  }

  async function refresh(download = false, delay = 1000) {
    if (!store || (download && !hasViewer())) return;
    const active = ++version;
    let data, failure;
    try { data = await store.read({ download }); }
    catch (error) { failure = error; }
    if (active !== version) return;
    if (data || !pending(failure, download, delay)) {
      stopWatching();
      status = data ? '' : documentIssue(failure) || 'error';
    }
    publish(data);
  }

  const load = () => (firstRead ??= refresh());
  async function open() {
    if (status === 'opening' || status === 'requested') return;
    const task = status ? refresh() : load();
    const active = version;
    let wake;
    // Avoid flashing an intermediate state for fast local files. A slow
    // first load must not delay the window or look like an empty collection.
    await Promise.race([task, new Promise(resolve => {
      wake = setTimeout(() => {
        if (version === active) {
          status = 'opening';
          publish();
        }
        resolve();
      }, 160);
    })]);
    clearTimeout(wake);
  }
  return {
    get status() { return status; },
    load,
    open,
    refresh,
    interrupted(error) {
      if (!pending(error)) return false;
      version++;
      publish();
      return true;
    },
    closeViewer() { if (!hasViewer()) stopWatching(); },
    dispose() { version++; stopWatching(); },
  };
}

module.exports = { createReferenceReader };
