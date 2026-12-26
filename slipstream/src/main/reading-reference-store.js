'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { requireLocalFile } = require('./document-availability');
const { referenceCandidateKey, referenceOccurrences, referenceSymbol } = require('./reading-references');

const bounded = (value, limit) => typeof value === 'string' && value.length <= limit;
const validId = (id) => typeof id === 'string' && /^[a-f0-9-]{36}$/u.test(id);
const validSourceKey = (key) => typeof key === 'string' && /^[a-f0-9]{64}$/u.test(key);

function manualEvidenceMatches(source, evidence) {
  if (source.includes(evidence)) return true;
  // A reader may copy the sentence from the PDF while the captured OCR keeps
  // line wrapping, a split word, or a superscript footnote as an asterisk.
  // Match only a contiguous passage and retain both original strings on disk.
  const normalized = (text, joinSplitWords) => text.replace(/\r\n?/gu, '\n')
    .replace(/(\p{L})-\s*\n\s*(?=\p{L})/gu, joinSplitWords ? '$1' : '$1-')
    .replace(/(\p{L}{2,})[*⁰¹²³⁴⁵⁶⁷⁸⁹]+(?=\s|[.,;:]|$)/gu, '$1')
    .replace(/\s+/gu, ' ').trim();
  return [true, false].some((joinSplitWords) =>
    normalized(source, joinSplitWords).includes(normalized(evidence, joinSplitWords)));
}

function validateEntry(input) {
  if (!bounded(input?.symbol, 120) || !input.symbol.trim() || !bounded(input.meaning, 1500) || !input.meaning.trim()
    || !bounded(input.scope, 160) || !bounded(input.evidence, 3000) || !bounded(input.source, 10000)
    || !['excerpt', 'manual'].includes(input.origin)
    || (input.origin === 'excerpt' && (!input.evidence || !referenceOccurrences(input.evidence, input.symbol).length))) {
    throw new Error('reference-invalid-entry');
  }
  if (input.evidence && !input.source.includes(input.evidence)) {
    if (input.origin !== 'manual') throw new Error('reference-invalid-entry');
    if (!manualEvidenceMatches(input.source, input.evidence)) throw new Error('reference-evidence-mismatch');
  }
}

