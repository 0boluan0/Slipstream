'use strict';

// File names come from the two document stores, never from an IPC argument.
// A request to fetch an item does not mean its contents are readable yet.
async function documentStates(inspect, paths, download = false) {
  if (!inspect) return paths.map(() => 'local');
  const result = [];
  for (let index = 0; index < paths.length; index += 128) {
    const batch = paths.slice(index, index + 128);
    const states = await inspect(batch, download === true);
    if (!Array.isArray(states) || states.length !== batch.length
        || Array.from(states).some(value => !['local', 'deferred', 'requested', 'unavailable'].includes(value))) {
      throw new Error('document-status-unavailable');
    }
    result.push(...states);
  }
  return result;
}

async function requireLocalFile(inspect, file, kind, download = false) {
  if (!inspect) return;
  const [status] = await documentStates(inspect, [file], download);
  if (status === 'unavailable') throw new Error('document-status-unavailable');
  if (status === 'requested') throw new Error(kind + '-download-requested');
  if (status === 'deferred') throw new Error(kind + '-not-downloaded');
}

module.exports = { documentStates, requireLocalFile };
