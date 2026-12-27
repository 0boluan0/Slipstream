'use strict';

// The elapsed time belongs to one reading, even as it moves from image
// recognition to translation. Never infer progress from the time spent.
window.createReadingProgress = function createReadingProgress() {
  function stageLabel(value) {
    switch (value) {
      case 'queued': return '等待本机处理';
      case 'verifying': return '正在校验本机阅读包';
      case 'starting': return '正在启动本机阅读';
      default: return '';
    }
  }
  const get = id => document.getElementById(id);
  const panel = get('loading'), title = get('reading-stage'), clock = get('reading-time');
  const preview = get('waiting-preview'), image = get('waiting-image');
  let started, revision, timer;

  function tick() {
    const seconds = Math.floor((performance.now() - started) / 1000);
    clock.textContent = seconds >= 2 ? seconds + ' 秒' : '';
  }

  function reset() {
    clearInterval(timer);
    timer = started = undefined;
    clock.textContent = '';
    image.removeAttribute('src');
  }

  function waitingForSource(state, segment) {
    return !state.image && state.phase === 'translating' && !segment.preview
      && ['pending', 'translating'].includes(segment.status);
  }

  function render(state, mode, working) {
    const segments = state.segments || [];
    const waitingForText = segments.length > 0 && segments.every(item => waitingForSource(state, item));
    const pending = working && (!segments.length || waitingForText);
    if (!pending || revision !== state.revision) reset();
    revision = state.revision;
    if (!pending && panel.contains(document.activeElement)) {
      document.querySelector('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
    }
    panel.hidden = !pending || mode === 'image';
    if (!pending) return false;

    started ??= performance.now();
    if (panel.hidden || state.collapsed) {
      clearInterval(timer);
      timer = undefined;
    } else if (!timer) {
      tick();
      timer = setInterval(tick, 1000);
    }
    const stage = stageLabel(state.localStage) || (state.phase === 'recognizing'
      ? state.handwriting ? '正在转写手写稿'
        : state.formulaAreas?.boxes.length ? '正在核对公式' : state.imageReading ? '正在读图' : '正在转写公式'
      : state.phase === 'ocr' ? '正在识别文字'
        : state.phase === 'explaining' ? '正在解释'
          : state.phase === 'waiting' ? '准备翻译' : state.captionOnly ? '正在翻译图注' : '正在翻译');
    if (stage !== title.textContent) title.textContent = stage;
    preview.hidden = !state.image;
    if (state.image && image.getAttribute('src') !== state.image) image.src = state.image;
    return waitingForText;
  }

  return { render, stageLabel, waitingForSource };
};
