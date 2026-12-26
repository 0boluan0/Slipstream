'use strict';

const failed = () => new Error('local-reader-integrity');
const { constants } = require('node:fs');
const { open, lstat, readdir } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const path = require('node:path');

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

module.exports = { verifyFiles, verifyGroups };
