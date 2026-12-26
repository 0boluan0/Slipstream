'use strict';

const { existsSync } = require('node:fs');
const { verifyFiles, verifyGroups } = require('../model-files');
const os = require('node:os');
const path = require('node:path');
const manifest = require('./pack.json');

const packDir = path.join(os.homedir(), 'Library', 'Application Support', 'Slipstream Models', 'Qwen3-VL-4B-v1');
const supported = process.platform === 'darwin' && process.arch === 'arm64' && Number.parseInt(os.release(), 10) >= 23;
const failed = () => new Error('local-reader-integrity');

function packPresent() {
  // Only a UI hint. Never execute a file on the strength of its name.
  return supported && existsSync(path.join(packDir, 'runtime', 'llama-server'))
    && Object.keys(manifest.weights).every(name => existsSync(path.join(packDir, name)));
}

async function verifyPack(dir = packDir, options = {}) {
  if (!supported) throw new Error('local-reader-unsupported');
  const runtime = path.join(dir, 'runtime');
  try {
    await verifyGroups([
      { dir, files: manifest.weights },
      // The server loads adjacent libraries. Reject any extra files there.
      { dir: runtime, files: manifest.runtime, exact: true },
    ], options.signal);
  } catch {
    options.signal?.throwIfAborted();
    throw failed();
  }
  const [weights, vision] = Object.keys(manifest.weights);
  return {
    executable: path.join(runtime, 'llama-server'),
    weights: path.join(dir, weights),
    vision: path.join(dir, vision),
  };
}

module.exports = { supported, packDir, packPresent, verifyFiles, verifyPack, manifest };
