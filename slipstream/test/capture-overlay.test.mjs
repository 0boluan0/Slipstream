import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('screen selector follows release, keeps labels outside the selected text and cancels without sending it', {
  skip: process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
}, () => {
  const work = mkdtempSync(join(tmpdir(), 'reading-selector-'));
  try {
    const fixture = fileURLToPath(new URL('./helpers/capture-overlay.cjs', import.meta.url));
    const result = execFileSync(createRequire(import.meta.url)('electron'), [fixture, work],
      { encoding: 'utf8', timeout: 40_000 });
    assert.match(result, /Capture gestures passed/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
