import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { verifyTarOverride } from '../scripts/verify-tar-override.js';

const require = createRequire(import.meta.url);
const root = path.dirname(require.resolve('../package.json'));
const lock = require('../package-lock.json');

test('all archive consumers load the single pinned tar even when npm enumerates in a different order', () => {
  verifyTarOverride(root, { ...lock, packages: Object.fromEntries(Object.entries(lock.packages).reverse()) });
  for (const change of [
    pkgs => { pkgs['node_modules/tar'].integrity += 'A'; },
    pkgs => { pkgs['node_modules/tar'].version = '8.2.0'; },
    pkgs => { pkgs['node_modules/other/node_modules/tar'] = pkgs['node_modules/tar']; },
    pkgs => { delete pkgs['node_modules/node-gyp'].dependencies.tar; },
    pkgs => { pkgs['node_modules/app-builder-lib'].dependencies.tar = '^9.0.0'; },
  ]) {
    const bad = structuredClone(lock);
    change(bad.packages);
    assert.throws(() => verifyTarOverride(root, bad), assert.AssertionError);
  }
});

test('a shadow copy under just one owner fails even if it claims the pinned version', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-package-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, value) => {
    const pkg = path.join(dir, 'node_modules', name);
    fs.mkdirSync(pkg, { recursive: true });
    fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify(value));
    fs.writeFileSync(path.join(pkg, 'index.js'), '');
  };
  const tar = { name: 'tar', version: lock.packages['node_modules/tar'].version };
  write('tar', tar);
  for (const owner of ['node-gyp', 'app-builder-lib', 'onnxruntime-node']) {
    write(owner, require('../node_modules/' + owner + '/package.json'));
  }
  verifyTarOverride(dir, lock);
  write('node-gyp/node_modules/tar', tar);
  assert.throws(() => verifyTarOverride(dir, lock), assert.AssertionError);
});
