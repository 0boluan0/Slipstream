import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('source notes preserve selection, copying, replies and private trial inputs', {
  skip: process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
}, () => {
  const work = mkdtempSync(join(tmpdir(), 'source-notes-'));
  try {
    const electron = createRequire(import.meta.url)('electron');
    const fixture = fileURLToPath(new URL('./helpers/source-notes.cjs', import.meta.url));
    const output = execFileSync(electron, [fixture, work], { encoding: 'utf8', timeout: 40_000 });
    assert.match(output, /Local source notes passed/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
