'use strict';

// Keep native window backdrops in step with reader-theme.css during startup,
// live resizing and appearance changes, even with many reading cards open.
function createReaderTheme(nativeTheme) {
  const windows = new Set();
  function background() {
    if (nativeTheme.shouldUseHighContrastColors) {
      return nativeTheme.shouldUseDarkColors ? '#080a0f' : '#ffffff';
    }
    return nativeTheme.shouldUseDarkColors ? '#13161c' : '#f7f9fc';
  }
  function update() {
    const color = background();
    for (const window of windows) {
      if (!window.isDestroyed()) window.setBackgroundColor(color);
    }
  }
  function watch(window) {
    if (windows.has(window) || window.isDestroyed()) return;
    if (windows.size === 0) nativeTheme.on('updated', update);
    windows.add(window);
    window.once('closed', () => {
      windows.delete(window);
      if (windows.size === 0) nativeTheme.removeListener('updated', update);
    });
  }
  return { get background() { return background(); }, watch };
}

module.exports = { createReaderTheme };
