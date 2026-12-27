import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { setupPins } from './helpers/detached-pins.cjs';
import service from '../src/main/reading-service.js';

const draft = String.raw`\[p = \sqrt{r}\]`;
const correction = String.raw`\[p = -\sqrt{r}\]`;
const plain = 'The following rule holds for each sample.';
const result = text => ({ text, translation: text, terms: [], references: [], uncertain: [] });
const destination = { backend: 'on_device', model: 'reader', endpoint: '' };

function selection(width = 75, height = 25) {
  const data = Buffer.alloc(33);
  data.write('89504e470d0a1a0a0000000d49484452', 'hex');
  data.writeUInt32BE(width, 16);
  data.writeUInt32BE(height, 20);
  return {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    toDataURL: () => 'data:image/png;base64,' + data.toString('base64'),
    crop: region => selection(region.width, region.height),
  };
}
const input = { image: selection().toDataURL(), destination };
const handwriting = { ...input, handwriting: 'formula' };

test('local warm-up only sends stage names to the active image card and cannot overwrite a correction', async t => {
  const hold = Promise.withResolvers();
  const { open, photos } = setup(t, { readHandwriting: async data => {
    photos.push(data);
    data.onLocalStage?.('verifying');
    return hold.promise;
  } });
  const card = open();
  await tick();
  assert.equal(card.act('ready').state.localStage, 'verifying');
  const events = [];
  card.on('message', (name, value) => { if (name === 'reading-pin:stage') events.push(value); });
  const report = photos[0].onLocalStage;
  report('verifying');
  report('private diagnostic');
  report('starting');
  const revision = card.state.revision;
  assert.deepEqual(events, [{ revision, stage: 'starting' }]);
  report('ready');
  hold.resolve({ source: draft });
  await tick();
  assert.equal(card.state.phase, 'review');
  assert(card.act('translate', { revision: card.state.revision, text: correction }));
  await tick();
  report('queued');
  assert.equal(events.length, 2);
  assert.equal(card.state.sourceText, correction);
  assert.equal(card.act('ready').state.localStage, '');
});

test('an explanation has a separate stage, protected against late updates from dismissed lookups', async t => {
  const hold = Promise.withResolvers();
  let report;
  const { cards, manager } = setup(t, { processReadingText: service.createReadingProcessor(async (...args) => {
    const options = args[9];
    if (options.task !== 'clarify') return JSON.stringify({ translation: '这条规则适用于每个样本。', terms: [] });
    report = options.onLocalStage;
    report?.('starting');
    return hold.promise;
  }) });
  assert(manager.openText(plain).pinned);
  const card = cards[0];
  card.act('ready');
  await tick();
  assert.equal(card.state.phase, 'done');
  const request = { revision: card.state.revision, segmentId: 0, target: 'paragraph', question: '哪些样本适用？' };
  const answer = card.act('lookup', request);
  await tick();
  const pending = card.act('ready').state;
  assert.equal(pending.localStage, '');
  assert.equal(pending.localLookupStage, 'starting');
  assert(card.act('dismiss-lookup'));
  report('verifying');
  hold.resolve(JSON.stringify({ answer: '每个样本。' }));
  await answer;
  assert.equal(card.act('ready').state.localLookupStage, '');
  assert(!card.state.lookup);
});

test('an exact symbol alone stays an incomplete answer, does not become context, and can be asked again', async t => {
  let calls = 0;
  const { open } = setup(t, { processReadingText: service.createReadingProcessor(async (...args) => {
    assert.equal(args[1], 'on_device');
    assert(!JSON.parse(args[4]).previous);
    return JSON.stringify({ answer: ++calls === 1 ? 'r' : '根号里是 $r$。' });
  }) });
  const card = open();
  await tick();
  assert(card.act('translate', { revision: card.state.revision, text: draft }));
  await tick();
  const request = { revision: card.state.revision, segmentId: 0, target: 'paragraph', question: '根号里写的是什么？' };
  await card.act('lookup', request);
  assert.equal(card.state.lookupStatus, 'error');
  assert.equal(card.state.lookup.fragment, 'r');
  assert(!card.state.lookup.reply);
  assert(!card.state.lookup.meaning);
  assert.equal(calls, 1);
  await card.act('lookup', { ...request, question: '请用文字说明根号的范围。' });
  assert.equal(calls, 2);
  assert.equal(card.state.lookupStatus, 'done');
  assert.equal(card.state.lookup.meaning, '根号里是 $r$。');
  assert(!card.state.lookup.fragment);
});

