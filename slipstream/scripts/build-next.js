'use strict';

// Apple silicon preview for local use. Never changes the production signing,
// updater or distribution configuration. The model is installed separately.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { extractFile } = require('@electron/asar');
const { verifyFormulaBundle } = require('./check-formula-bundle');
const { assertCleanPackagingInputs } = require('./build-macos');
const { sourceIdentity, writeManifest } = require('./paired-release');
const { runAppleTool } = require('./apple-tool-retry');
const next = require('../src/shared/next-preview.cjs');
const root = path.join(__dirname, '..');

function createArguments(output, revision) {
  return ['--dir', '--mac', '--arm64', '--publish', 'never',
    '-c.directories.output=' + output, '-c.appId=' + next.appId, '-c.productName=' + next.name,
    '-c.mac.extendInfo.CFBundleDisplayName=' + next.name,
    '-c.extraMetadata.main=' + next.entry, '-c.extraMetadata.slipstreamReadingPreview=true',
    '-c.extraMetadata.slipstreamMacSelection=true',
    '-c.extraMetadata.slipstreamMemoryPressure=true',
    '-c.extraMetadata.slipstreamDocumentAvailability=true',
    '-c.extraMetadata.slipstreamNext=true', '-c.extraMetadata.slipstreamBuildIdentity=local-adhoc',
    '-c.extraMetadata.slipstreamSourceRevision=' + revision,
    '-c.mac.identity=-', '-c.mac.notarize=false',
    '-c.mac.entitlements=build/entitlements.adhoc.plist',
    '-c.mac.entitlementsInherit=build/entitlements.adhoc.plist'];
}

function validateMetadata(data, revision) {
  assert.equal(data.slipstreamSourceRevision, revision);
  assert.equal(data.slipstreamBuildIdentity, 'local-adhoc');
  assert.equal(data.slipstreamReadingPreview, true);
  assert.equal(data.slipstreamNext, true);
  assert.equal(data.main, next.entry);
}

function checkBundle(app, revision) {
  const plist = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-',
    path.join(app, 'Contents/Info.plist')], { encoding: 'utf8' }));
  assert.equal(plist.CFBundleIdentifier, next.appId);
  assert.equal(plist.CFBundleDisplayName, next.name);
  const asar = path.join(app, 'Contents/Resources/app.asar');
  const data = JSON.parse(extractFile(asar, 'package.json'));
  validateMetadata(data, revision);
  if (data.slipstreamMacSelection === true) {
    assert.equal(plist.CFBundleExecutable, next.name);
    assert.deepEqual(plist.NSServices, [require('./build-mac-selection').service]);
  }
  const nativeModules = [];
  if (data.slipstreamMacSelection === true) nativeModules.push('reading-selection.node');
  if (data.slipstreamMemoryPressure === true) nativeModules.push('reading-memory.node');
  if (data.slipstreamDocumentAvailability === true) nativeModules.push('reading-documents.node');
  for (const file of nativeModules) {
    const native = path.join(app, 'Contents/Resources/scripts', file);
    assert(fs.statSync(native).isFile());
    execFileSync('/usr/bin/codesign', ['--verify', '--strict', native]);
  }
  for (const file of [next.entry, 'src/main/local-reader/pack.json', 'src/main/reading-pin/index.html', 'dist/renderer/index.html']) {
    assert(extractFile(asar, file).length > 0, 'Missing ' + file);
  }
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  return data;
}

function build() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw new Error('Build on an Apple silicon Mac.');
  if (process.env.SLIPSTREAM_REQUIRE_SIGNING === '1') throw new Error('A signed release must use the Developer ID build.');
  const source = sourceIdentity();
  assertCleanPackagingInputs(root);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'slipstream-next-'));
  try {
    execFileSync(path.join(root, 'node_modules/.bin/electron-builder'), createArguments(stage, source.sourceRevision), {
      cwd: root, stdio: 'inherit', env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
    });
    const name = next.name + '.app';
    const contents = path.join(stage, 'contents');
    fs.mkdirSync(contents);
    const app = path.join(contents, name);
    fs.renameSync(path.join(stage, 'mac-arm64', name), app);
    const metadata = checkBundle(app, source.sourceRevision);
    verifyFormulaBundle(path.join(app, 'Contents/Resources/app.asar'), 'arm64');
    assert.equal(metadata.slipstreamMacSelection, true);
    assert.equal(metadata.slipstreamMemoryPressure, true);
    assert.equal(metadata.slipstreamDocumentAvailability, true);
    execFileSync(require('electron'), [path.join(__dirname, 'check-packaged-formula-ocr.js'), app],
      { stdio: 'inherit', cwd: root });
    fs.symlinkSync('/Applications', path.join(contents, 'Applications'));
    const output = path.join(root, 'release/next');
    fs.mkdirSync(output, { recursive: true });
    const filename = 'Slipstream-Next-' + source.version + '-arm64.dmg';
    const image = path.join(stage, filename);
    execFileSync('/usr/bin/hdiutil', ['create', '-volname', next.name, '-srcfolder', contents,
      '-format', 'UDZO', image], { stdio: 'inherit' });
    runAppleTool('/usr/bin/hdiutil', ['verify', image]);
    writeManifest(image, 'darwin', 'arm64', source, metadata);
    for (const suffix of ['', '.manifest.json']) {
      fs.copyFileSync(image + suffix, path.join(output, filename + suffix));
    }
    console.log('NEXT_DMG=' + path.join(output, filename));
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try { build(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { createArguments, validateMetadata, checkBundle };
