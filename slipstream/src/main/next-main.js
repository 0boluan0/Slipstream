'use strict';

const { app, systemPreferences } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const next = require('../shared/next-preview.cjs');
const metadata = require('../../package.json');

if (process.platform !== 'darwin' || process.arch !== 'arm64' || !app.isPackaged
  || metadata.main !== next.entry || metadata.slipstreamNext !== true
  || metadata.slipstreamReadingPreview !== true || metadata.slipstreamBuildIdentity !== 'local-adhoc') {
  throw new Error('Slipstream Next requires its own Apple silicon preview bundle.');
}
const profile = path.join(app.getPath('appData'), next.name);
const session = path.join(profile, 'session');
fs.mkdirSync(session, { recursive: true, mode: 0o700 });
app.setName(next.name);
app.setPath('userData', profile);
app.setPath('sessionData', session);
if (process.argv.includes('--screen-permission-check')) {
  app.whenReady().then(() => {
    const status = systemPreferences.getMediaAccessStatus('screen');
    process.stdout.write(JSON.stringify({ status, version: app.getVersion(), name: app.getName() }) + '\n');
    app.exit(status === 'granted' ? 0 : 1);
  });
} else {
  require('./main');
}
