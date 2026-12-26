'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// macOS may suspend an open() in Documents until the reader answers a
// privacy prompt. Even an unawaited read can then hold up Electron shutdown.
// Record only successful, intentional use in this local build's own profile.
// This is a preference, never a replacement for the operating system's check.
function activation(profile, revision, name) {
  const file = path.join(profile, name + '-enabled');
  let enabled = false;
  try {
    const stat = fs.lstatSync(file);
    enabled = stat.isFile() && stat.size === revision.length && fs.readFileSync(file, 'utf8') === revision;
  } catch { /* A fresh or unreadable profile starts without automatic reads. */ }
  const enable = () => {
    if (enabled) return;
    enabled = true;
    const temporary = file + '.' + randomUUID();
    try {
      fs.writeFileSync(temporary, revision, { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, file);
    } catch {
      // A cache error must not turn a successful user operation into a failure.
      try { fs.unlinkSync(temporary); } catch { /* No staging file. */ }
    }
  };
  return { active: () => enabled, enable };
}

// Both stores expose asynchronous operations plus a directory path. Only an
// explicit first read of the collection can wait for a macOS folder prompt.
function guardStore(store, access, read) {
  if (!access) return store;
  const guarded = { ...store };
  for (const [name, operation] of Object.entries(store)) {
    if (typeof operation !== 'function') continue;
    guarded[name] = async (...args) => {
      await access.check({ quick: name !== read });
      return operation(...args);
    };
  }
  return guarded;
}

function createReadingDocuments({ cards: libraryStore, references: referenceStore, profile, revision, access }) {
  const cards = guardStore(libraryStore, access, 'list');
  const references = guardStore(referenceStore, access, 'read');
  if (!profile) return { cards, references };
  const build = /^[a-f0-9]{40}$/u.test(revision) ? revision : randomUUID();
  const library = activation(profile, build, 'reading-library');
  const papers = activation(profile, build, 'reading-references');
  return {
    cards: {
      ...cards,
      async list() {
        const result = await cards.list();
        if (!result.unreadable || result.cards.length) library.enable();
        return result;
      },
      async save(input) {
        const result = await cards.save(input);
        library.enable();
        return result;
      },
      async findMatching(input) {
        return library.active() ? cards.findMatching(input) : null;
      },
    },
    references: {
      ...references,
      allowAutomaticRead: papers.active,
      async read(options) {
        const data = await references.read(options);
        papers.enable();
        return data;
      },
    },
  };
}

module.exports = { createReadingDocuments };
