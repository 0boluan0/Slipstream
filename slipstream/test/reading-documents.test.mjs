import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createReadingDocuments } from '../src/main/reading-documents.js';

async function fixture(t) {
  const profile = await mkdtemp(join(tmpdir(), 'slipstream-documents-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const calls = [];
  const saved = { term: 'secret-fixture-term' };
  const cards = {
    list: async () => { calls.push('list'); return { unreadable: 0, cards: [saved] }; },
    save: async card => { calls.push('save'); return { card }; },
    findMatching: async input => { calls.push('match'); return input.term === saved.term ? saved : null; },
  };
  const references = { read: async () => { calls.push('read'); return { papers: [], activePaperId: null }; } };
  const open = (revision = 'a'.repeat(40)) => createReadingDocuments({ profile, revision, cards, references });
  return { calls, saved, open, cards, references, profile };
}

test('temporary reading does not touch Documents and explicit use enables each store separately', async t => {
  const { calls, saved, open, profile } = await fixture(t);
  const first = open();
  assert.equal(first.references.allowAutomaticRead(), false);
  assert.equal(await first.cards.findMatching(saved), null);
  assert.deepEqual(calls, []);
  assert.deepEqual(await readdir(profile), []);
  await first.cards.list();
  assert.equal(await first.cards.findMatching(saved), saved);
  const restarted = open();
  assert.equal(await restarted.cards.findMatching(saved), saved);
  assert.equal(restarted.references.allowAutomaticRead(), false);
  await restarted.references.read();
  assert.equal(open().references.allowAutomaticRead(), true);
  assert.deepEqual(calls, ['list', 'match', 'match', 'read']);
  const replacement = open('b'.repeat(40));
  assert.equal(replacement.references.allowAutomaticRead(), false);
  assert.equal(await replacement.cards.findMatching(saved), null);
  for (const entry of await readdir(profile)) {
    assert.equal((await readFile(join(profile, entry), 'utf8')).includes(saved.term), false);
  }
});

test('failed access stays optional and saving a card makes its next lookup local', async t => {
  const { open, saved, cards, references } = await fixture(t);
  cards.list = references.read = async () => { throw new Error('permission'); };
  const initial = open();
  await assert.rejects(initial.cards.list(), /permission/u);
  await assert.rejects(initial.references.read(), /permission/u);
  assert.equal(open().references.allowAutomaticRead(), false);
  assert.equal(await open().cards.findMatching(saved), null);
  const { card } = await initial.cards.save(saved);
  assert.equal(card, saved);
  assert.equal(await open().cards.findMatching(saved), saved);
});

test('the existing app retains its library behavior and private profile errors cannot swallow a successful save', async t => {
  const { open, profile, cards, references, saved } = await fixture(t);
  const stable = createReadingDocuments({ cards, references });
  assert.equal(stable.cards, cards);
  assert.equal(stable.references, references);
  const local = open();
  await rm(profile, { recursive: true, force: true });
  assert.equal((await local.cards.save(saved)).card, saved);
  assert.equal(await local.cards.findMatching(saved), saved);
});

test('an entirely unreadable library does not opt in and a successful retry restores automatic reads', async t => {
  const { open, cards, saved, calls } = await fixture(t);
  const list = cards.list;
  cards.list = async () => ({ unreadable: 2, cards: [] });
  await open().cards.list();
  assert.equal(await open().cards.findMatching(saved), null);
  assert.deepEqual(calls, []);
  cards.list = list;
  await open().cards.list();
  assert.equal(await open().cards.findMatching(saved), saved);
});

test('permission checks precede intentional access and never run on a fresh temporary query', async t => {
  const { cards, references, saved, calls, profile } = await fixture(t);
  const modes = [];
  let allowed = false;
  const access = { async check({ quick }) {
    modes.push(quick);
    if (!allowed) throw new Error('documents-denied');
  } };
  const docs = createReadingDocuments({ profile, cards, references, access });
  assert.equal(await docs.cards.findMatching(saved), null);
  assert.equal(docs.references.allowAutomaticRead(), false);
  assert.deepEqual(modes, []);
  await assert.rejects(docs.references.read(), /documents-denied/);
  await assert.rejects(docs.cards.list(), /documents-denied/);
  await assert.rejects(docs.cards.save(saved), /documents-denied/);
  assert.deepEqual(calls, []);
  allowed = true;
  await docs.cards.list();
  await docs.cards.findMatching(saved);
  await docs.references.read();
  assert.equal(docs.references.allowAutomaticRead(), true);
  assert.deepEqual(modes, [false, false, true, false, true, false]);
  assert.deepEqual(calls, ['list', 'match', 'read']);
});
