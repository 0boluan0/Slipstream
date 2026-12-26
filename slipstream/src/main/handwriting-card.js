'use strict';

const { validateMode, localDestination } = require('./local-reader/handwriting');
const { DEFAULTS } = require('../shared/constants.cjs');
const { isMathOnly } = require('../shared/reading-math.cjs');

const switchNotice = '手写内容只在本机处理。请切回「本机阅读」再继续。';

function createHandwritingCards({ readHandwriting, handwritingAvailable }) {
  const available = settings => Boolean(readHandwriting && localDestination(settings) && handwritingAvailable?.());
  const accepts = (mode, settings) => validateMode(mode) && available(settings);

  async function draft({ mode, image, settings, signal }) {
    if (!accepts(mode, settings)) throw new Error('handwriting-unavailable');
    const { source } = await readHandwriting({ image, mode, settingsSnapshot: settings, signal });
    signal.throwIfAborted();
    if (typeof source !== 'string' || !source.trim() || source.length > DEFAULTS.MAX_TEXT_LENGTH) {
      throw new Error('handwriting-incomplete');
    }
    return source;
  }

  return { accepts, available, draft };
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

module.exports = { createHandwritingCards, review, failure, correctionNotice, localDestination, switchNotice };