function comparisonSetup(t, compare) {
  const resized = selection(260, 130);
  const imageData = { ...selection(400, 200), resize: ({ width, quality }) => {
    assert.deepEqual({ width, quality }, { width: 260, quality: 'best' });
    return resized;
  } };
  let extra = null, count = 0;
  const ref = setup(t, {
    nativeImage: {
      createFromBuffer: () => selection(),
      createFromDataURL: value => {
        assert.equal(value, input.image);
        return imageData;
      },
    },
    readHandwriting: opts => {
      count++;
      if (!opts.onlyIfIdle) return Promise.resolve({ source: opts.mode === 'formula' ? draft : plain });
      extra = opts;
      return compare();
    },
  });
  return { ...ref, resized, extra: () => extra, count: () => count };
}

test('a second reading is a suggestion only and uses a smaller copy of the trusted pixels', async t => {
  const wait = Promise.withResolvers();
  const { open, resized, translations, extra } = comparisonSetup(t, () => wait.promise);
  const card = open();
  await tick();
  assert.equal(card.state.phase, 'review');
  assert.equal(card.state.correctionText, draft);
  assert.equal(extra()?.image, resized.toDataURL());
  assert.equal(extra().mode, 'formula');
  assert.equal(extra().settingsSnapshot.activeBackend, 'on_device');
  wait.resolve({ source: correction });
  await tick();
  assert.equal(card.state.handwritingAlternate, correction);
  assert.equal(card.state.sourceText, draft);
  assert.equal(card.state.correctionText, draft);
  assert.equal(translations.length, 0);
  assert.equal(card.act('translate', { revision: card.state.revision, text: correction }), true);
  await tick();
  assert.equal(card.state.handwritingAlternate, null);
  assert.equal(translations[0].transcribedText, correction);
});

test('a late alternative never replaces an edit or blocks confirmation', async t => {
  const pending = Promise.withResolvers();
  const { open, extra, translations } = comparisonSetup(t, () => pending.promise);
  const card = open();
  await tick();
  assert.equal(card.act('translate', { revision: card.state.revision, text: correction }), true);
  assert.equal(extra()?.signal.aborted, true);
  pending.resolve({ source: '$$k=4$$' });
  await tick();
  assert.equal(card.state.phase, 'done');
  assert.equal(card.state.handwritingAlternate, null);
  assert.equal(card.state.sourceText, correction);
  assert.equal(translations.length, 1);
});

test('a second reading is omitted for notes, invalid output, unavailability and immaterial changes', async t => {
  const notes = comparisonSetup(t, () => assert.fail('re-reading notes'));
  notes.open({ ...input, handwriting: 'note' });
  await tick();
  assert.equal(notes.count(), 1);
  for (const answer of [draft, '$$p=\\sqrt{r}$$', 'x', 'not math', '$$\\broken{}$$', null, 'error']) {
    const ref = comparisonSetup(t, async () => {
      if (answer === 'error') throw new Error('handwriting-incomplete');
      return answer && { source: answer };
    });
    const card = ref.open();
    await tick();
    assert.equal(ref.count(), 2);
    assert.equal(card.state.phase, 'review');
    assert.equal(card.state.correctionText, draft);
    assert(!card.state.handwritingAlternate);
  }
});

test('stale retries cannot re-open a failed draft, a current retry reads the same pixels', async t => {
  const captures = [];
  const { open, translations } = setup(t, { readHandwriting: async ({ image }) => {
    captures.push(image);
    if (captures.length === 1) throw new Error('handwriting-incomplete');
    return { source: draft };
  } });
  const card = open();
  await tick();
  assert.equal(card.state.phase, 'error');
  const { revision } = card.state;
  assert.equal(card.act('translate', { revision: revision - 1, retryFailed: true }), false);
  assert.equal(card.act('translate', { revision, retryFailed: true }), true);
  await tick();
  assert.deepEqual(captures, [input.image, input.image]);
  assert.equal(card.state.correctionText, draft);
  assert.equal(translations.length, 0);
});

