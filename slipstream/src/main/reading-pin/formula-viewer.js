'use strict';

// One viewer per card. Its only picture is the selection already in the
// window. A detected area is not a claim that a particular symbol is correct.
window.createFormulaViewer = function createFormulaViewer(onLayout) {
  const get = id => document.getElementById(id);
  const panel = get('formula-viewer'), canvas = get('formula-pixels');
  const frame = get('formula-frame'), original = get('source-image');
  const reveal = get('formula-reveal'), fromImage = get('formula-original');
  const zoom = get('formula-zoom');
  const pan = get('formula-pan');
  let revision, areas, index = 0, zoomed = false, choice = null;
  let waiting = false, imageTab = false, hasNotice = false;
  let drawn = null;

  function fit() {
    if (!canvas.width || !frame.clientWidth) return;
    const scale = Math.min(1.6, frame.clientWidth / canvas.width, 98 / canvas.height);
    const enlarged = Math.max(1, Math.min(scale * 2, 136 / canvas.height));
    canvas.style.width = Math.max(1, Math.floor(canvas.width * (zoomed ? enlarged : scale))) + 'px';
    pan.max = Math.max(0, frame.scrollWidth - frame.clientWidth);
    pan.value = frame.scrollLeft;
    get('formula-slider').hidden = Number(pan.max) < 1;
  }

  function draw() {
    const box = areas.boxes[index];
    const { width, height } = areas;
    // Include a little context on each available side without expanding
    // beyond the selected pixels, even near an edge.
    const x = Math.max(0, Math.floor(box.x) - 8), y = Math.max(0, Math.floor(box.y) - 7);
    const w = Math.min(width, Math.ceil(box.x + box.w) + 8) - x;
    const h = Math.min(height, Math.ceil(box.y + box.h) + 7) - y;
    const scale = Math.min(1, 4096 / w, 1024 / h);
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d').drawImage(original, x, y, w, h, 0, 0, canvas.width, canvas.height);
    const count = areas.boxes.length;
    get('formula-nav').hidden = count < 2;
    get('formula-number').textContent = `${index + 1} / ${count}`;
    canvas.setAttribute('aria-label', `原图中的第 ${index + 1} 处公式，共 ${count} 处`);
    frame.scrollTo(0, 0);
    drawn = index;
  }

  function update() {
    const available = areas?.boxes.length && original.naturalWidth === areas.width && original.naturalHeight === areas.height;
    const visible = Boolean(available && (choice ?? (waiting && !imageTab)));
    panel.hidden = !visible;
    reveal.hidden = !available || !hasNotice || imageTab || visible;
    fromImage.hidden = !available || !imageTab || visible;
    for (const button of [reveal, fromImage]) button.setAttribute('aria-expanded', String(visible));
    if (!visible) {
      if (drawn !== null) canvas.width = canvas.height = 0;
      drawn = null;
      return;
    }
    if (drawn !== index) draw();
    zoom.setAttribute('aria-pressed', String(zoomed));
    zoom.textContent = zoomed ? '适应宽度' : '放大';
    fit();
  }

  function render(state, mode, notice) {
    const next = state.imageReading && state.image && !state.captionOnly && !state.referenceOnly
      && !['review', 'error'].includes(state.phase) ? state.formulaAreas : null;
    if (!next && !areas) return;
    if (!next || !areas || revision !== state.revision) {
      revision = state.revision;
      choice = null;
      zoomed = false;
      index = 0;
      next?.boxes.forEach((box, i) => {
        if (box.w * box.h > next.boxes[index].w * next.boxes[index].h) index = i;
      });
      drawn = null;
      canvas.width = canvas.height = 0;
    }
    areas = next;
    imageTab = mode === 'image';
    hasNotice = notice;
    waiting = state.phase === 'recognizing' || (state.phase === 'translating' && !state.segments?.length);
    update();
  }

  function change(open) {
    choice = open;
    update();
    onLayout();
    if (open) panel.scrollIntoView({ block: 'nearest' });
  }

  function close() {
    zoomed = false;
    change(false);
    const from = imageTab ? fromImage : reveal;
    if (!from.hidden) from.focus({ preventScroll: true });
  }

  function move(step) {
    index = (index + step + areas.boxes.length) % areas.boxes.length;
    change(true);
  }

  reveal.onclick = fromImage.onclick = () => {
    change(true);
    frame.focus({ preventScroll: true });
  };
  panel.addEventListener('focusin', () => { choice = true; });
  pan.oninput = () => { frame.scrollLeft = Number(pan.value); };
  frame.addEventListener('scroll', () => { pan.value = frame.scrollLeft; });
  get('formula-prev').onclick = () => move(-1);
  get('formula-next').onclick = () => move(1);
  get('formula-hide').onclick = close;
  zoom.onclick = () => { zoomed = !zoomed; change(true); };
  original.addEventListener('load', () => { if (areas) { update(); onLayout(); } });
  new ResizeObserver(() => {
    fit();
    if (choice && !panel.hidden && panel.contains(document.activeElement)) panel.scrollIntoView({ block: 'nearest' });
  }).observe(frame);
  return {
    render,
    height: () => panel.offsetHeight,
    escape() {
      if (panel.hidden || (!choice && !panel.contains(document.activeElement))) return false;
      close();
      return true;
    },
  };
};