function createReadingReferenceStore(directory, inspect) {
  const file = path.join(directory, 'references.json');
  let writes = Promise.resolve();
  async function contents({ download = false } = {}) {
    let present = false;
    try {
      if ((await fs.lstat(directory)).isSymbolicLink()) throw new Error('reference-unsafe-directory');
      const stat = await fs.lstat(file);
      present = true;
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new Error('reference-invalid-file');
      await requireLocalFile(inspect, file, 'reference', download);
      return await fs.readFile(file);
    } catch (error) {
      if (error.code === 'EDEADLK') throw new Error('reference-not-downloaded');
      if (error.code !== 'ENOENT') throw error;
      if (present) throw new Error('reference-conflict');
      return null;
    }
  }
  function decode(bytes) {
    if (bytes === null) return { version: 1, activePaperId: null, papers: [] };
    const data = JSON.parse(bytes.toString('utf8'));
    if (data.version !== 1 || !Array.isArray(data.papers) || (data.activePaperId !== null && !validId(data.activePaperId))) throw new Error('reference-invalid-file');
    const ids = new Set();
    const sources = new Set();
    for (const paper of data.papers) {
      if (!validId(paper.id) || ids.has(paper.id) || !bounded(paper.title, 120) || !paper.title.trim()
        || !Array.isArray(paper.entries) || (paper.sourceKey !== undefined && !validSourceKey(paper.sourceKey))
        || (paper.sourceKey && sources.has(paper.sourceKey))) throw new Error('reference-invalid-file');
      ids.add(paper.id);
      if (paper.sourceKey) sources.add(paper.sourceKey);
      const entries = new Set();
      for (const entry of paper.entries) {
        validateEntry(entry);
        if (!validId(entry.id) || entries.has(entry.id) || !Number.isSafeInteger(entry.revision)) throw new Error('reference-invalid-file');
        entries.add(entry.id);
        if (entry.origin === 'excerpt') entry.symbol = referenceSymbol(entry.symbol);
      }
    }
    if (data.activePaperId && !ids.has(data.activePaperId)) throw new Error('reference-invalid-file');
    return data;
  }
  async function read(options) {
    return decode(await contents(options));
  }
  async function installFirstFile(temporary) {
    // An independent first save must not replace an item that arrived mid-write.
    try { await fs.link(temporary, file); }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error('reference-conflict');
      if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(error.code)) throw error;
      try { await fs.copyFile(temporary, file, fs.constants.COPYFILE_EXCL); }
      catch (failure) {
        if (failure.code === 'EEXIST') throw new Error('reference-conflict');
        throw failure;
      }
    }
  }
  function mutate(operation) {
    const next = writes.then(async () => {
      const original = await contents();
      const data = decode(original);
      const result = operation(data);
      const text = JSON.stringify(data, null, 2) + '\n';
      if (Buffer.byteLength(text) > 32 * 1024 * 1024) throw new Error('reference-store-full');
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      if ((await fs.lstat(directory)).isSymbolicLink()) throw new Error('reference-unsafe-directory');
      const temporary = path.join(directory, `.${randomUUID()}.tmp`);
      try {
        await fs.writeFile(temporary, text, { flag: 'wx', mode: 0o600 });
        if (original === null) await installFirstFile(temporary);
        else {
          const current = await contents();
          if (!current?.equals(original)) throw new Error('reference-conflict');
          await fs.rename(temporary, file);
        }
      } finally { await fs.unlink(temporary).catch(() => {}); }
      return result;
    });
    writes = next.catch(() => {});
    return next;
  }
  function find(data, id) {
    const paper = data.papers.find((item) => item.id === id);
    if (!paper) throw new Error('reference-paper-not-found');
    return paper;
  }
  function title(value) {
    if (!bounded(value, 120) || !value.trim()) throw new Error('reference-invalid-title');
    return value.trim();
  }
  function bindSource(data, paper, sourceKey) {
    if (sourceKey === undefined) return;
    if (!validSourceKey(sourceKey)) throw new Error('reference-invalid-source');
    for (const other of data.papers) if (other !== paper && other.sourceKey === sourceKey) delete other.sourceKey;
    paper.sourceKey = sourceKey;
  }
  const touch = (paper) => { paper.updated = new Date().toISOString(); };
  return {
    read, directory,
    create: (name, sourceKey) => mutate((data) => {
      const paper = { id: randomUUID(), title: title(name), entries: [], updated: new Date().toISOString() };
      bindSource(data, paper, sourceKey);
      data.papers.unshift(paper);
      data.activePaperId = paper.id;
      return paper;
    }),
    select: (id, sourceKey) => mutate((data) => {
      if (id !== null) bindSource(data, find(data, id), sourceKey);
      data.activePaperId = id;
    }),
    rename: (id, name) => mutate((data) => { const paper = find(data, id); paper.title = title(name); touch(paper); }),
    add: (id, input) => mutate((data) => {
      validateEntry(input);
      const symbol = input.origin === 'excerpt' ? referenceSymbol(input.symbol) : input.symbol.trim();
      const paper = find(data, id);
      const key = referenceCandidateKey({ ...input, symbol });
      const existing = paper.entries.find((entry) => referenceCandidateKey(entry) === key);
      if (existing) return existing;
      const entry = { ...input, symbol, meaning: input.meaning.trim(), id: randomUUID(), revision: 1 };
      paper.entries.push(entry);
      touch(paper);
      return entry;
    }),
    edit: (paperId, id, input, revision) => mutate((data) => {
      validateEntry(input);
      const paper = find(data, paperId);
      const entry = paper.entries.find((item) => item.id === id);
      if (!entry || entry.revision !== revision) throw new Error('reference-conflict');
      Object.assign(entry, input, { id, revision: revision + 1,
        symbol: input.origin === 'excerpt' ? referenceSymbol(input.symbol) : input.symbol.trim() });
      touch(paper);
      return entry;
    }),
    removeEntry: (paperId, id, revision) => mutate((data) => {
      const paper = find(data, paperId);
      const entry = paper.entries.find((item) => item.id === id);
      if (!entry || entry.revision !== revision) throw new Error('reference-conflict');
      paper.entries = paper.entries.filter((item) => item.id !== id);
      touch(paper);
      return entry;
    }),
    removePaper: (id) => mutate((data) => {
      const paper = find(data, id);
      data.papers = data.papers.filter((item) => item.id !== id);
      if (data.activePaperId === id) data.activePaperId = null;
      return paper;
    }),
    restorePaper: (paper) => mutate((data) => {
      if (data.papers.some((item) => item.id === paper.id)) throw new Error('reference-conflict');
      const restored = { ...paper };
      // Undo restores content without replacing a newer document association.
      if (data.papers.some((item) => item.sourceKey && item.sourceKey === restored.sourceKey)) delete restored.sourceKey;
      data.papers.unshift(restored);
      data.activePaperId = paper.id;
    }),
  };
}

module.exports = { createReadingReferenceStore };
