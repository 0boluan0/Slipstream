'use strict';

// Chromium may still be writing the profile when the last window closes.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const entries = new Map([
  ['home', 'check-reading-home-native.js'],
  ['usability', 'check-reading-usability-native.js'],
  ['glyphs', 'check-prose-glyph-native.js'],
  ['recovery', 'check-reading-recovery-native.js'],
]);

function run(kind, args) {
  const entry = entries.get(kind);
  if (!entry) throw new Error('Unknown reading window check');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), `slipstream-${kind}-`));
  const child = spawn(require('electron'), [
    path.join(__dirname, entry), ...args,
  ], {
    stdio: 'inherit',
    env: { ...process.env, SLIPSTREAM_READING_TEST_WORK: work },
  });
  let failed = false;
  child.on('error', (error) => { failed = true; console.error(error); });
  child.on('close', (code) => {
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 });
    } catch (error) {
      failed = true;
      console.error(`Could not clean reading test directory: ${work}`, error);
    }
    process.exitCode = failed || code !== 0 ? 1 : 0;
  });
}

if (require.main === module) run(process.argv[2], process.argv.slice(3));
module.exports = { run };
