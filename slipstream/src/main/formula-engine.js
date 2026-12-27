'use strict';

const os = require('node:os');

// The faster macOS binary starts at 14.0 (Darwin 23) and is arm64 only.
// Choose before loading either native module. A load error on an eligible
// system must reach the normal OCR recovery path.
function moduleName(platform, arch, release) {
  return platform === 'darwin' && arch === 'arm64' && Number(release.split('.')[0]) >= 23
    ? 'onnxruntime-apple' : 'onnxruntime-node';
}

function load() {
  const name = moduleName(process.platform, process.arch, os.release());
  const engine = require(name);
  if (engine.env.versions.node !== engine.env.versions.common) throw new Error('formula-worker-failed');
  return engine;
}

module.exports = { load, moduleName };
