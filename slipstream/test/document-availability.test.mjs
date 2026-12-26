import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTermCardStore } from '../src/main/term-card-store.js';
import { createReadingReferenceStore } from '../src/main/reading-reference-store.js';
import { documentStates } from '../src/main/document-availability.js';

const saved = { term: 'pass', source: 'A second pass. Give the driver a pass.',
  selectionRange: { start: 33, end: 37 }, kind: 'concept', label: '凭证', meaning: '通行证', context: '给司机一张通行证。' };
const other = { ...saved, selectionRange: { start: 9, end: 13 }, meaning: '再过一遍' };

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'reading-availability-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const pending = new Set(), requests = [];
  const availability = async (files, download) => files.map(file => {
    assert.equal(path.dirname(file), dir);
    if (!pending.has(path.basename(file))) return 'local';
    if (download) requests.push(path.basename(file));
    return download ? 'requested' : 'deferred';
  });
  return { dir, pending, requests, cards: createTermCardStore(dir, availability),
    papers: createReadingReferenceStore(dir, availability) };
}

test('a local occurrence remains available while its neighbour is waiting to download', async t => {
  const { dir, pending, requests, cards } = await fixture(t);
  const first = (await cards.save(other)).card;
  const last = (await cards.save(saved)).card;
  pending.add(first.fileName);
  await fs.writeFile(path.join(dir, 'broken.md'), 'not a card');
  const list = await cards.list();
  assert.deepEqual(list.cards.map(c => c.id), [last.id]);
  assert.equal(list.unreadable, 1);
  assert.equal(list.deferred, 1);
  assert.equal((await cards.findMatching(saved)).id, last.id);
  await assert.rejects(cards.findMatching(other), /card-not-downloaded/);
  assert.deepEqual(requests, []);
  assert.deepEqual(await cards.availability(), { deferred: 1, requested: 0 });
  assert.deepEqual(requests, []);
  assert.deepEqual(await cards.availability(true), { deferred: 1, requested: 1 });
  assert.deepEqual(requests, [first.fileName]);
  assert.equal((await cards.list()).deferred, 1, 'starting a download does not make it local');
  pending.clear();
  assert.equal((await cards.findMatching(other)).id, first.id);
});

test('a pending source cannot create a duplicate, replace a draft, or remove an unseen link', async t => {
  const { dir, cards, pending } = await fixture(t);
  const first = (await cards.save(other)).card;
  const last = (await cards.save(saved)).card;
  const linked = await cards.edit(last.id, { ...last, links: [first.id] }, last.revision);
  const original = await fs.readFile(path.join(dir, linked.fileName));
  pending.add(first.fileName);
  assert.equal((await cards.save(saved)).existing, true);
  await assert.rejects(cards.save(other), /card-not-downloaded/);
  await assert.rejects(cards.edit(first.id, first, first.revision), /card-not-downloaded/);
  await assert.rejects(cards.edit(last.id, { ...linked, notes: '待保留的草稿' }, linked.revision), /card-not-downloaded/);
  assert.deepEqual(await fs.readFile(path.join(dir, linked.fileName)), original);
  assert.equal((await fs.readdir(dir)).length, 2);
  pending.clear();
  assert.equal((await cards.save(other)).card.id, first.id);
  assert.equal((await cards.edit(last.id, { ...linked, notes: '可以保存了' }, linked.revision)).notes, '可以保存了');
});

test('a failed metadata check is different from a bad Markdown file or a cloud download', async t => {
  const { dir, cards } = await fixture(t);
  const first = (await cards.save(other)).card;
  const second = (await cards.save(saved)).card;
  const limited = createTermCardStore(dir, files => files.map(file =>
    path.basename(file) === first.fileName ? 'unavailable' : 'local'));
  const snapshot = await limited.list();
  assert.equal(snapshot.unreadable, 1);
  assert(!snapshot.deferred);
  assert.equal((await limited.findMatching(saved)).id, second.id);
  await assert.rejects(limited.findMatching(other), /card-status-unavailable/);
  await assert.rejects(limited.save(other), /card-status-unavailable/);
  assert.equal((await cards.list()).cards.length, 2);
  await fs.writeFile(path.join(dir, 'readme.md'), '# Custom notes');
  const unrelated = { ...saved, source: 'You need a pass.', selectionRange: undefined };
  assert(!(await cards.save(unrelated)).existing);
});

