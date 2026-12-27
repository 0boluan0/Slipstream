'use strict';

const { execFileSync } = require('node:child_process');
const { extractFile, listPackage, statFile } = require('@electron/asar');

const allowedRoots = new Set(['node_modules', 'LICENSE', 'README.md', 'assets', 'dist', 'package.json', 'preload.js', 'src']);
const apple = 'node_modules/onnxruntime-apple';
const common = apple + '/node_modules/onnxruntime-common';
const appleBin = apple + '/bin/napi-v6/darwin/arm64/';

function checkEntries(entries, arch) {
  const base = '/node_modules/onnxruntime-node/bin/napi-v3/darwin/' + arch + '/';
  const expected = new Set([base + 'onnxruntime_binding.node', base + 'libonnxruntime.1.18.0.dylib']);
  if (arch === 'arm64') {
    expected.add('/' + appleBin + 'onnxruntime_binding.node');
    expected.add('/' + appleBin + 'libonnxruntime.1.dylib');
  }
  // A platform-specific files glob can implicitly include the entire project.
  for (const item of entries) {
    if (!allowedRoots.has(item.split('/')[1])) throw new Error('Unexpected bundle entry: ' + item);
    if (/^\/node_modules\/onnxruntime-(?:node|apple)\/bin\/.*\.[^/]+$/.test(item) && !expected.delete(item)) {
      throw new Error('Unexpected formula binary: ' + item);
    }
  }
  if (expected.size) throw new Error('Missing formula binaries: ' + [...expected].join(', '));
}

function verifyFormulaBundle(asar, arch, entries = listPackage(asar)) {
  checkEntries(entries, arch);
  if (arch !== 'arm64') return;
  const read = file => JSON.parse(extractFile(asar, file));
  for (const pkg of [apple, common]) {
    if (read(pkg + '/package.json').version !== '1.31.1') throw new Error('Incompatible formula runtime: ' + pkg);
  }
  if (read(common + '/dist/cjs/package.json').type !== 'commonjs') throw new Error('Invalid formula module format');
  for (const file of [apple + '/dist/index.js', common + '/dist/cjs/index.js']) {
    if (!statFile(asar, file).size) throw new Error('Empty formula module: ' + file);
  }
  for (const file of ['onnxruntime_binding.node', 'libonnxruntime.1.dylib']) {
    const name = appleBin + file;
    if (!statFile(asar, name).unpacked) throw new Error('Formula binary must be unpacked: ' + file);
    const archs = execFileSync('/usr/bin/lipo', ['-archs', asar + '.unpacked/' + name], { encoding: 'utf8' });
    if (!archs.split(/\s+/).includes('arm64')) throw new Error('Missing arm64 formula runtime: ' + file);
  }
}

module.exports = { checkEntries, verifyFormulaBundle };
