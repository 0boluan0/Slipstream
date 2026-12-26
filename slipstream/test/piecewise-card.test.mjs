import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('a reader can check an input in the card without sending it or changing the translation', {
  skip: process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
}, () => {
  const work = mkdtempSync(join(tmpdir(), 'case-check-'));
  try {
    const electron = createRequire(import.meta.url)('electron');
    const fixture = fileURLToPath(new URL('./helpers/piecewise.cjs', import.meta.url));
    const output = execFileSync(electron, [fixture, work], { encoding: 'utf8', timeout: 40_000 });
    assert.match(output, /Local case checks passed/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
