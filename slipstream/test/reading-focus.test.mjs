import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTermCardStore } from '../src/main/term-card-store.js';
import { setupPins } from './helpers/detached-pins.cjs';

test('查第二段中公式后重复的单词时，进度和结果都保留段内位置，保存仍按完整原文定位', async t => {
  const source = 'A first limit.\n\nThe limit of $a_n$ exists. Its limit is finite.';
  const answer = Promise.withResolvers();
  const requests = [];
  const { manager, cards } = setupPins({
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
    processReadingText: async request => {
      if (request.kind === 'translate') return { translation: '译文', terms: [] };
      requests.push(request);
      return answer.promise;
    },
  });
  t.after(() => manager.dispose());
  assert(manager.openText(source).success);
  const [card] = cards;
  card.act('ready');
  await tick();
  const { segments, revision } = card.state;
  assert.equal(segments.length, 2);
  const start = segments[1].source.lastIndexOf('limit');
  const bounds = { start, end: start + 5 };
  const intent = { ...bounds, segmentId: segments[1].id, revision };
  const active = card.act('lookup', intent);
  await tick();
  assert.equal(card.state.lookupStatus, 'loading');
  assert.deepEqual(card.state.lookup.originalRange, bounds);
  const fullStart = source.lastIndexOf('limit');
  const absolute = { start: fullStart, end: fullStart + 5 };
  assert.deepEqual(requests[0].selectionRange, absolute);
  answer.resolve({ lookup: { meaning: '极限', basis: 'contextual', note: '数列趋近的值' } });
  await active;
  assert.equal(card.state.lookupStatus, 'done');
  assert.deepEqual(card.state.lookup.selectionRange, absolute);
  assert.deepEqual(card.act('ready').state.lookup.originalRange, bounds);
  await card.act('dismiss-lookup');
  assert.equal(card.state.lookup, null);
  await card.act('lookup', intent);
  assert.deepEqual(card.state.lookup.originalRange, bounds);
  assert.equal(requests.length, 1);
});

test('限速与极限用同一个英文词时，重开后取回所选位置的解释和标签', async t => {
  const path = await mkdtemp(join(tmpdir(), 'reading-focus-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  const source = 'A speed limit.\n\nThe limit of $a_n$ exists. Its limit is finite.';
  const store = createTermCardStore(path);
  const terms = [];
  async function open(cardsOnDisk) {
    const { manager, cards } = setupPins({
      getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
      saveTermCard: cardsOnDisk.save, findTermCard: cardsOnDisk.findMatching,
      processReadingText: async ({ kind, text, selectionRange }) => {
        if (kind === 'translate') {
          const start = text.indexOf('limit');
          const label = text.includes('speed') ? '限速' : '极限';
          return { translation: label, terms: [{ quote: 'limit', label, start, end: start + 5 }] };
        }
        const meaning = selectionRange.start === source.lastIndexOf('limit') ? '这里的极限是有限数' : '数列趋近的值';
        terms.push(meaning);
        return { lookup: { basis: 'contextual', note: '', meaning } };
      },
    });
    t.after(() => manager.dispose());
    assert(manager.openText(source).success);
    const [card] = cards;
    card.act('ready');
    await tick();
    return card;
  }
  const first = await open(store);
  const segment = first.state.segments[1];
  const positions = [segment.source.indexOf('limit'), segment.source.lastIndexOf('limit')];
  const intent = (card, start) => ({ revision: card.state.revision, segmentId: segment.id, start, end: start + 5 });
  for (const start of positions) {
    await first.act('lookup', intent(first, start));
    assert(await first.act('save-term'));
    await first.act('dismiss-lookup');
  }
  const disk = createTermCardStore(path);
  const saved = (await disk.list()).cards.sort((a, b) => a.selectionRange.start - b.selectionRange.start);
  assert.deepEqual(saved.map(c => c.label), ['极限', '']);
  assert.deepEqual(saved.map(c => c.selectionRange.start), positions.map(n => source.indexOf(segment.source) + n));
  const reopened = await open(disk);
  for (const [index, start] of positions.entries()) {
    await reopened.act('lookup', intent(reopened, start));
    assert(reopened.state.lookup.localCard);
    assert.equal(reopened.state.lookup.originalRange.start, start);
    assert.equal(reopened.state.lookup.meaning, terms[index]);
  }
  assert.deepEqual(terms, ['数列趋近的值', '这里的极限是有限数']);
});
