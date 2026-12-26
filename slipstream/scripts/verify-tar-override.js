'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const TAR_VERSION = '8.2.1';
const INTEGRITY = 'sha512-UEFA/1FvBZJDftJjqng+aNGmjCOno9kKg2dpKeXDFwn08CwPCfkPOsVj1ChABiMDs/BMPvRMo11KAsKAxh+C5A==';
const consumers = {
  'node_modules/app-builder-lib': '^7.5.7',
  'node_modules/node-gyp': '^7.5.4',
  'node_modules/onnxruntime-node': '^7.0.1',
};
const manifest = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// npm 10 ls can forget one override when reporting a deduplicated tar. Check
// the lock, each caller's declared range and Node's actual resolution instead.
function verifyTarOverride(root, { packages }) {
  const entries = Object.entries(packages);
  const copies = entries.filter(([key]) => key.endsWith('node_modules/tar'));
  assert.deepEqual(copies.map(([key]) => key), ['node_modules/tar']);
  const locked = copies[0][1];
  assert.equal(locked.version, TAR_VERSION);
  assert.equal(locked.integrity, INTEGRITY);
  const owners = entries.filter(([, p]) => p.dependencies?.tar || p.optionalDependencies?.tar || p.peerDependencies?.tar);
  assert.deepEqual(owners.map(([key]) => key).sort(), Object.keys(consumers).sort());
  const dir = path.join(fs.realpathSync(root), 'node_modules', 'tar');
  const target = path.join(dir, 'package.json');
  const tar = manifest(target);
  assert.equal(tar.name, 'tar');
  assert.equal(tar.version, TAR_VERSION);
  for (const [owner, metadata] of owners) {
    const file = path.join(root, owner, 'package.json');
    assert.equal(metadata.dependencies?.tar, consumers[owner], owner);
    assert.equal(manifest(file).dependencies?.tar, consumers[owner], owner);
    // A second inspection in the same process can reuse cached resolutions.
    assert.equal(fs.existsSync(path.join(root, owner, 'node_modules', 'tar')), false, owner);
    const from = createRequire(file);
    assert.equal(from.resolve('tar/package.json'), target, owner);
    assert.ok(from.resolve('tar').startsWith(dir + path.sep), owner);
  }
}

module.exports = { verifyTarOverride, TAR_VERSION };
