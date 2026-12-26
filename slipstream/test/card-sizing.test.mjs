import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('bilingual cards stay readable at the screen edge and respect user sizing', {
  skip: process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
}, () => {
  const work = mkdtempSync(join(tmpdir(), 'reading-layout-'));
  try {
    const electron = createRequire(import.meta.url)('electron');
    const script = fileURLToPath(new URL('./helpers/card-sizing.cjs', import.meta.url));
    const output = execFileSync(electron, [script, work], { encoding: 'utf8', timeout: 40_000 });
    assert.match(output, /Card sizing passed/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
