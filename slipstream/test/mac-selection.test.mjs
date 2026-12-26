import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import selection from '../src/main/reading-mac-selection.js';

function fixture(overrides = {}) {
  const received = [], errors = [];
  let listener;
  const attach = callback => { listener = callback; };
  const driver = selection.install({
    attach, open: text => { received.push(text); return { success: true }; },
    ready: () => true, report: message => errors.push(message), ...overrides,
  });
  return { received, errors, driver, receive: value => listener(value) };
}

test('service accepts only one well-formed, bounded passage without changing internal formatting', () => {
  const { receive, received, errors } = fixture();
  const source = 'Observation 🏁\nLet Δx = 2λ and y = 1.\n\tCompare x.';
  receive(source);
  receive('a'.repeat(10_000));
  assert.deepEqual(received, [source, 'a'.repeat(10_000)]);
  for (const invalid of [null, false, {}, ['ignored'], ' ', '\t\n', 'x'.repeat(10_001), '\ud800', 'hello\u0000world']) receive(invalid);
  assert.equal(received.length, 2);
  assert.equal(errors.length, 9);
  assert(errors.every(error => typeof error === 'string' && !error.includes('hello')));
});

test('the service fails closed during shutdown, reset, invalid setup and native load failure', () => {
  const locked = fixture({ ready: () => false });
  locked.receive('private input');
  assert.equal(locked.received.length, 0);
  assert.equal(locked.errors.length, 1);
  assert(!locked.errors[0].includes('private'));
  const busy = fixture({ open: () => ({ success: false, errorCode: 'reading-card-limit' }) });
  busy.receive('private input');
  assert.match(busy.errors[0], /卡片/);
  const setup = fixture({ open: () => ({ success: false, errorCode: 'reading-setup-required' }) });
  setup.receive('private input');
  assert.match(setup.errors[0], /设置/);
  const failed = fixture({ open: value => { throw new Error(value); } });
  failed.receive('private input');
  assert.equal(failed.errors.length, 1);
  assert(!failed.errors[0].includes('private'));
  const off = fixture({ attach: () => { throw new Error('private path'); } });
  assert.equal(off.driver.available, false);
  assert.deepEqual(off.errors, []);
  const active = fixture();
  assert.equal(active.driver.available, true);
  active.driver.stop();
  active.receive('late input');
  assert.equal(active.received.length, 0);
  assert.deepEqual(active.errors, []);
});

test('macOS passes just the selected passage through the native service and card', {
  skip: process.platform !== 'darwin',
}, () => {
  const require = createRequire(import.meta.url);
  const { compile } = require('../scripts/build-mac-selection');
  const directory = mkdtempSync(join(tmpdir(), 'selection-test-'));
  try {
    const provider = join(directory, 'provider.node');
    const sender = join(directory, 'sender.node');
    const fixture = fileURLToPath(new URL('./helpers/mac-selection.cjs', import.meta.url));
    compile(provider);
    compile(sender, fileURLToPath(new URL('./helpers/SendSelection.m', import.meta.url)));
    compile(join(directory, 'memory.node'), fileURLToPath(new URL('../scripts/ReadingMemory.m', import.meta.url)));
    const output = execFileSync(require('electron'), [fixture, directory], { timeout: 45_000, encoding: 'utf8' });
    assert.match(output, /Selection cards passed/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('only a successful service launch suppresses the first automatic home reveal', () => {
  const active = fixture();
  active.receive('One sentence.');
  assert.equal(active.driver.finishStartup(), true);
  assert.equal(active.driver.finishStartup(), false, 'later window creation still works');
  const failed = fixture({ open: () => ({ success: false, errorCode: 'reading-setup-required' }) });
  failed.receive('One sentence.');
  assert.equal(failed.driver.finishStartup(), false, 'setup still appears');
  const normal = fixture();
  assert.equal(normal.driver.finishStartup(), false);
  normal.receive('One later sentence.');
  assert.equal(normal.driver.finishStartup(), false, 'running service leaves the existing home and future home intact');
});
