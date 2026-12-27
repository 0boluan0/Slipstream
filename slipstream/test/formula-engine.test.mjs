import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { release } from 'node:os';
import engine from '../src/main/formula-engine.js';

const fromHere = createRequire(import.meta.url);

test('parallel OCR leaves CPU time for Vision and the reader on small machines', () => {
  for (const [available, threads] of [[1, 1], [2, 1], [3, 2], [4, 3], [5, 4], [10, 4]]) {
    assert.deepEqual(engine.cpuOptions(available), {
      executionProviders: ['cpu'], intraOpNumThreads: threads, interOpNumThreads: 1,
    });
  }
  assert(engine.cpuOptions().intraOpNumThreads >= 1);
});

test('only Apple silicon running Sonoma or later selects the new formula engine', () => {
  assert.equal(engine.moduleName('darwin', 'arm64', '23.0.0'), 'onnxruntime-apple');
  assert.equal(engine.moduleName('darwin', 'arm64', '25.2.0'), 'onnxruntime-apple');
  for (const host of [
    ['darwin', 'arm64', '22.6.0'], ['darwin', 'x64', '25.2.0'],
    ['darwin', 'arm64', ''], ['darwin', 'arm64', 'unknown'],
    ['linux', 'arm64', '23.0.0'], ['win32', 'x64', '10.0.19045'],
  ]) assert.equal(engine.moduleName(...host), 'onnxruntime-node', host.join(' '));
});

test('the active CPU engine loads its own matching JavaScript and native package', () => {
  const active = engine.load();
  const pkg = fromHere.resolve(engine.moduleName(process.platform, process.arch, release()));
  const version = path.resolve(path.dirname(pkg), '..', 'package.json');
  const expected = fromHere(version).version;
  assert.equal(active.env.versions.node, expected);
  assert.equal(active.env.versions.common, expected);
  assert(active.listSupportedBackends().some(item => item.name === 'cpu' && item.bundled));
  assert.deepEqual(Array.from(new active.Tensor('float32', Float32Array.of(2, 3), [1, 2]).data), [2, 3]);
});
