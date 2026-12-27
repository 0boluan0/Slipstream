'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');
const execute = promisify(require('node:child_process').execFile);
const { manifest, packDir, supported, verifyFiles, verifyPack,
  handwriting, handwritingDir, verifyHandwriting, formula, formulaDir, verifyFormula,
  unimumer, unimumerDir, verifyUniMumer } = require('./pack');

const environment = { PATH: '/usr/bin:/bin', LANG: 'C' };

async function download(url, file, size, signal) {
  // No config file, credentials, cookies, inherited proxies, or shell. All
  // addresses, lengths and digests come from the bundled manifest.
  await execute('/usr/bin/curl', [
    '-q', '--fail', '--silent', '--location', '--proto', '=https', '--proto-redir', '=https',
    '--connect-timeout', '20', '--max-time', '3600', '--retry', '2', '--max-filesize', String(size),
    '--output', file, url,
  ], { signal, env: environment });
}

async function unpackRuntime(stage, destination, signal) {
  const archive = path.join(stage, 'runtime.tar.gz');
  await download(manifest.archive.url, archive, manifest.archive.size, signal);
  await verifyFiles(stage, { 'runtime.tar.gz': manifest.archive }, { signal });
  const extracted = path.join(stage, 'extracted');
  await fs.mkdir(extracted);
  await execute('/usr/bin/tar', ['-xzf', archive, '-C', extracted, '--strip-components=1'],
    { env: environment, signal });
  await fs.mkdir(destination);
  for (const name of Object.keys(manifest.runtime)) {
    const source = await fs.realpath(path.join(extracted, name));
    if (path.dirname(source) !== await fs.realpath(extracted)) throw new Error('local-reader-integrity');
    const file = path.join(destination, name);
    await fs.copyFile(source, file);
    await fs.chmod(file, name === 'LICENSE' ? 0o600 : 0o700);
  }
}

function installPack(options) {
  return install({ target: packDir, pack: manifest, verify: verifyPack, reserve: 3_500_000_000 }, options);
}

function installInk(options) {
  return install({ target: handwritingDir, pack: handwriting, verify: verifyHandwriting, reserve: 2_100_000_000 }, options);
}

function installFormula(options) {
  return install({ target: formulaDir, pack: formula, verify: verifyFormula, reserve: 1_700_000_000 }, options);
}

function installUniMumer(options) {
  return install({ target: unimumerDir, pack: unimumer, verify: verifyUniMumer, reserve: 2_000_000_000 }, options);
}

async function install({ target, pack, verify, reserve }, { signal, onProgress } = {}) {
  if (!supported) throw new Error('local-reader-unsupported');
  const parent = path.dirname(target);
  await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  if (!(await fs.lstat(parent)).isDirectory()) throw new Error('local-reader-integrity');
  if (await fs.lstat(target).catch(e => { if (e.code !== 'ENOENT') throw e; return null; })) {
    await verify(target, { signal });
    return;
  }
  const { bavail, bsize } = await fs.statfs(parent);
  if (bavail * bsize < reserve) throw new Error('local-reader-space');
  const stage = await fs.mkdtemp(path.join(parent, '.install-'));
  const next = path.join(stage, 'pack');
  try {
    signal?.throwIfAborted();
    await fs.mkdir(next, { mode: 0o700 });
    onProgress?.(0);
    if (pack.archive) await unpackRuntime(stage, path.join(next, 'runtime'), signal);
    const total = Object.values(pack.weights).reduce((sum, item) => sum + item.size, 0);
    let done = 0;
    for (const [name, entry] of Object.entries(pack.weights)) {
      const file = path.join(next, name);
      const timer = setInterval(() => {
        fs.stat(file).then(({ size }) => onProgress?.(Math.min(99, Math.floor((done + size) * 100 / total)))).catch(() => {});
      }, 500);
      try {
        await download(pack.baseUrl + name, file, entry.size, signal);
        await fs.chmod(file, 0o600);
        done += entry.size;
      } finally {
        clearInterval(timer);
      }
    }
    onProgress?.(99);
    await verify(next, { signal });
    signal?.throwIfAborted();
    await fs.rename(next, target);
    onProgress?.(100);
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

module.exports = { installPack, installInk, installFormula, installUniMumer };
