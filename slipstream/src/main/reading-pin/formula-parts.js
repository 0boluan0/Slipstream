'use strict';

// A role belongs to a particular rendered expression. Only offer the parts
// that can be traced from a MathML operand back to *all* its printed symbols.
function readFormulaParts(tree, parsed) {
  const clean = node => node.textContent.replace(/[\s\u2061\u200b]/gu, '');
  const roles = [];
  const note = (type, node, base, inside = false) => {
    // Only the label for the radicand can omit the radical itself. For
    // other roles a nested radical is an unsupported operand, never just x.
    const parts = inside ? [...node.children] : [node];
    const glyphs = [];
    for (const part of parts) {
      for (const child of [part, ...part.querySelectorAll('*')]) {
        if (!['mi', 'mn', 'mo', 'mrow', 'mtext', 'mspace', 'mstyle', 'msub', 'msup', 'msubsup'].includes(child.localName)) return;
        const color = child.getAttribute('mathcolor');
        if (!color) continue;
        const id = /^#9f48([a-f\d]{2})$/iu.exec(color);
        const index = id && parseInt(id[1], 16) - 1;
        if (!id || parsed.tokens[index]?.label !== clean(child)) return;
        glyphs.push(index);
      }
    }
    const value = clean(node);
    if (!value || value.length > 10 || !glyphs.length || new Set(glyphs).size !== glyphs.length
      || glyphs.map(i => parsed.tokens[i].label).join('') !== value) return;
    roles.push({ type, parts, glyphs, base });
  };

  function visit(item) {
    const name = item.localName;
    const [first, second, third] = item.children;
    if (name === 'mfrac') {
      // A binomial coefficient also uses mfrac, with an invisible rule.
      if (item.hasAttribute('linethickness')) return;
      note('分子', first);
      note('分母', second);
      return;
    }
    if (name === 'msqrt') { note('根号内', item, null, true); return; }
    if (['msub', 'msup', 'msubsup', 'munder', 'mover', 'munderover'].includes(name)) {
      const base = clean(first);
      // A lone index on an integral may be a path or a domain. Only use
      // limit names for a pair, never infer a numerical bound from position.
      const bound = Boolean(third) && /^[∑∏∫∬∭∮]$/u.test(base);
      if (!bound && !name.startsWith('ms')) return;
      if (name === 'msup' || name === 'mover') note(bound ? '上限' : '上标', second, base);
      else {
        note(bound ? '下限' : base === 'log' && first.querySelector('mi')?.textContent === 'log' ? '对数的底' : '下标', second, base);
        if (third) note(bound ? '上限' : '上标', third, base);
      }
      return;
    }
    if (name === 'mrow' || name === 'mstyle') for (const child of item.children) visit(child);
  }
  if (tree) visit(tree);
  if (roles.length > 3) return [];
  for (const role of roles) {
    const peers = roles.filter(item => item.type === role.type);
    if (peers.length === 1) role.label = role.type;
    else if (['上标', '下标'].includes(role.type) && /^[\p{L}\d]$/u.test(role.base)
      && peers.filter(item => item.base === role.base).length === 1) role.label = role.base + ' 的' + role.type;
    else return [];
  }
  return roles;
}