test('switching processing while a draft is arriving drops it and hides the local-only option', async t => {
  const pending = Promise.withResolvers();
  let submitted;
  const { manager, open, translations, settings } = setup(t, { readHandwriting: async data => {
    submitted = data;
    return pending.promise;
  } });
  const card = open();
  assert.equal(card.state.handwritingAvailable, true);
  manager.invalidateProcessing();
  settings.activeBackend = 'openai';
  pending.resolve({ source: draft });
  await tick();
  assert.equal(submitted.signal.aborted, true);
  assert.equal(card.state.phase, 'error');
  assert.equal(card.state.handwritingAvailable, false);
  assert.equal(card.state.sourceText, '');
  assert.equal(translations.length, 0);
  assert.equal(card.act('read-handwriting', { mode: 'note', revision: card.state.revision }).success, false);
  manager.invalidateProcessing();
  settings.activeBackend = 'on_device';
  await tick();
  assert.equal(card.state.handwritingAvailable, true);
});

test('closing while a draft is pending aborts and discards the result', async t => {
  const pending = Promise.withResolvers();
  let submitted;
  const { open, translations } = setup(t, { readHandwriting: data => {
    submitted = data;
    return pending.promise;
  } });
  const card = open();
  card.act('close');
  pending.resolve({ source: draft });
  await tick();
  assert.equal(submitted.signal.aborted, true);
  assert.equal(card.isDestroyed(), true);
  assert.equal(translations.length, 0);
});

function setup(t, options = {}) {
  const settings = { activeBackend: destination.backend, activeModel: destination.model,
    setupMode: 'full', screenshotReadingMode: 'image' };
  const photos = [], translations = [], lookups = [];
  const { cards, manager } = setupPins({
    getSettings: () => ({ ...settings }),
    nativeImage: { createFromBuffer: () => selection() },
    handwritingAvailable: () => true,
    readHandwriting: async data => { photos.push(data); return { source: data.mode === 'formula' ? draft : plain }; },
    readScreenshot: async data => { translations.push(data); return result(data.transcribedText || 'Printed.'); },
    processReadingText: async data => { lookups.push(data); throw new Error('unexpected query'); },
    ...options,
  });
  t.after(() => manager.dispose());
  function open(payload = handwriting) {
    assert.equal(manager.openImage(payload).pinned, true);
    const card = cards.at(-1);
    card.act('ready');
    return card;
  }
  return { cards, manager, settings, photos, translations, lookups, open };
}

