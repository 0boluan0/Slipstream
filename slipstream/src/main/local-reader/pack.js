'use strict';

const { constants, existsSync } = require('node:fs');
const { open, lstat, readdir } = require('node:fs/promises');
const { createHash } = require('node:crypto');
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

async function verifyFiles(dir, files, { signal, exact = false } = {}) {
  if (!(await lstat(dir)).isDirectory()) throw failed();
  if (exact && (await readdir(dir)).some(name => !Object.hasOwn(files, name))) throw failed();
  for (const [name, { size, sha256 }] of Object.entries(files)) {
    signal?.throwIfAborted();
    const file = path.join(dir, name);
    if (!(await lstat(file)).isFile()) throw failed();
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== size) throw failed();
      const hash = createHash('sha256');
      const data = handle.createReadStream({ signal, autoClose: false, highWaterMark: 1024 * 1024 });
      for await (const chunk of data) hash.update(chunk);
      if (hash.digest('hex') !== sha256) throw failed();
    } finally {
      await handle.close();
    }
  }
}

async function verifyPack(dir = packDir, options = {}) {
  if (!supported) throw new Error('local-reader-unsupported');
  const runtime = path.join(dir, 'runtime');
  try {
    await verifyFiles(dir, manifest.weights, options);
    // The server loads adjacent libraries. Reject any extra files there.
    await verifyFiles(runtime, manifest.runtime, { ...options, exact: true });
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
