'use strict';

const fs = require('node:fs');
const path = require('node:path');

// No paths come from the UI. Opening does not enumerate the directory.
// On first use the Slipstream folder may not exist yet.
process.parentPort.once('message', ({ data: directory }) => {
  let status = 'unavailable';
  try {
    if (path.isAbsolute(directory) && path.basename(directory) === 'Slipstream') {
      try {
        if (fs.lstatSync(directory).isSymbolicLink()) throw new Error('unsafe');
        fs.opendirSync(directory).closeSync();
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        fs.opendirSync(path.dirname(directory)).closeSync();
      }
      status = 'ready';
    }
  } catch (error) {
    if (error.code === 'EACCES' || error.code === 'EPERM') status = 'denied';
  }
  process.parentPort.postMessage(status);
});
