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

// Keep one read in flight while hashing the preceding block. Reuse both
// buffers for the entire pack, including the final short block of each file.
async function digest(handle, size, [block, spare], signal) {
  const hash = createHash('sha256');
  let offset = 0;
  const read = buffer => handle.read(buffer, 0, Math.min(buffer.length, size - offset), offset);
  let pending = size ? read(block) : null;
  while (pending) {
    const { bytesRead } = await pending;
    signal?.throwIfAborted();
    if (!bytesRead) throw failed();
    offset += bytesRead;
    pending = offset < size ? read(spare) : null;
    hash.update(block.subarray(0, bytesRead));
    [block, spare] = [spare, block];
  }
  return hash.digest('hex');
}

async function checkDirectory({ dir, files, exact }) {
  if (!(await lstat(dir)).isDirectory()) throw failed();
  if (exact && (await readdir(dir)).some(name => !Object.hasOwn(files, name))) throw failed();
}

async function verifyGroups(groups, signal) {
  signal?.throwIfAborted();
  const buffers = [Buffer.allocUnsafe(1024 * 1024), Buffer.allocUnsafe(1024 * 1024)];
  const checked = new Map();
  for (const group of groups) {
    await checkDirectory(group);
    for (const [name, { size, sha256 }] of Object.entries(group.files)) {
      signal?.throwIfAborted();
      const file = path.join(group.dir, name);
      if (!(await lstat(file)).isFile()) throw failed();
      const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size !== size) throw failed();
        if (await digest(handle, size, buffers, signal) !== sha256) throw failed();
        checked.set(file, stat);
      } finally {
        await handle.close();
      }
    }
  }
  // Another process may have replaced an earlier file while a large one
  // was being read. These observations are never cached between launches.
  for (const group of groups) await checkDirectory(group);
  for (const [file, before] of checked) {
    const after = await lstat(file);
    if (!after.isFile() || ['dev', 'ino', 'size', 'mtimeMs', 'ctimeMs'].some(key => before[key] !== after[key])) throw failed();
  }
  signal?.throwIfAborted();
}

function verifyFiles(dir, files, { signal, exact = false } = {}) {
  return verifyGroups([{ dir, files, exact }], signal);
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
