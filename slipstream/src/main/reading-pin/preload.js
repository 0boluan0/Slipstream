const { contextBridge, ipcRenderer } = require('electron');

const actions = new Set(['ready', 'close', 'show-home', 'toggle-top', 'translate', 'explain', 'retake', 'settings',
  'next-reader', 'previous-reader', 'read-handwriting', 'compare-handwriting',
  'lookup', 'dismiss-lookup', 'prepare-crop', 'apply-crop', 'cancel-crop', 'collapse', 'fit', 'copy', 'review', 'cancel-review', 'save-term', 'library', 'recognize-formulas',
  'return-comparison', 'paper-create', 'paper-select', 'paper-rename', 'paper-remove', 'paper-undo',
  'reference-open', 'reference-draft', 'reference-refresh', 'reference-download', 'reference-extract', 'reference-accept',
  'reference-save', 'reference-remove', 'reference-copy', 'reference-edit', 'reference-cancel']);
contextBridge.exposeInMainWorld('readingPin', {
  wordModifier: process.platform === 'darwin' ? '⌥' : 'Alt',
  questionShortcut: process.platform === 'darwin' ? '⌘ ↩' : 'Ctrl + Enter',
  act(action, payload) {
    if (!actions.has(action)) return Promise.reject(new Error('Unsupported card action'));
    return ipcRenderer.invoke('reading-pin:action', action, payload);
  },
  onPosition(callback) {
    const listener = (_event, position) => callback(position);
    ipcRenderer.on('reading-pin:position', listener);
    return () => ipcRenderer.removeListener('reading-pin:position', listener);
  },
  onStage(callback) {
    const listener = (_event, stage) => callback(stage);
    ipcRenderer.on('reading-pin:stage', listener);
    return () => ipcRenderer.removeListener('reading-pin:stage', listener);
  },
  subscribe(callback) {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('reading-pin:state', listener);
    return () => ipcRenderer.removeListener('reading-pin:state', listener);
  },
});
