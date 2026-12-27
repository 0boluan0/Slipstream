'use strict';

// Share the same pan controls between the reading card and a quoted excerpt.
// A tagged equation scrolls beside its number, never underneath it.
window.createReadingMathControls = (paragraphs, name, excerpt = null, includeInline = false) => {
  const bar = document.createElement('div');
  bar.className = 'muted math-scroll-hint';
  bar.hidden = true;
  const label = document.createElement(excerpt ? 'button' : 'span');
  label.textContent = excerpt ? '定位公式' : '长公式';
  const left = document.createElement('button');
  left.textContent = '← 左移';
  left.setAttribute('aria-label', `向左查看${name}公式`);
  const right = document.createElement('button');
  right.textContent = '右移 →';
  right.setAttribute('aria-label', `向右查看${name}公式`);
  bar.append(label, left, right);

  function equations() {
    return paragraphs.flatMap(p => [...p.querySelectorAll(includeInline ? '.math-block, .math-inline' : '.math-block')])
      .map(block => block.querySelector('.math-scroll') || block);
  }

  function wide() {
    return equations().filter(line => line.clientWidth > 0 && line.scrollWidth > line.clientWidth + 2);
  }

  // A nested question recreates the excerpt. Resolve the new elements in
  // source order, including equations that fit after a resize.
  function bookmark() {
    const offsets = equations().map(line => line.scrollLeft);
    return () => {
      equations().forEach((line, i) => { line.scrollLeft = offsets[i] ?? 0; });
      refresh();
    };
  }

  function refresh() {
    const lines = wide();
    bar.hidden = !lines.length;
    left.disabled = !lines.some(line => line.scrollLeft > 2);
    right.disabled = !lines.some(line => line.scrollLeft + line.clientWidth < line.scrollWidth - 2);
  }

  function move(direction) {
    const lines = wide();
    if (excerpt && lines.length) {
      // Scroll only the excerpt. Never pull the reader away from the answer.
      const center = el => el.getBoundingClientRect().top + el.clientHeight / 2;
      const target = center(excerpt);
      const nearest = lines.reduce((a, b) => Math.abs(center(a) - target) <= Math.abs(center(b) - target) ? a : b);
      excerpt.scrollTop += center(nearest) - target;
    }
    for (const line of lines) line.scrollLeft += direction * Math.max(120, Math.round(line.clientWidth * .7));
    refresh();
  }

  if (excerpt) label.onclick = () => move(0);
  left.onclick = () => move(-1);
  right.onclick = () => move(1);
  for (const p of paragraphs) p.addEventListener('scroll', refresh, true);
  return { bar, refresh, bookmark };
};
