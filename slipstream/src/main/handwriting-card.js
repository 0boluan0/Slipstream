'use strict';

const { validateMode, localDestination } = require('./local-reader/handwriting');
const { DEFAULTS } = require('../shared/constants.cjs');
const { isMathOnly } = require('../shared/reading-math.cjs');
const { distinct, singleDisplay } = require('../shared/ink-symbols.cjs');

const switchNotice = '手写内容只在本机处理。请切回「本机阅读」再继续。';

function createHandwritingCards({ readHandwriting, handwritingAvailable, nativeImage }) {
  const available = settings => Boolean(readHandwriting && localDestination(settings) && handwritingAvailable?.());
  const accepts = (mode, settings) => validateMode(mode) && available(settings);

  async function draft({ mode, image, settings, signal, onLocalStage, useFormulaModel = false }) {
    if (!accepts(mode, settings)) throw new Error('handwriting-unavailable');
    const { source } = await readHandwriting({ image, mode, settingsSnapshot: settings, signal, onLocalStage, useFormulaModel });
    signal.throwIfAborted();
    if (typeof source !== 'string' || !source.trim() || source.length > DEFAULTS.MAX_TEXT_LENGTH) {
      throw new Error('handwriting-incomplete');
    }
    return source;
  }

  // The initial draft is already interactive. Never queue this optional
  // comparison behind another card, wake a model or replace the first draft.
  async function alternative(source, { mode, image, settings, signal }) {
    if (mode !== 'formula' || !nativeImage?.createFromDataURL || !accepts(mode, settings)
      || signal.aborted || !comparable(source)) return null;
    try {
      const original = nativeImage.createFromDataURL(image);
      const { width, height } = original.getSize();
      if (width < 128 || height < 72 || width * height > 1500000 || Math.max(width, height) > 2048) return null;
      const smaller = original.resize({ width: Math.round(width * .65), quality: 'best' });
      const result = await readHandwriting({ settingsSnapshot: settings, mode, image: smaller.toDataURL(),
        onlyIfIdle: true, signal: AbortSignal.any([signal, AbortSignal.timeout(2200)]) });
      if (signal.aborted || !distinct(source, result?.source)) return null;
      return result.source;
    } catch { return null; } // A failed comparison must not invalidate usable work.
  }

  return { accepts, available, draft, alternative };
}

function comparable(source) {
  return Boolean(singleDisplay(source));
}

function comparison(source, other) {
  if (!comparable(other)) return { handwritingComparison: 'failed' };
  if (!distinct(source, other)) return { handwritingComparison: 'same' };
  return { handwritingComparison: '', handwritingAlternate: other };
}

function review(source, edgeNotice, issue) {
  return {
    phase: 'review', handwritingDraft: true, sourceText: source, correctionText: source,
    explainSupported: false, imageTextReady: false,
    destination: '手写稿留在这台 Mac 上。确认前不翻译或提问。',
    notice: [edgeNotice, issue].filter(Boolean).join(' '),
  };
}

function correctionNotice(mode, source) {
  if (mode === 'formula' && !isMathOnly(source)) {
    return '请把算式放在 \\[ 和 \\] 之间。若还要读旁边的文字，请选「手写图文」。';
  }
  return '';
}

function failure(error) {
  if (['handwriting-unavailable', 'local-reader-integrity'].includes(error?.message)) {
    return '手写包未就绪，请在设置中检查本机阅读和手写识别。原图已保留。';
  }
  if (error?.message === 'reading-destination-changed') return switchNotice;
  return '这次没能转写完整。原图已保留，请重试，或只选一条公式、几行笔记。';
}

module.exports = { createHandwritingCards, review, failure, correctionNotice, localDestination, switchNotice,
  comparable, comparison };