function screenCapture(t, choose, options) {
  const directory = mkdtempSync(join(tmpdir(), 'slipstream-selection-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, 'one-selection.png');
  const capture = setup(t, {
    requestCapturePermission: async () => ({ granted: true }),
    captureRegion: async (_, { onMode, defaultMode }) => {
      choose(onMode, defaultMode);
      writeFileSync(file, Buffer.from(input.image.split(',')[1], 'base64'));
      return file;
    },
    ...options,
  });
  return { ...capture, file };
}

test('the home screen can preselect one handwriting mode and still respects the final selection', async t => {
  const picked = [];
  let override;
  const { manager, photos, translations } = screenCapture(t, (choose, initial) => {
    picked.push(initial);
    choose(override || initial || 'regular');
  });
  assert((await manager.capture({ handwriting: 'formula' })).pinned);
  assert.equal(photos[0].mode, 'formula');
  manager.clear();
  override = 'note';
  assert((await manager.capture({ handwriting: 'formula' })).pinned);
  assert.equal(photos[1].mode, 'note');
  assert.equal(translations.length, 0);
  manager.clear();
  override = undefined;
  assert((await manager.capture()).pinned);
  assert.deepEqual(picked, ['formula', 'formula', undefined]);
  assert.equal(photos.length, 2);
  assert.equal(translations.length, 1);
});

test('a stale home choice cannot capture pixels if handwriting is no longer available', async t => {
  const calls = [];
  const { manager, settings, photos, translations } = screenCapture(t, () => calls.push('crop'), {
    requestCapturePermission: async () => { calls.push('prompt'); return { granted: true }; },
  });
  settings.activeBackend = 'custom';
  for (const handwriting of ['note', 'formula', 'invalid', null, {}]) {
    assert((await manager.capture({ handwriting })).cancelled);
  }
  assert.deepEqual(calls, []);
  assert.equal(photos.length + translations.length, 0);
});

test('a one-shot handwriting selection goes straight to review and the next crop uses the regular reader', async t => {
  let mode = 'formula';
  const { photos, translations, cards, manager, file } = screenCapture(t, select => select(mode));
  for (const choice of ['formula', 'note']) {
    mode = choice;
    assert((await manager.capture()).pinned);
    const card = cards.at(-1);
    const { state } = card.act('ready');
    assert.equal(state.phase, 'review');
    assert.equal(state.handwritingDraft, true);
    assert.equal(photos.at(-1).mode, choice);
    assert.equal(photos.at(-1).image, input.image);
    assert.equal(translations.length, 0);
    assert(!existsSync(file));
    manager.clear();
  }
  mode = 'regular';
  assert((await manager.capture()).pinned);
  assert.equal(photos.length, 2);
  assert.equal(translations.length, 1);
  assert(!existsSync(file));
});

test('mode changes cannot redirect pixels or send an unavailable handwriting choice', async t => {
  let picked = false;
  const { photos, settings, translations, cards, manager, file } = screenCapture(t, select => {
    select('formula');
    picked = true;
    settings.activeBackend = 'custom';
  });
  assert((await manager.capture()).cancelled);
  assert(picked);
  assert.equal(photos.length + translations.length + cards.length, 0);
  assert(!existsSync(file));
  let offered = true;
  const plain = screenCapture(t, select => { offered = select; }, { handwritingAvailable: () => false });
  assert((await plain.manager.capture()).pinned);
  assert.equal(offered, undefined);
  assert.equal(plain.photos.length, 0);
  assert.equal(plain.translations.length, 1);
});

test('handwriting is a draft until the reader confirms, then only the correction is read', async t => {
  const { photos, translations, lookups, open } = setup(t);
  const card = open();
  await tick();
  assert.equal(card.state.phase, 'review');
  assert.equal(card.state.correctionText, draft);
  assert.equal(card.state.handwriting, 'formula');
  assert.equal(card.state.handwritingDraft, true);
  assert.equal(card.state.image, input.image);
  assert.equal(card.state.translation, '');
  assert.equal(card.state.explainSupported, false);
  assert.equal(photos.length, 1);
  const revision = card.state.revision;
  assert.equal(card.act('translate', { revision, retryFailed: true }), false);
  assert.equal(card.act('translate', { revision: revision - 1, text: correction }), false);
  assert.equal(card.act('translate', { revision, text: draft.slice(0, -2) }), false);
  assert.equal(card.act('translate', { revision, text: plain }), false);
  assert.equal(card.act('cancel-review').state.correctionText, draft);
  assert.equal(card.state.notice, '');
  await card.act('lookup', { segmentId: 0, revision });
  assert.equal(card.act('copy'), false);
  assert.equal(card.act('recognize-formulas', { revision, sendImage: true }), false);
  assert.equal(translations.length + lookups.length, 0);
  assert.equal(card.act('translate', { revision, text: correction }), true);
  await tick();
  assert.equal(card.state.phase, 'done');
  assert.equal(card.state.handwritingDraft, false);
  assert.equal(card.state.sourceText, correction);
  assert.equal(card.state.explainSupported, true);
  assert.deepEqual(translations.map(x => x.transcribedText), [correction]);
  assert.equal(photos.length, 1);
  assert.equal(card.act('review').state.correctionText, correction);
  assert.equal(card.act('cancel-review').state.phase, 'done');
  assert.equal(card.state.translation, correction);
});

test('a draft, its retry, recrop and subsequent questions cannot be redirected by changing settings', async t => {
  const { settings, translations, lookups, manager, open } = setup(t);
  const card = open({ ...input, handwriting: 'note' });
  await tick();
  assert.equal(card.state.correctionText, plain);
  manager.invalidateProcessing();
  settings.activeBackend = 'openai';
  await tick();
  const revision = card.state.revision;
  assert.equal(card.act('translate', { revision, text: plain }), false);
  assert.equal(card.act('prepare-crop', { revision }).success, false);
  assert.equal(card.state.correctionText, plain);
  assert.equal(translations.length, 0);
  settings.activeBackend = 'on_device';
  manager.invalidateProcessing();
  await tick();
  assert.equal(card.act('translate', { revision: card.state.revision, text: plain }), true);
  await tick();
  assert.equal(translations.length, 1);
  manager.invalidateProcessing();
  settings.activeBackend = 'openai';
  await tick();
  assert.equal(card.state.explainSupported, false);
  await card.act('lookup', { revision: card.state.revision, segmentId: 0, target: 'paragraph' });
  card.act('translate', { revision: card.state.revision, retryFailed: true });
  await tick();
  assert.equal(translations.length, 1);
  assert.equal(lookups.length, 0);
});

test('unsupported modes, missing weights and a nonlocal destination never fall back to ordinary OCR', t => {
  const { cards, translations, photos, settings, manager } = setup(t, { handwritingAvailable: () => false });
  for (const mode of ['formula', 'note', 'unknown', null, 0, {}, '']) {
    assert.equal(manager.openImage({ ...input, handwriting: mode }).success, false);
  }
  settings.activeBackend = 'openai';
  assert.equal(manager.openImage({ ...handwriting, destination: { ...destination, backend: 'openai' } }).success, false);
  assert.equal(cards.length + photos.length + translations.length, 0);
});

test('re-reading a finished selection as handwriting keeps the printed result and uses trusted pixels', async t => {
  const { open, cards, photos, translations } = setup(t);
  const original = open(input);
  await tick();
  assert.equal(original.state.handwritingAvailable, true);
  const revision = original.state.revision;
  assert.equal(original.act('read-handwriting', { revision: revision - 1, mode: 'formula' }).success, false);
  assert.equal(original.act('read-handwriting', { revision, mode: 'note', image: 'untrusted' }).success, true);
  const next = cards.at(-1);
  next.act('ready');
  await tick();
  assert.equal(next.state.handwriting, 'note');
  assert.equal(next.state.correctionText, plain);
  assert.equal(original.state.translation, 'Printed.');
  assert.equal(photos[0].image, input.image);
  assert.equal(cards.length, 2);
  assert.equal(translations.length, 1);
  next.act('close');
  assert.equal(original.isDestroyed(), false);
});

test('switching during printed recognition cancels it without a second card or a late update', async t => {
  const old = Promise.withResolvers();
  let signal;
  const { open, cards } = setup(t, { readScreenshot: data => { signal = data.signal; return old.promise; } });
  const card = open(input);
  const revision = card.state.revision;
  assert.equal(card.act('read-handwriting', { revision, mode: 'formula' }).success, true);
  assert.equal(signal.aborted, true);
  old.resolve(result('stale'));
  await tick();
  assert.equal(card.state.correctionText, draft);
  assert.equal(card.state.translation, '');
  assert.equal(cards.length, 1);
});

test('a smaller crop reuses handwriting mode without changing the first draft or sharing its pixels', async t => {
  const { open, photos, cards } = setup(t);
  const original = open();
  await tick();
  const { ticket } = original.act('prepare-crop', { revision: original.state.revision });
  assert(ticket);
  const region = { x: 8, y: 3, width: 42, height: 18 };
  assert.equal(original.act('apply-crop', { ticket, region }).success, true);
  assert.equal(original.act('apply-crop', { ticket, region }).success, false);
  await tick();
  assert.equal(cards.length, 2);
  assert.equal(photos[1].mode, 'formula');
  assert.equal(photos[1].image, selection(42, 18).toDataURL());
  assert.equal(original.state.correctionText, draft);
});

test('a second model only runs on request, on the same local pixels, and never edits the first draft', async t => {
  const { open, photos, translations } = setup(t, { formulaInkAvailable: () => true,
    readHandwriting: async options => {
      photos.push(options);
      return { source: options.useFormulaModel ? draft : correction };
    },
  });
  const card = open();
  await tick();
  const { revision } = card.state;
  assert.equal(photos.length, 1);
  assert.equal(photos[0].useFormulaModel, true);
  assert.equal(card.state.handwritingComparison, 'ready');
  assert.equal(await card.act('compare-handwriting', { revision: revision - 1 }), false);
  assert.equal(await card.act('compare-handwriting', { revision, image: 'other', mode: 'note' }), true);
  assert.equal(photos.length, 2);
  assert.equal(photos[1].image, input.image);
  assert.equal(photos[1].mode, 'formula');
  assert.equal(photos[1].useFormulaModel, false);
  assert.equal(card.state.handwritingAlternate, correction);
  assert.equal(card.state.correctionText, draft);
  assert.equal(card.state.sourceText, draft);
  assert.equal(await card.act('compare-handwriting', { revision }), false);
  assert.equal(translations.length, 0);
  const note = open({ ...input, handwriting: 'note' });
  await tick();
  assert.equal(photos[2].useFormulaModel, false);
  assert.equal(await note.act('compare-handwriting', { revision: note.state.revision }), false);
  assert.equal(photos.length, 3);
});

test('a stopped or superseded comparison cannot overwrite a correction or finish on a different backend', async t => {
  const { open, settings, translations, manager, photos } = setup(t, { formulaInkAvailable: () => true,
    readHandwriting: options => {
      const gate = Promise.withResolvers();
      photos.push({ ...options, gate });
      return options.useFormulaModel ? { source: draft } : gate.promise;
    },
  });
  for (const action of ['cancel', 'confirm', 'close', 'switch']) {
    const card = open();
    await tick();
    const { revision } = card.state;
    const job = card.act('compare-handwriting', { revision });
    await tick();
    const pending = photos.at(-1);
    assert.equal(card.state.handwritingComparison, 'pending');
    assert.equal(await card.act('compare-handwriting', { revision }), false);
    if (action === 'close') card.act('close');
    if (action === 'cancel') assert(await card.act('compare-handwriting', { revision, cancel: true }));
    if (action === 'confirm') assert(card.act('translate', { revision, text: correction }));
    if (action === 'switch') {
      manager.invalidateProcessing();
      settings.activeBackend = 'openai';
    }
    assert.equal(pending.signal.aborted, true);
    pending.gate.resolve({ source: '$$t=1$$' });
    await job;
    await tick();
    if (action === 'close') continue;
    assert.equal(card.state.handwritingAlternate, null);
    assert.notEqual(card.state.handwritingComparison, 'pending');
    assert.equal(card.state.sourceText, action === 'confirm' ? correction : draft);
    if (action === 'cancel') assert.equal(card.state.handwritingComparison, 'ready');
    if (action === 'switch') assert.equal(await card.act('compare-handwriting', { revision: card.state.revision }), false);
  }
  assert.equal(translations.length, 1);
  assert.equal(translations[0].transcribedText, correction);
});

test('an unavailable specialist never silently falls back, and the original package can be chosen after a failed check', async t => {
  const { open, photos } = setup(t, { formulaInkAvailable: () => true,
    readHandwriting: async options => {
      photos.push(options);
      if (options.useFormulaModel) throw new Error('local-reader-integrity');
      return { source: draft };
    },
  });
  const card = open();
  await tick();
  assert.equal(card.state.phase, 'error');
  assert.equal(card.state.handwritingComparison, 'fallback');
  assert.equal(photos.length, 1);
  const { revision } = card.state;
  assert.equal(await card.act('compare-handwriting', { revision: revision - 1 }), false);
  assert.equal(await card.act('compare-handwriting', { revision }), true);
  await tick();
  assert.equal(photos.length, 2);
  assert.equal(photos[1].useFormulaModel, false);
  assert.equal(card.state.phase, 'review');
  assert.equal(card.state.correctionText, draft);
  assert.equal(await card.act('compare-handwriting', { revision: card.state.revision }), false);
});

test('an identical draft is reported separately from failures, including partial or non-formula output', async t => {
  const responses = [new Error('stopped'), plain, draft + ' ' + draft, draft];
  const { open } = setup(t, { formulaInkAvailable: () => true, readHandwriting: async options => {
    const source = options.useFormulaModel ? draft : responses.shift();
    if (source instanceof Error) throw source;
    return { source };
  } });
  const card = open();
  await tick();
  const { revision } = card.state;
  for (const expected of ['failed', 'failed', 'failed', 'same']) {
    await card.act('compare-handwriting', { revision });
    assert.equal(card.state.handwritingComparison, expected);
    assert.equal(card.state.handwritingAlternate, null);
    assert.equal(card.state.correctionText, draft);
  }
  assert.equal(await card.act('compare-handwriting', { revision }), false);
});

test('position questions locate the confirmed fraction with no extra inference or invented meaning', async t => {
  const { open, lookups } = setup(t);
  const card = open();
  await tick();
  const text = String.raw`$$\int\frac{u}{k}\,dx$$`;
  assert(card.act('translate', { revision: card.state.revision, text }));
  await tick();
  const ask = question => card.act('lookup', { revision: card.state.revision, segmentId: 0, target: 'paragraph', question });
  await ask('分母是什么？');
  assert.equal(card.state.lookupStatus, 'done');
  assert.equal(card.state.lookup.formulaFact, true);
  assert.equal(card.state.lookup.formulaPart, '分母');
  assert.equal(card.state.lookup.sourceQuote, text);
  assert.match(card.state.lookup.meaning, /\$k\$/u);
  await ask('分子呢？');
  assert.equal(card.state.lookup.formulaPart, '分子');
  await ask('分子分母分别是什么？');
  assert(!card.state.lookup.formulaPart);
  assert.equal(lookups.length, 0);
  await ask('它的分母表示什么？');
  assert.equal(lookups.length, 1);
  assert(!card.state.lookup?.formulaFact);
});

function captureHome(focused) {
  const events = [];
  const home = {
    isVisible: () => true,
    isDestroyed: () => false,
    isFocused: () => focused,
    hide: () => events.push('hidden'),
    showInactive: () => events.push('inactive'),
    show: () => events.push('shown'),
    focus: () => events.push('focused'),
  };
  return { home, events };
}

test('Escape restores only a previously focused Slipstream window', async t => {
  for (const wasFocused of [true, false]) {
    const { home, events } = captureHome(wasFocused);
    const { manager, cards } = screenCapture(t, () => {}, {
      getMainWindow: () => home,
      captureRegion: async () => { throw Object.assign(new Error('Esc'), { isCancellation: true }); },
    });
    assert((await manager.capture({ owner: 42, handwriting: 'note' })).cancelled);
    assert.equal(cards.length, 0);
    assert.deepEqual(events, wasFocused ? ['hidden', 'shown', 'focused'] : ['hidden', 'inactive']);
  }
});

test('a new capture takes focus from the home screen but leaves other apps alone', async t => {
  for (const wasFocused of [true, false]) {
    const { home, events } = captureHome(wasFocused);
    const { manager, cards } = screenCapture(t, () => {}, { getMainWindow: () => home });
    assert((await manager.capture({ owner: 42, handwriting: 'formula' })).pinned);
    const card = cards.at(-1);
    card.show = () => events.push('card');
    card.showInactive = () => events.push('inactive');
    card.focus = () => events.push('focused');
    card.emit('ready-to-show');
    assert.deepEqual(events, ['hidden'], 'wait until the card can accept input');
    card.act('ready');
    assert.deepEqual(events, wasFocused ? ['hidden', 'card', 'focused'] : ['hidden', 'inactive']);
  }
});

test('owner cancellation cannot refocus the home over a reset or a quit', async t => {
  const { home, events } = captureHome(true);
  const { manager } = screenCapture(t, () => {}, {
    getMainWindow: () => home,
    captureRegion: async (_, { signal }) => {
      manager.cancelCapture(99);
      signal.throwIfAborted();
    },
  });
  assert((await manager.capture({ owner: 99 })).cancelled);
  assert.deepEqual(events, ['hidden', 'inactive']);
});

test('image capture gives the crop directly to its card and releases the home during recognition', async t => {
  const held = Promise.withResolvers(), picked = Promise.withResolvers();
  const choices = [];
  const pixels = Buffer.from(input.image.split(',')[1], 'base64');
  const { manager, cards } = screenCapture(t, () => {}, {
    captureRegion: async (_, options) => {
      choices.push(options.inMemory);
      return pixels;
    },
    readHandwriting: async data => { picked.resolve(data); return held.promise; },
  });
  const read = manager.capture({ owner: 32, handwriting: 'formula' });
  try {
    const first = await Promise.race([picked.promise, read]);
    assert.deepEqual(choices, [true]);
    assert.equal(first.image, input.image);
    assert.equal(await Promise.race([read.then(result => result.pinned), tick().then(() => false)]), true);
    const card = cards.at(-1);
    assert.equal(card.act('ready').state.phase, 'recognizing');
    assert.equal(manager.cancelCapture(32), null, 'another home action no longer owns this work');
    assert.equal(first.signal.aborted, false);
    card.act('close');
    assert.equal(first.signal.aborted, true, 'the card still owns cancellation');
  } finally {
    held.resolve({ source: draft });
    await read;
  }
});

test('a legacy OCR capture still gets a private file until the device reader finishes', async t => {
  const received = [];
  const { settings, manager, file } = screenCapture(t, () => {}, {
    performOCR: async path => {
      received.push([path, existsSync(path)]);
      return { text: '' };
    },
  });
  settings.screenshotReadingMode = 'ocr';
  assert((await manager.capture({ owner: 17 })).pinned);
  assert.deepEqual(received, [[file, true]]);
  assert.equal(existsSync(file), false);
});

const noteLine = 'For \\(p = \\sqrt{r}\\), use this rule.';
const noteRect = { x: 115, y: 17, width: 72, height: 53 };

async function noteSetup(t, extra = {}) {
  const full = selection(370, 151);
  const original = { ...full, resize: ({ width, height, quality }) => {
    assert.deepEqual([width, height, quality], [266, 109, 'best']);
    return selection(width, height);
  } };
  const { photos, ...ref } = setup(t, {
    nativeImage: {
      createFromBuffer: () => original,
      createFromDataURL: image => {
        assert.equal(image, original.toDataURL());
        return original;
      },
    },
    formulaInkAvailable: () => true,
    readHandwriting: async data => {
      photos.push(data);
      return { source: data.mode === 'formula' ? correction : photos.length === 1 ? noteLine : noteLine.replace('use', 'see') };
    },
    ...extra,
  });
  const card = ref.open({ destination, image: full.toDataURL(), handwriting: 'note' });
  await tick();
  const revision = card.state.revision;
  const prepare = () => card.act('prepare-crop', { revision, forFormula: true });
  const apply = (ticket, region = noteRect) => card.act('apply-crop', { ticket, region });
  return { ...ref, card, photos, prepare, apply, revision };
}

test('a handwritten note gets a second pass only on request using the same model and the full extent', async t => {
  const { photos, card, translations, revision } = await noteSetup(t, { formulaInkAvailable: () => false });
  assert.equal(photos.length, 1);
  assert.equal(card.state.handwritingComparison, 'ready');
  assert.equal(await card.act('compare-handwriting', { revision }), true);
  assert.equal(photos.length, 2);
  assert.equal(photos[1].mode, 'note');
  assert.equal(photos[1].useFormulaModel, false);
  assert.equal(photos[1].image, selection(266, 109).toDataURL());
  assert.equal(card.state.handwritingAlternate, noteLine.replace('use', 'see'));
  assert.equal(card.state.sourceText, noteLine);
  assert.equal(card.state.correctionText, noteLine);
  assert.equal(translations.length, 0);
});

test('only a one-use local crop may suggest a formula inside a note and the user must confirm', async t => {
  const { card, photos, cards, prepare, apply, translations } = await noteSetup(t);
  assert.equal(card.state.canRecheckFormula, true);
  const { ticket } = prepare();
  assert(ticket);
  assert.equal((await apply(ticket, { ...noteRect, x: 335 })).errorCode, 'reading-invalid-crop');
  assert.equal(photos.length, 1);
  const next = prepare();
  assert.equal((await apply(ticket)).success, false);
  const read = await apply(next.ticket);
  const small = selection(noteRect.width, noteRect.height).toDataURL();
  assert.deepEqual(read, { success: true, source: correction, image: small });
  assert.equal(photos[1].image, small);
  assert.equal(photos[1].mode, 'formula');
  assert.equal(photos[1].useFormulaModel, true);
  assert.equal((await apply(next.ticket)).success, false);
  assert.equal(cards.length, 1);
  assert.equal(card.state.sourceText, noteLine);
  assert.equal(card.state.correctionText, noteLine);
  assert.equal(translations.length, 0);
  assert.equal(photos.length, 2);
});

test('a note stays local when the enhanced model goes away or a request outlives the original', async t => {
  let enabled = false;
  const calls = [];
  const { card, manager, settings, prepare, apply, translations } = await noteSetup(t, {
    formulaInkAvailable: () => enabled,
    readHandwriting: data => {
      if (data.mode === 'note') { enabled = true; return { source: noteLine }; }
      const gate = Promise.withResolvers();
      calls.push({ gate, signal: data.signal });
      return gate.promise;
    },
  });
  const armed = prepare();
  enabled = false;
  assert.equal((await apply(armed.ticket)).success, false);
  assert.equal(prepare().success, false);
  enabled = true;
  assert.equal(calls.length, 0);
  for (const reason of ['cancel', 'switch']) {
    const { ticket } = prepare();
    const job = apply(ticket);
    await tick();
    const pending = calls.at(-1);
    assert.equal((await apply(ticket)).success, false);
    if (reason === 'cancel') card.act('cancel-crop', { ticket });
    else {
      manager.invalidateProcessing();
      settings.activeBackend = 'openai';
    }
    assert.equal(pending.signal.aborted, true);
    pending.gate.resolve({ source: correction });
    assert.equal((await job).success, false);
    assert.equal(card.state.correctionText, noteLine);
  }
  assert.equal(calls.length, 2);
  assert.equal(translations.length, 0);
});

test('a note fits its typeset contents only on first display and respects user resizing', async t => {
  const { card, revision } = await noteSetup(t);
  const resize = { revision, note: true, height: 381 };
  assert.equal(card.act('fit', { ...resize, revision: revision + 1 }), false);
  assert.equal(card.act('fit', { ...resize, note: false }), false);
  assert.equal(card.act('fit', resize), true);
  assert.equal(card.getBounds().height, 381);
  assert.equal(card.act('fit', { ...resize, height: 491 }), false);
  assert.equal(card.getBounds().height, 381);
  const reader = await noteSetup(t);
  reader.card.emit('will-resize');
  assert.equal(reader.card.act('fit', { ...resize, revision: reader.revision }), false);
});
