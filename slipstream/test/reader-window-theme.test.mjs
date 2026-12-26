import { strict as assert } from 'node:assert';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createReaderTheme } from '../src/main/reader-window-theme.js';

test('reader windows share one theme subscription for their lifetime', () => {
  const source = Object.assign(new EventEmitter(), { shouldUseDarkColors: false, shouldUseHighContrastColors: false });
  const theme = createReaderTheme(source);
  const windows = Array.from({ length: 15 }, () => Object.assign(new EventEmitter(), {
    colour: theme.background, isDestroyed() { return false; }, setBackgroundColor(c) { this.colour = c; },
  }));
  assert.equal(source.listenerCount('updated'), 0);
  windows.forEach(w => theme.watch(w));
  assert.equal(source.listenerCount('updated'), 1);
  assert(windows.every(w => w.colour === '#f7f9fc'));
  const dismissed = windows.pop();
  dismissed.emit('closed');
  for (const [dark, contrast, expected] of [[true, false, '#13161c'], [true, true, '#080a0f'], [false, true, '#ffffff']]) {
    source.shouldUseDarkColors = dark;
    source.shouldUseHighContrastColors = contrast;
    source.emit('updated');
    assert.equal(theme.background, expected);
    assert(windows.every(w => w.colour === expected));
    assert.equal(dismissed.colour, '#f7f9fc');
  }
  windows.forEach(w => w.emit('closed'));
  assert.equal(source.listenerCount('updated'), 0);
});
