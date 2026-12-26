'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const next = require('../src/shared/next-preview.cjs');

const service = {
  NSMenuItem: { default: '用 Slipstream 阅读所选文字' },
  NSMessage: 'readSelection',
  NSPortName: next.name,
  NSRequiredContext: {},
  NSSendTypes: ['public.utf8-plain-text'],
};

function compile(output, source = path.join(__dirname, 'ReadingSelection.m')) {
  const prefix = path.dirname(path.dirname(fs.realpathSync(process.execPath)));
  const headers = [prefix, path.join(prefix, 'node_modules', 'node-bin-darwin-' + process.arch)]
    .map(base => path.join(base, 'include', 'node'))
    .find(dir => fs.existsSync(path.join(dir, 'node_api.h')));
  if (!headers) throw new Error('Node-API headers are missing. Build with the full Node.js distribution.');
  execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'clang', '-fobjc-arc', '-bundle', '-undefined', 'dynamic_lookup',
    '-target', (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macos12.0',
    '-I', headers, '-framework', 'AppKit', '-Wall', '-Wextra', '-Werror', '-Wno-unused-parameter',
    '-O2', '-o', output, source], { stdio: 'inherit' });
}

function addToPreview(plist, directory) {
  const id = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', plist], { encoding: 'utf8' }).trim();
  if (id !== next.appId || process.arch !== 'arm64') throw new Error('Expected an Apple silicon Next preview.');
  compile(path.join(directory, 'reading-selection.node'));
  execFileSync('/usr/bin/plutil', ['-insert', 'NSServices', '-json', JSON.stringify([service]), plist]);
}

module.exports = { addToPreview, compile, service };
