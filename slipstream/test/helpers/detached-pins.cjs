'use strict';

const { EventEmitter } = require('node:events');
const { pathToFileURL } = require('node:url');
const { createReadingPins } = require('../../src/main/reading-pins');

const noop = () => {};
const display = { workArea: { x: 0, y: 0, width: 1280, height: 800 } };

// Exercise the real sender checks, revisions, card ownership and action
// dispatcher without starting a desktop, touching the clipboard or using OCR.
function setupPins(options = {}) {
  let handle;
  const cards = [];
  class Card extends EventEmitter {
    constructor(bounds) {
      super();
      this.bounds = bounds;
      const mainFrame = {};
      this.webContents = Object.assign(new EventEmitter(), {
        id: cards.length + 1, mainFrame, setWindowOpenHandler: noop, getZoomFactor: () => 1,
        isDestroyed: () => this.isDestroyed(),
        session: { setPermissionRequestHandler: noop, webRequest: {
          onBeforeRequest: handler => { this.allowFile = handler; },
        } },
        send: (channel, value) => {
          if (channel === 'reading-pin:state') this.state = structuredClone(value);
          this.emit('message', channel, value);
        },
      });
      cards.push(this);
    }
    act(action, payload) {
      const sender = this.webContents;
      const result = handle({ sender, senderFrame: sender.mainFrame }, action, payload);
      if (result?.state) this.state = structuredClone(result.state);
      return result;
    }
    async loadFile(file) { this.webContents.mainFrame.url = pathToFileURL(file).href; }
    isDestroyed() { return Boolean(this.closed); }
    destroy() { this.closed = true; }
    isFocused() { return false; }
    isMinimized() { return false; }
    isVisible() { return true; }
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    setBounds(value) { this.bounds = value; }
    getBounds() { return this.bounds; }
    getContentBounds() { return this.bounds; }
  }
  const manager = createReadingPins({
    BrowserWindow: Card, getMainWindow: () => null,
    ipcMain: { handle: (_name, fn) => { handle = fn; }, removeHandler: noop },
    screen: { getCursorScreenPoint: () => ({ x: 440, y: 360 }), getDisplayNearestPoint: () => display,
      getDisplayMatching: () => display },
    ...options,
  });
  return { manager, cards };
}

module.exports = { setupPins };
