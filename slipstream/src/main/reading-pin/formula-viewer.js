'use strict';

// One viewer per card. Its only picture is the selection already in the
// window. A detected area is not a claim that a particular symbol is correct.
window.createFormulaViewer = function createFormulaViewer(onLayout) {
  const get = id => document.getElementById(id);
  const panel = get('formula-viewer'), canvas = get('formula-pixels');
  const label = get('formula-label-pixels');
  const frame = get('formula-frame'), original = get('source-image');
  const reveal = get('formula-reveal'), fromImage = get('formula-original');
  const zoom = get('formula-zoom');
  const pan = get('formula-pan');
  const scroll = get('scroll-area');
  let drag = null, inspecting = false;
  let revision, areas, index = 0, zoomed = false, choice = null;
  let automatic = false, imageTab = false;
  let drawn = null, origin = null;

  function drawNumber(number) {
    label.hidden = true;
    label.width = label.height = 0;
    if (!number) return;
    const x = Math.max(0, number.x - 4), y = Math.max(0, number.y - 3);
    const w = Math.min(areas.width, number.x + number.w + 4) - x;
    const h = Math.min(areas.height, number.y + number.h + 3) - y;
    if (w < 1 || h < 1 || w > 1024 || h > 512) return;
    label.width = w;
    label.height = h;
    label.getContext('2d').drawImage(original, x, y, w, h, 0, 0, w, h);
    label.setAttribute('aria-label', '原图右侧的编号 ' + number.text);
    label.hidden = false;
  }

  function fit() {
    if (!canvas.width || !frame.clientWidth) return;
    const cap = scroll.hasAttribute('data-check-display') ? Math.max(40, Math.min(98, scroll.clientHeight - 187)) : 98;
    const scale = Math.min(1.6, frame.clientWidth / canvas.width, cap / canvas.height);
    const enlarged = Math.max(1, Math.min(scale * 2, 136 / canvas.height));
    canvas.style.width = Math.max(1, Math.floor(canvas.width * (zoomed ? enlarged : scale))) + 'px';
    pan.max = Math.max(0, frame.scrollWidth - frame.clientWidth);
    pan.value = frame.scrollLeft;
    get('formula-slider').hidden = Number(pan.max) < 1;
    const canPan = Number(pan.max) > 0 || frame.scrollHeight > frame.clientHeight;
    frame.toggleAttribute('data-overflow', canPan);
    frame.title = !zoomed ? '点一下，放大这一处' : canPan ? '拖动原图查看，点一下缩回' : '点一下缩回';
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
    drawNumber(box.number);
    const count = areas.boxes.length;
    get('formula-nav').hidden = count < 2;
    get('formula-number').textContent = `${index + 1} / ${count}`;
    canvas.setAttribute('aria-label', `原图中的第 ${index + 1} 处公式，共 ${count} 处`);
    frame.scrollTo(0, 0);
    drawn = index;
  }

  function update() {
    const available = areas?.boxes.length && original.naturalWidth === areas.width && original.naturalHeight === areas.height;
    const visible = Boolean(available && (choice ?? (automatic && !imageTab)));
    panel.hidden = !visible;
    reveal.hidden = !available || imageTab || visible;
    fromImage.hidden = !available || !imageTab || visible;
    for (const button of [reveal, fromImage]) button.setAttribute('aria-expanded', String(visible));
    if (!visible) {
      inspecting = false;
      stopDrag();
      if (drawn !== null) {
        canvas.width = canvas.height = 0;
        drawNumber(null);
      }
      drawn = null;
      return;
    }
    if (drawn !== index) draw();
    panel.toggleAttribute('data-zoom', zoomed);
    zoom.setAttribute('aria-pressed', String(zoomed));
    zoom.textContent = zoomed ? '适应宽度' : '放大';
    fit();
  }

  function render(state, mode, compareFormula) {
    const next = state.imageReading && state.image && !state.captionOnly && !state.referenceOnly
      && !['review', 'error'].includes(state.phase) ? state.formulaAreas : null;
    if (!next && !areas) return;
    if (!next || !areas || revision !== state.revision) {
      revision = state.revision;
      origin = null;
      drawNumber(null);
      choice = null;
      zoomed = false;
      index = 0;
      next?.boxes.forEach((box, i) => {
        if (box.w * box.h > next.boxes[index].w * next.boxes[index].h) index = i;
      });
      drawn = null;
      canvas.width = canvas.height = 0;
    }
    if (areas && next && imageTab !== (mode === 'image')) {
      // Opening the screenshot asks for the whole picture. Keep the selected
      // equation number for a deliberate return, without obscuring either tab.
      choice = false;
      zoomed = false;
      origin = null;
    }
    areas = next;
    imageTab = mode === 'image';
    automatic = state.phase === 'recognizing' || (state.phase === 'translating' && !state.segments?.length)
      || (compareFormula && !state.lookup && !state.lookupNotice);
    update();
  }

  function change(open) {
    choice = open;
    inspecting = open;
    update();
    onLayout();
    if (open) panel.scrollIntoView({ block: 'nearest' });
  }

  function close() {
    zoomed = false;
    change(false);
    const back = origin;
    origin = null;
    if (back?.isConnected && back.getClientRects().length) {
      back.focus({ preventScroll: true });
      back.scrollIntoView({ block: 'nearest' });
      return;
    }
    const from = imageTab ? fromImage : reveal;
    if (!from.hidden) {
      from.focus({ preventScroll: true });
      from.scrollIntoView({ block: 'nearest' });
    }
  }

  function linkNumbers() {
    if (!areas?.boxes.some(b => b.number) || imageTab) return false;
    let linked = false;
    for (const paragraph of document.querySelectorAll('.segment[data-status="done"] :is(.source-paragraph, .translation-paragraph)')) {
      const tags = [...paragraph.querySelectorAll('.math-tag')];
      for (const tag of tags) {
        const text = tag.textContent, target = areas.boxes.findIndex(b => b.number?.text === text);
        if (target < 0 || tags.some(other => other !== tag && other.textContent === text)) continue;
        if (!paragraph.hidden) linked = true;
        tag.tabIndex = 0;
        tag.setAttribute('role', 'button');
        tag.setAttribute('aria-controls', 'formula-viewer');
        tag.title = '对照原图中的式 ' + text;
        tag.setAttribute('aria-label', tag.title);
        tag.onclick = () => {
          if (areas?.boxes[target]?.number?.text !== text || !window.getSelection().isCollapsed) return;
          origin = tag;
          index = target;
          zoomed = false;
          change(true);
          frame.focus({ preventScroll: true });
        };
        tag.onkeydown = event => {
          if (event.isComposing || !['Enter', ' '].includes(event.key)) return;
          event.preventDefault();
          tag.click();
        };
      }
    }
    return linked;
  }

  function move(step) {
    stopDrag();
    index = (index + step + areas.boxes.length) % areas.boxes.length;
    change(true);
  }

  function toggleZoom(point) {
    const box = canvas.getBoundingClientRect();
    const x = point && box.width ? (point.clientX - box.left) / box.width : 0;
    const y = point && box.height ? (point.clientY - box.top) / box.height : 0;
    zoomed = !zoomed;
    change(true);
    // Clicking a subscript near the end should not jump to the first term.
    frame.scrollTo(zoomed ? x * canvas.offsetWidth - frame.clientWidth / 2 : 0,
      zoomed ? y * canvas.offsetHeight - frame.clientHeight / 2 : 0);
  }

  function stopDrag() {
    drag = null;
    frame.removeAttribute('data-panning');
  }

  function panTo(event) {
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    if (!zoomed) return;
    frame.setAttribute('data-panning', '');
    frame.scrollTo(drag.left - dx, drag.top - dy);
  }
  frame.onpointerdown = event => {
    if (event.button !== 0 || drag) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
      left: frame.scrollLeft, top: frame.scrollTop, moved: false };
    frame.setPointerCapture(event.pointerId);
    frame.focus({ preventScroll: true });
  };
  frame.onpointermove = event => { if (drag?.id === event.pointerId) panTo(event); };
  frame.onpointerup = event => {
    if (event.pointerId !== drag?.id || event.button !== 0) return;
    panTo(event);
    const moved = drag.moved;
    stopDrag();
    if (!moved) toggleZoom(event);
  };
  frame.onpointercancel = frame.onlostpointercapture = event => {
    if (event.pointerId === drag?.id) stopDrag();
  };
  frame.onkeydown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
    switch (event.key) {
      case 'Enter':
      case ' ': if (!event.repeat) toggleZoom(); break;
      case 'Home': frame.scrollLeft = 0; break;
      case 'End': frame.scrollLeft = frame.scrollWidth; break;
      default: return;
    }
    event.preventDefault();
  };

  reveal.onclick = fromImage.onclick = () => {
    change(true);
    frame.focus({ preventScroll: true });
  };
  panel.addEventListener('focusin', () => { choice = inspecting = true; });
  pan.oninput = () => { frame.scrollLeft = Number(pan.value); };
  frame.addEventListener('scroll', () => { pan.value = frame.scrollLeft; });
  get('formula-prev').onclick = () => move(-1);
  get('formula-next').onclick = () => move(1);
  get('formula-hide').onclick = close;
  zoom.onclick = () => toggleZoom();
  original.addEventListener('load', () => { if (areas) { update(); onLayout(); } });
  scroll.addEventListener('scroll', () => {
    if (!inspecting) return;
    const box = frame.getBoundingClientRect(), viewport = scroll.getBoundingClientRect();
    if (box.bottom <= viewport.top || box.top >= viewport.bottom) inspecting = false;
  });
  function keepVisible() {
    if (inspecting && !panel.hidden) panel.scrollIntoView({ block: 'nearest' });
  }
  new ResizeObserver(() => { fit(); keepVisible(); }).observe(frame);
  window.addEventListener('resize', () => { fit(); keepVisible(); });
  return {
    render,
    linkNumbers,
    height: () => panel.offsetHeight,
    escape() {
      if (panel.hidden || (!choice && !panel.contains(document.activeElement))) return false;
      close();
      return true;
    },
  };
};
