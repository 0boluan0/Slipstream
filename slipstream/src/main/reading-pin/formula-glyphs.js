'use strict';

// KaTeX can put a denominator before the numerator in its HTML and join
// several glyphs into a single text node. Use a second, detached rendering
// to trace order, never a search by letter or text order in the source.
window.traceReadingSymbols = function traceReadingSymbols(host, parsed, identifyParts, note) {
  const attr = identifyParts ? 'data-part-index' : note?.inactive ? 'data-ink-at' : 'data-symbol';
  const visible = host.querySelector('.katex-html');
  if (!visible || !parsed) return false;
  const reference = document.createElement('span');
  try {
    window.katex.render(parsed.tagged, reference, {
      displayMode: note?.display ?? true, output: identifyParts ? 'htmlAndMathml' : 'html', trust: false, strict: 'ignore',
      throwOnError: true, maxExpand: 500, maxSize: 10,
    });
  } catch { return false; }

  function leaves(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const result = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.data && node.data !== '\u200b') result.push(node);
    }
    return result;
  }

  const page = leaves(visible);
  const marked = leaves(reference.querySelector('.katex-html'));
  if (page.map(n => n.data).join('') !== marked.map(n => n.data).join('')) return false;
  const expected = parsed.tokens.map(() => '');
  const map = [];
  for (const node of marked) {
    const color = node.parentElement.closest('[style*="color"]')?.style.color || '';
    const match = /^rgb\(159, 72, (\d+)\)$/u.exec(color);
    const index = match ? Number(match[1]) - 1 : -1;
    if (index >= expected.length) return false;
    if (index >= 0) expected[index] += node.data;
    // KaTeX draws \neq with a zero-width slash over an equals sign. Keep
    // the slash in the visual comparison and use just one focus ring.
    const overlay = node.data === '\ue020' && parsed.tokens[index]?.label === '≠';
    for (let i = 0; i < node.length; i++) map.push(overlay ? -1 : index);
  }
  if (!expected.every((found, i) => found === parsed.tokens[i].label
    || (found === '\ue020=' && parsed.tokens[i].label === '≠'))) return false;

  // Complete all checks before touching the original layout.
  const parts = identifyParts?.(reference.querySelector('math semantics')?.firstElementChild, parsed);
  if (identifyParts && !parts?.length) return false;

  // Change only the visual text nodes. Keep the original KaTeX layout,
  // accessible MathML, clipboard content and unmodified source string.
  let offset = 0;
  for (const node of page) {
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < node.length;) {
      const index = map[offset + i];
      let end = i + 1;
      while (end < node.length && map[offset + end] === index) end++;
      const glyph = node.data.slice(i, end);
      if (index >= 0) {
        const part = document.createElement('span');
        part.setAttribute(attr, String((note?.first ?? 0) + index));
        if (!identifyParts && !note?.inactive) part.title = '修改 ' + parsed.tokens[index].label;
        if (!identifyParts && glyph.length < parsed.tokens[index].label.length) part.dataset.grouped = '';
        part.textContent = glyph;
        fragment.append(part);
      } else fragment.append(glyph);
      i = end;
    }
    offset += node.length;
    node.replaceWith(fragment);
  }
  return parts || true;
};

// Limit the mark-up to runs verified against their own inline or display
// rendering. Do not attach live editing targets until the reader opts in.
window.traceNoteSymbols = function traceNoteSymbols(preview, parsed, inactive = false) {
  if (!parsed || parsed.source !== preview.dataset.mathSource) return false;
  for (const part of parsed.parts) {
    const node = preview.querySelector(':scope > [data-source-start="' + part.start + '"]');
    const options = { first: part.first, display: part.display, inactive };
    if (!node || !window.traceReadingSymbols(node, part, null, options)) {
      for (const span of preview.querySelectorAll('[data-ink-at], [data-symbol]')) span.replaceWith(span.textContent);
      return false;
    }
  }
  return true;
};
