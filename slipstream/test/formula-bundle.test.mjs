import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { getNodeModuleFileMatcher } = require('app-builder-lib/out/fileMatcher');
const { windowsConfig } = require('../scripts/build-windows');

test('a Windows cross-build keeps Windows x64 native files even on a Mac', () => {
  const config = windowsConfig();
  const expand = rule => rule.replaceAll('${arch}', 'x64').replaceAll('${platform}', 'darwin');
  const dir = process.cwd();
  const accept = getNodeModuleFileMatcher(dir, dir, expand, config.win, { config, debugLogger: { isEnabled: false } }).createFilter();
  const included = relative => accept(path.join(dir, 'node_modules/onnxruntime-node/bin/napi-v3', relative), {
    isDirectory: () => false,
  });
  for (const file of ['onnxruntime_binding.node', 'DirectML.dll', 'onnxruntime.dll']) {
    assert.equal(included('win32/x64/' + file), true, file);
  }
  for (const dir of ['win32/arm64', 'darwin/x64', 'linux/x64']) {
    assert.equal(included(dir + '/onnxruntime_binding.node'), false, dir);
  }
});

test('a platform-specific bundle rejects development files and off-target libraries', () => {
  const { checkEntries } = require('../scripts/check-formula-bundle');
  const base = '/node_modules/onnxruntime-node/bin/napi-v3/darwin/';
  const apple = '/node_modules/onnxruntime-apple/bin/napi-v6/darwin/arm64/';
  const shared = ['/package.json', '/dist/renderer/index.html', '/src/main/formula-engine.js'];
  const mac = arch => [...shared, base + arch + '/onnxruntime_binding.node', base + arch + '/libonnxruntime.1.18.0.dylib'];
  const intel = mac('x64');
  const silicon = [...mac('arm64'), apple + 'onnxruntime_binding.node', apple + 'libonnxruntime.1.dylib'];
  checkEntries(intel, 'x64');
  checkEntries(silicon, 'arm64');
  assert.throws(() => checkEntries(mac('arm64'), 'arm64'), /Missing/);
  for (const file of ['/test/lab.js', '/.env', apple + 'libonnxruntime.1.31.1.dylib',
    base + 'x64/onnxruntime_binding.node', '/node_modules/onnxruntime-node/bin/napi-v3/linux/x64/libonnxruntime.so.1.18.0']) {
    assert.throws(() => checkEntries([...silicon, file], 'arm64'), /Unexpected/);
  }
  assert.throws(() => checkEntries([...intel, apple + 'onnxruntime_binding.node'], 'x64'), /Unexpected/);
});
