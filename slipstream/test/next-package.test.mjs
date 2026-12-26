import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createArguments, validateMetadata } from '../scripts/build-next.js';
import next from '../src/shared/next-preview.cjs';
import legacy from '../src/shared/reading-preview.cjs';
import { createRequire } from 'node:module';

const pkg = createRequire(import.meta.url)('../package.json');

test('the local preview uses a separate app, profile, activation policy and ad hoc identity', () => {
  assert.notEqual(next.appId, pkg.build.appId);
  assert.notEqual(next.appId, legacy.READING_PREVIEW.appId);
  assert.notEqual(next.name, pkg.build.productName);
  assert.notEqual(next.name, legacy.READING_PREVIEW.displayName);
  const revision = 'a'.repeat(40);
  const args = createArguments('/tmp/next-stage', revision);
  assert.equal(args[args.indexOf('--publish') + 1], 'never');
  assert(args.includes('-c.mac.identity=-'));
  assert(args.includes('-c.mac.notarize=false'));
  assert(args.includes('-c.appId=' + next.appId));
  const metadata = Object.fromEntries(args.filter(s => s.startsWith('-c.extraMetadata.')).map(s => {
    const [key, value] = s.slice('-c.extraMetadata.'.length).split('=');
    return [key, value === 'true' ? true : value];
  }));
  validateMetadata(metadata, revision);
  assert.equal(metadata.slipstreamMacSelection, true);
  assert.equal(metadata.slipstreamMemoryPressure, true);
  assert.equal(metadata.slipstreamDocumentAvailability, true);
  for (const override of [{ slipstreamBuildIdentity: 'developer-id' }, { slipstreamReadingPreview: false },
    { slipstreamNext: false }, { main: 'src/main/main.js' }, { slipstreamSourceRevision: 'b'.repeat(40) }]) {
    assert.throws(() => validateMetadata({ ...metadata, ...override }, revision));
  }
});
