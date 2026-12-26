import assert from 'node:assert/strict';
import test from 'node:test';
import { runAppleTool } from '../scripts/apple-tool-retry.js';

const busy = 'hdiutil: verify failed - Resource temporarily unavailable';

function replay(messages, verb = 'verify', tool = '/usr/bin/hdiutil') {
  const calls = [], delays = [];
  let failure;
  try {
    runAppleTool(tool, [verb, '/tmp/example.dmg'], {}, {
      execute: (path, args) => {
        calls.push([path, ...args]);
        const stderr = messages[calls.length - 1];
        if (stderr) throw Object.assign(new Error('temporary tool output'), { stderr });
        return 'verified image';
      },
      log: () => {},
      pause: ms => delays.push(ms),
    });
  } catch (error) { failure = error; }
  return { calls, delays, failure };
}

test('a just-created disk image can be busy before its first read-only verification', () => {
  const result = replay([busy]);
  assert.ifError(result.failure);
  assert.equal(result.calls.length, 2);
  assert.deepEqual(result.calls[1], result.calls[0]);
  assert.equal(result.delays.length, 1);
  assert.ok(result.delays[0] > 0);
});

test('stop on persistent contention, invalid images or unrelated tools', () => {
  const invalid = 'hdiutil: verify failed - invalid checksum';
  const exhausted = replay(Array(8).fill(busy));
  assert.ok(exhausted.failure);
  assert.equal(exhausted.calls.length, 4);
  assert.equal(exhausted.delays.length, 3);
  for (const result of [replay([invalid]), replay([busy], 'create'), replay([busy], 'verify', '/usr/bin/codesign')]) {
    assert.ok(result.failure);
    assert.equal(result.calls.length, 1);
    assert.deepEqual(result.delays, []);
  }
  const corrupted = replay([busy, invalid]);
  assert.ok(corrupted.failure);
  assert.equal(corrupted.calls.length, 2);
});