// Use the ordinary renderer for an unambiguous, horizontal fraction.
// Its MathML contains complete operands. KaTeX lays them out bottom up.
function fractionOperands(host, source) {
  // A short printed function name or spaces around a script can prevent
  // token editing. Keep the same command whitelist for the read-only view.
  const plain = source.replace(/\\text\s*\{[A-Za-z ]{1,30}\}/gu, 'X').replace(/([_^])\s+(?=\{)/gu, '$1');
  if (plain === source || !window.inkSymbols.identify(plain)) return [];
  const blocks = host.querySelectorAll('.math-block');
  if (blocks.length !== 1 || host.querySelector('.math-tag, .math-fallback, .math-inline')) return [];
  const root = blocks[0], html = root.querySelectorAll('.katex-html .mfrac');
  const fractions = root.querySelectorAll('.katex-mathml mfrac');
  if (html.length !== 1 || fractions.length !== 1) return [];
  const formula = fractions[0];
  if (formula.hasAttribute('linethickness') || formula.children.length !== 2) return [];
  let parent = formula.parentElement;
  while (parent && (parent.localName === 'mstyle' || parent.localName === 'mrow')) parent = parent.parentElement;
  if (parent?.localName !== 'semantics') return [];
  const rows = html[0].querySelector(':scope > .vlist-t > .vlist-r > .vlist');
  if (rows?.children.length !== 3) return [];
  const [bottom, rule, top] = rows.children;
  if (!rule.querySelector(':scope > .frac-line')) return [];
  const clean = node => node.textContent.replace(/[\s\u2061\u200b]/gu, '');
  const result = [];
  for (const [i, line] of [top, bottom].entries()) {
    const value = formula.children[i], text = clean(value);
    const content = line.lastElementChild;
    if (!text || text.length > 12 || !content || text !== clean(line) || text !== clean(content)) continue;
    const allowed = ['mi', 'mn', 'mo', 'mrow', 'mtext', 'mspace', 'mstyle', 'msub', 'msup', 'msubsup', 'msqrt',
      'munder', 'mover', 'munderover'];
    if ([value, ...value.querySelectorAll('*')].some(n => !allowed.includes(n.localName) || n.hasAttribute('mathcolor'))) continue;
    result.push({ label: i ? '分母' : '分子', parts: [value], targets: [content] });
  }
  return result;
}

// A short display can answer "what's under the radical?" locally. Keep
// these visual labels outside both paragraphs and the selection offset map.
function createFormulaParts(host, source) {
  if (!host.querySelector('.math-block .katex') || host.querySelector('.math-tag, .math-fallback')) return null;
  const parsed = window.inkSymbols.identify(source);
  const parts = parsed ? window.traceReadingSymbols(host, parsed, readFormulaParts) : fractionOperands(host, source);
  if (!parts?.length) return null;
  const group = document.createElement('div');
  group.className = 'formula-parts structure-tools';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', '按排版查看公式结构，点选可在式中标出');
  const buttons = [], symbols = [...host.querySelectorAll('[data-part-index]')];
  for (const part of parts) {
    part.targets ??= symbols.filter(symbol => part.glyphs.includes(Number(symbol.dataset.partIndex)));
  }

  let automatic = false, lastAnswer;
  function select(index, fromAnswer = false) {
    automatic = fromAnswer;
    const marks = parts[index]?.targets || [];
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    for (const part of parts) {
      for (const mark of part.targets) mark.toggleAttribute('data-part-lit', part === parts[index]);
    }
    if (!marks.length) return;
    const block = host.querySelector('.math-block');
    if (block.scrollWidth > block.clientWidth + 1) {
      const bounds = marks.map(mark => mark.getBoundingClientRect());
      const left = Math.min(...bounds.map(rect => rect.left)), right = Math.max(...bounds.map(rect => rect.right));
      const box = block.getBoundingClientRect();
      if (left < box.left + 4 || right > box.right - 4) {
        block.scrollLeft += right - left > box.width - 8 ? left - box.left - 4 : (right + left - box.right - box.left) / 2;
      }
    }
    if (!fromAnswer) host.scrollIntoView({ block: 'nearest' });
    else requestAnimationFrame(() => {
      // The answer can resize the formula pane after the mark was set.
      // Reveal only the target, without scrolling the follow-up field.
      const pane = host.closest('#scroll-area');
      if (!automatic || !pane || !marks[0].hasAttribute('data-part-lit') || !host.offsetWidth) return;
      const room = pane.getBoundingClientRect();
      const rects = marks.map(mark => mark.getBoundingClientRect());
      const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom));
      if (top < room.top + 5 || bottom > room.bottom - 5) {
        pane.scrollTop += (top + bottom - room.top - room.bottom) / 2;
      }
    });
  }

  for (const [i, part] of parts.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    const label = document.createElement('span');
    label.textContent = part.label;
    const expression = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math');
    for (const element of part.parts) expression.append(element.cloneNode(true));
    for (const node of expression.querySelectorAll('[mathcolor]')) node.removeAttribute('mathcolor');
    button.append(label, expression);
    button.setAttribute('aria-pressed', 'false');
    button.title = '在式中标出' + part.label;
    button.onclick = () => select(button.getAttribute('aria-pressed') === 'true' ? -1 : i);
    button.onkeydown = event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'Escape' && group.querySelector('[aria-pressed="true"]')) {
        event.preventDefault();
        select(-1);
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        const next = (i + (event.key === 'ArrowRight' ? 1 : -1) + parts.length) % parts.length;
        buttons[next].focus({ preventScroll: true });
        select(next);
      }
    };
    group.append(button);
    buttons.push(button);
  }
  // A local position answer may point to one already-verified part.
  // Don't move keyboard focus, repeat the selection on a repaint, or
  // erase a mark the reader picked after the answer arrived.
  function reveal(answer) {
    if (answer?.sequence === lastAnswer) return;
    lastAnswer = answer?.sequence;
    const index = parts.findIndex(item => item.label === answer?.label);
    if (index >= 0 && parts[index].targets.length) select(index, true);
    else if (automatic) select(-1);
  }
  return { group, reveal };
}

window.updateFormulaParts = function updateFormulaParts(node, enabled, answer) {
  const host = node.translation;
  const block = enabled && host.querySelector('.math-block');
  if (node.partsFor === block) return node.revealPart?.(answer);
  if (node.parts) {
    node.matrix?.dispose();
    node.matrix = null;
    node.parts.remove();
    node.parts = null;
    node.revealPart = null;
    node.partsFor?.querySelector('.katex-display')?.style.removeProperty('font-size');
    for (const mark of host.querySelectorAll('[data-part-lit]')) mark.removeAttribute('data-part-lit');
    for (const mark of host.querySelectorAll('[data-part-index]')) mark.replaceWith(mark.textContent);
  }
  node.partsFor = block;
  if (!block) return;
  node.matrix = window.createMatrixPosition(host, node.sourceValue);
  const result = !node.matrix && createFormulaParts(host, node.sourceValue);
  node.parts = node.matrix?.bar || result?.group;
  if (node.parts) host.after(node.parts);
  node.revealPart = result?.reveal;
  node.revealPart?.(answer);
};

// Use the spare space for a larger formula only if it still fits.
// Preserve the user's reading size even when horizontal panning is needed.
window.fitReadingFormula = function fitReadingFormula(block, base) {
  const display = block.querySelector('.katex-display');
  if (!display || !block.clientWidth) return;
  const width = display.getBoundingClientRect().width;
  if (!width) return;
  const natural = parseFloat(getComputedStyle(display).fontSize);
  const available = block.clientWidth - 28;
  const cap = base + Math.min(15, Math.max(4, window.innerHeight - 451));
  const size = Math.max(base, Math.min(cap, Math.floor(natural * available / width)));
  display.style.fontSize = size + 'px';
};
