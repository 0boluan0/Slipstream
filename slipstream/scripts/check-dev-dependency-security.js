const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { verifyTarOverride, TAR_VERSION } = require('./verify-tar-override');

const projectRoot = path.join(__dirname, '..');
const packageJson = require(path.join(projectRoot, 'package.json'));
const packageLock = require(path.join(projectRoot, 'package-lock.json'));

const MINIMATCH_3_BRACE_VERSION = '1.1.21';
const MINIMATCH_4_TO_9_BRACE_VERSION = '2.1.8';
const MINIMATCH_11_BRACE_VERSION = '5.1.6';
const FAST_URI_PATCH_VERSION = '3.1.9';
const JS_YAML_PATCH_VERSION = '4.3.2';
const NANOID_PATCH_VERSION = '3.3.18';
const UNDICI_PATCH_VERSION = '7.30.5';
const MINIMATCH_3_BRACE_INTEGRITY = 'sha512-9zeA+KLZNNzglF2TPKRQEDyx6Yby7daAkuy8MiPzpXPsYDWi/DRM8jmwUDxokQjYqBpv5DgPiwD4h4ZZSy1Ujw==';
const MINIMATCH_4_TO_9_BRACE_INTEGRITY = 'sha512-BnlDzDYQoplTsZSvPi86CNzmbcb07X8ufR8fk1zivaiEJlXJkiq1MQyDCVmlWcsWbj6aWXqHnrwwevbrm/Saig==';
const MINIMATCH_11_BRACE_INTEGRITY = 'sha512-5lEFQ+l0ycwynRkc7f9Cny32Pe2tmBvE2G7qtlXR+bFo270j9N0v5pUDuJQDzbzFPwVjEEijs70FMeAnv4bsSw==';
const FAST_URI_PATCH_INTEGRITY = 'sha512-hS/0Wt3Ya043oKXs0sIxrMpKQITXhMLIrVAKKXi4gozGC9v7YRWVnXIZzjNPTO02M9BdxLCWqK1yRXgNziVyJQ==';
const JS_YAML_PATCH_INTEGRITY = 'sha512-SFNOvSJ+Dgf/9An904Yx+CgSlIPCkIpao4qo51lpee25TIRejdH3rhR4EZMGoNx3/TP3O+wzWuiTFl4sqbltzA==';
const NANOID_PATCH_INTEGRITY = 'sha512-DTg4MJbGMWkfi6VZFdNt2/caMbQy4Ou+Op/hJQvGEWcnVfoA1QA+xzRKAzw9jD6+GVOOeYr/mIcuDSdug6F6+w==';
const UNDICI_PATCH_INTEGRITY = 'sha512-i3Q7zyqV+qOwVSWUtILr0mXTQt0oUevFobbyCKiQ2MZKgYufbel4+RtdTcfvFt89g0kIaLkTzuYsNZNrUNnwHA==';

assert.deepEqual(packageJson.overrides, {
  'fast-uri': FAST_URI_PATCH_VERSION,
  'js-yaml': JS_YAML_PATCH_VERSION,
  nanoid: NANOID_PATCH_VERSION,
  'undici@>=7 <8': UNDICI_PATCH_VERSION,
  'semver@>=7 <8': '7.8.6',
  'semver@>=6 <7': '6.3.2',
  'tar@>=7 <8': TAR_VERSION,
  'minimatch@>=9 <11': '11.0.26',
});

verifyTarOverride(projectRoot, packageLock);
execFileSync(
  process.platform === 'win32' ? 'npm.cmd' : 'npm',
  ['ls', 'brace-expansion', 'undici', 'fast-uri', 'js-yaml', 'nanoid', 'semver', '--all', '--json'],
  { cwd: projectRoot, stdio: 'pipe' },
);

const fastUriPackage = packageLock.packages?.['node_modules/fast-uri'];
assert.equal(fastUriPackage?.version, FAST_URI_PATCH_VERSION);
assert.equal(fastUriPackage?.integrity, FAST_URI_PATCH_INTEGRITY);

