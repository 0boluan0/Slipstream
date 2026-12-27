'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const actions = new Set(['ready', 'visible', 'select', 'mode', 'cancel']);
contextBridge.exposeInMainWorld('captureOverlay', {
  subscribe(listener) {
    ipcRenderer.on('capture-overlay:mode', (_event, value) => listener(value));
  },
  act(action, value) {
    if (!actions.has(action)) return Promise.reject(new Error('Unsupported capture action'));
    return ipcRenderer.invoke('capture-overlay:action', action, value);
  },
});
