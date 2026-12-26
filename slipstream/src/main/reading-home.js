'use strict';

const { IPC_CHANNELS } = require('../shared/constants.cjs');
const { followReadingWindow } = require('./reading-window-levels');

// Only announce the number of open readers. Source text, questions and answers
// stay with their own windows. A count change never asks for input focus.
function connectReadingHome({ home, getReaders, show, hide }) {
  function publish(focusInput = false) {
    if (home.isDestroyed()) return;
    const contents = home.webContents;
    if (contents.isDestroyed() || contents.isCrashed() || contents.isLoadingMainFrame()) return;
    contents.send(IPC_CHANNELS.READING_WINDOWS_CHANGED, {
      count: getReaders()?.readerCount ?? 0, focusInput,
    });
  }

  followReadingWindow(home, front => getReaders()?.arrange(front));

  function open() {
    if (home.isDestroyed()) return false;
    show();
    if (!home.isVisible()) return false;
    getReaders()?.arrange(home);
    publish(true);
    return true;
  }

  function back() {
    if (!getReaders()?.showLatest()) {
      publish();
      return false;
    }
    if (!home.isDestroyed() && home.isVisible()) hide();
    return true;
  }

  return { open, back, publish };
}

module.exports = { connectReadingHome };