const jsYamlPackage = packageLock.packages?.['node_modules/js-yaml'];
assert.equal(jsYamlPackage?.version, JS_YAML_PATCH_VERSION);
assert.equal(jsYamlPackage?.integrity, JS_YAML_PATCH_INTEGRITY);

const nanoidPackage = packageLock.packages?.['node_modules/nanoid'];
assert.equal(nanoidPackage?.version, NANOID_PATCH_VERSION);
assert.equal(nanoidPackage?.integrity, NANOID_PATCH_INTEGRITY);

const undiciPackage = packageLock.packages?.['node_modules/undici'];
assert.equal(undiciPackage?.version, UNDICI_PATCH_VERSION);
assert.equal(undiciPackage?.integrity, UNDICI_PATCH_INTEGRITY);

const braceExpansionPackages = Object.entries(packageLock.packages || {})
  .filter(([packagePath]) => packagePath.endsWith('node_modules/brace-expansion'));

assert.deepEqual(
  braceExpansionPackages.map(([packagePath, metadata]) => [packagePath, metadata.version]),
  [
    ['node_modules/@electron/universal/node_modules/brace-expansion', MINIMATCH_11_BRACE_VERSION],
    ['node_modules/app-builder-lib/node_modules/brace-expansion', MINIMATCH_11_BRACE_VERSION],
    ['node_modules/brace-expansion', MINIMATCH_4_TO_9_BRACE_VERSION],
    ['node_modules/minimatch/node_modules/brace-expansion', MINIMATCH_3_BRACE_VERSION],
  ],
);

for (const [, metadata] of braceExpansionPackages) {
  const expectedIntegrity = {
    [MINIMATCH_3_BRACE_VERSION]: MINIMATCH_3_BRACE_INTEGRITY,
    [MINIMATCH_4_TO_9_BRACE_VERSION]: MINIMATCH_4_TO_9_BRACE_INTEGRITY,
    [MINIMATCH_11_BRACE_VERSION]: MINIMATCH_11_BRACE_INTEGRITY,
  }[metadata.version];
  assert.ok(expectedIntegrity, `unexpected brace-expansion version: ${metadata.version}`);
  assert.equal(metadata.integrity, expectedIntegrity);
}

const minimatch3 = require(path.join(projectRoot, 'node_modules', 'minimatch'));
const minimatch5 = require(path.join(projectRoot, 'node_modules', 'filelist', 'node_modules', 'minimatch'));
// Check the matcher each packaging tool actually resolves, even on npm 10,
// whose ls command misreports one of the two identical overrides as invalid.
for (const owner of ['@electron/universal', 'app-builder-lib']) {
  const matcherPath = require.resolve('minimatch', { paths: [path.dirname(require.resolve(owner))] });
  const entry = Object.entries(packageLock.packages).find(([key]) =>
    key.endsWith('node_modules/minimatch') && matcherPath.startsWith(path.join(projectRoot, key) + path.sep));
  assert.equal(entry?.[1].version, '11.0.26');
  const matcher = require(matcherPath);
  assert.equal(matcher.minimatch('src/App.jsx', 'src/*.{js,jsx}'), true);
  assert.equal(new matcher.Minimatch('**/*.map').match('src/App.jsx'), false);
}

assert.equal(typeof minimatch3, 'function');
assert.equal(minimatch3('src/App.jsx', 'src/*.{js,jsx}'), true);
assert.equal(minimatch5('src/App.jsx', 'src/*.{js,jsx}'), true);
assert.deepEqual(minimatch3.braceExpand('a{b,c}d'), ['abd', 'acd']);

const legacyExpand = require(path.join(
  projectRoot,
  'node_modules',
  'minimatch',
  'node_modules',
  'brace-expansion',
));
assert.equal(typeof legacyExpand, 'function');
assert.deepEqual(legacyExpand('file-{a,b}.txt'), ['file-a.txt', 'file-b.txt']);

const bounded = legacyExpand('{a,b}'.repeat(1500), { maxLength: 100 });
const boundedLength = bounded.reduce((total, value) => total + value.length, 0);
assert.ok(boundedLength <= 100, `legacy expansion exceeded maxLength: ${boundedLength}`);

console.log('Development dependency security checks passed');