test('a pending reference file stays untouched until it genuinely becomes available', async t => {
  const { dir, papers, pending, requests } = await fixture(t);
  const item = await papers.create('线性代数');
  const file = path.join(dir, 'references.json');
  const original = await fs.readFile(file);
  pending.add('references.json');
  await assert.rejects(papers.read(), /reference-not-downloaded/);
  await assert.rejects(papers.create('新章节'), /reference-not-downloaded/);
  await assert.rejects(papers.rename(item.id, '重命名'), /reference-not-downloaded/);
  assert.deepEqual(requests, []);
  assert.deepEqual(await fs.readFile(file), original);
  await assert.rejects(papers.read({ download: true }), /reference-download-requested/);
  assert.deepEqual(requests, ['references.json']);
  pending.clear();
  assert.equal((await papers.read()).activePaperId, item.id);
});

test('a reference file that changes or goes offline during a save is left alone', async t => {
  const { dir, papers } = await fixture(t);
  const item = await papers.create('流量模型');
  const file = path.join(dir, 'references.json');
  for (const interruption of ['edit', 'offline', 'vanished']) {
    let checks = 0;
    const writer = createReadingReferenceStore(dir, async () => {
      if (++checks === 2) {
        if (interruption === 'edit') await papers.rename(item.id, '别处修改的新标题');
        if (interruption === 'offline') return ['deferred'];
        if (interruption === 'vanished') await fs.unlink(file);
      }
      return ['local'];
    });
    await assert.rejects(writer.rename(item.id, '旧窗口中的标题'),
      interruption === 'offline' ? /reference-not-downloaded/ : /reference-conflict/);
    if (interruption === 'vanished') assert.deepEqual(await fs.readdir(dir), []);
    else {
      assert.equal((await papers.read()).papers[0].title, '别处修改的新标题');
      assert.deepEqual(await fs.readdir(dir), ['references.json']);
    }
  }
});

test('independent first saves cannot silently replace a newly created reference file', async t => {
  const { dir } = await fixture(t);
  const readers = Array.from({ length: 2 }, () => createReadingReferenceStore(dir));
  const out = await Promise.allSettled(readers.map((store, n) => store.create('论文 ' + n)));
  const papers = (await readers[0].read()).papers;
  for (const result of out) {
    if (result.status === 'fulfilled') assert(papers.some(paper => paper.id === result.value.id));
    else assert.match(result.reason.message, /reference-conflict/);
  }
  assert(papers.length >= 1);
  assert.deepEqual(await fs.readdir(dir), ['references.json']);
});

test('a failed inspection can never be mistaken for a complete set of documents', async () => {
  for (const reply of [null, [], [true], Array(1), ['unknown'], ['local', 'local']]) {
    await assert.rejects(documentStates(() => reply, ['input']), /document-status-unavailable/);
  }
});

test('macOS checks metadata without opening files or following links', {
  skip: process.platform !== 'darwin',
}, async t => {
  const require = createRequire(import.meta.url);
  const { compile } = require('../scripts/build-mac-selection');
  const { dir } = await fixture(t);
  const lib = path.join(dir, 'documents.node');
  compile(lib, fileURLToPath(new URL('../scripts/ReadingDocuments.m', import.meta.url)));
  const inspect = require(lib);
  const file = path.join(dir, '一张卡片 🧩.md'), link = path.join(dir, '链接.md');
  await fs.writeFile(file, 'local');
  await fs.symlink(file, link);
  const paths = [file, link, dir, path.join(dir, 'missing.md')];
  const statuses = ['local', 'unavailable', 'unavailable', 'unavailable'];
  assert.deepEqual(await inspect(paths, false), statuses);
  assert.deepEqual(await inspect(paths, true), statuses);
  assert.deepEqual(await documentStates(inspect, Array(40).fill(paths).flat()), Array(40).fill(statuses).flat());
  assert.equal(await fs.readFile(file, 'utf8'), 'local');
  for (const bad of [[], [123], [file + '\0suffix'], ['relative'], [file.repeat(200)], Array(129).fill(file)]) {
    assert.throws(() => inspect(bad, false), /invalid/i);
  }
  assert.throws(() => inspect([file], 1), /invalid/i);
});

test('the Mac library waits for actual files and keeps unsaved notes and links', {
  skip: process.platform !== 'darwin',
}, async t => {
  const { dir } = await fixture(t);
  const electron = createRequire(import.meta.url)('electron');
  const script = fileURLToPath(new URL('./helpers/document-availability.cjs', import.meta.url));
  const output = execFileSync(electron, [script, dir], { encoding: 'utf8', timeout: 35_000 });
  assert.match(output, /Document recovery passed/);
});
