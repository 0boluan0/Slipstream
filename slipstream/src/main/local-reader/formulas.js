'use strict';

const { mathRanges } = require('../../shared/reading-math.cjs');
const { atRight } = require('./layout-agreement');
const { inkInside } = require('../formula-pixels');

// Keep image positions separate from recognized text. Close-ups show the
// original pixels even when the two readings of a symbol disagree.
function formulaAreas({ size, formulas, clippedBottomY }, original, padded) {
  const { width, height } = size || {};
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || !Array.isArray(formulas) || !formulas.length) return null;
  const boxes = [];
  for (const formula of formulas) {
    const { x, y, w, h } = formula;
    if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w < 1 || h < 1
      || x + w > width || y + h > height) continue;
    if (boxes.some(b => x === b.x && y === b.y && w === b.w && h === b.h)) continue;
    const box = { x, y, w, h };
    const number = formula.display && clippedBottomY == null && numberInImage(box, size, original, padded);
    if (number) box.number = number;
    boxes.push(box);
  }
  if (!boxes.length) return null;
  const ids = boxes.map(b => b.number?.text);
  for (const box of boxes) {
    if (box.number && ids.indexOf(box.number.text) !== ids.lastIndexOf(box.number.text)) delete box.number;
  }
  // Neighbouring inline equations rarely have identical top coordinates.
  const rows = [];
  for (const box of boxes.sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1), first = row?.[0];
    if (first && box.y - first.y <= Math.min(first.h, box.h) / 2) row.push(box);
    else rows.push([box]);
  }
  return { width, height, boxes: rows.flatMap(row => row.sort((a, b) => a.x - b.x)) };
}

function tokens(text) {
  return [...text.matchAll(/\\[a-zA-Z]+|\\\S|\d+|[^\s]/gu)];
}

function sameTokens(left, right) {
  return left.length === right.length && left.every((token, i) => token[0] === right[i][0]);
}

// Compare a single scripted glyph with or without braces. Keep token
// boundaries: x_{1}2 must never become x_{12}. Do not rewrite the body.
function scriptTokens(tex) {
  const all = tokens(tex), result = [];
  for (let i = 0; i < all.length; i++) {
    result.push(all[i]);
    if (/^[_^]$/u.test(all[i][0]) && all[i + 1]?.[0] === '{'
      && /^[A-Za-z0-9]$/u.test(all[i + 2]?.[0] || '') && all[i + 3]?.[0] === '}') {
      result.push(all[i + 2]);
      i += 3;
    }
  }
  return result;
}

// Vision's two views must independently locate the same isolated number.
// The crop is read directly from the original image, never from model output.
function numberInImage(f, { width, height }, original, padded) {
  const region = { x: f.x / width, y: f.y / height, w: f.w / width, h: f.h / height };
  const pattern = /^\([A-Za-z]?\d+(?:[.-]\d+)*[a-z]?\)$/u;
  const labels = view => (view?.blocks || []).filter(b => b.text.length <= 18
    && pattern.test(b.text) && atRight(b.boundingBox, region));
  const a = labels(original), b = labels(padded);
  if (a.length !== 1 || b.length !== 1 || a[0].text !== b[0].text
    || !(a[0].confidence >= .95 && b[0].confidence >= .95)) return null;
  const box = a[0].boundingBox, other = b[0].boundingBox;
  const overlap = (x, w, y, h) => Math.min(x + w, y + h) - Math.max(x, y) >= Math.max(w, h) / 2;
  if (!overlap(box.x, box.w, other.x, other.w) || !overlap(box.y, box.h, other.y, other.h)) return null;
  const x = Math.floor(box.x * width), y = Math.floor((1 - box.y - box.h) * height);
  const right = Math.min(width, Math.ceil((box.x + box.w) * width));
  const bottom = Math.min(height, Math.ceil((1 - box.y) * height));
  return { text: a[0].text, x, y, w: right - x, h: bottom - y };
}

// A display annotation only. Do not insert extra tokens into the text used
// for translation, selection, evidence or a reader's next question.
function missingEquationNumber(source, { size, formulas = [], clippedBottomY }, areas) {
  const displays = formulas.filter(f => f.display);
  if (displays.length !== 1 || !size || clippedBottomY != null) return null;
  const f = displays[0], { width, height } = size;
  const number = areas?.boxes.find(b => b.x === f.x && b.y === f.y && b.w === f.w && b.h === f.h)?.number;
  if (!number || !(f.confidence >= .65) || f.reviewEdge || f.reviewAccent || f.reviewSymbol
    || !(f.x > 0 && f.y > 0 && f.x + f.w < width && f.y + f.h < height)
    || !/[=<>]|\\(?:gets|leq|geq|approx|equiv)\b/u.test(f.latex)) return null;
  const style = /^\s*\\displaystyle\b\s*/u;
  const candidates = mathRanges(source).filter(r => r.display || style.test(r.tex));
  if (candidates.length !== 1) return null;
  const { start, end, tex } = candidates[0];
  const before = source.slice(0, start), after = source.slice(end);
  if (!/(?:^|\n)[ \t]*$/u.test(before) || !/^[.,;:!?]?[ \t]*(?:\r?\n|$)/u.test(after)
    || /^[.,;:!?]?\s*\([A-Za-z]?\d/u.test(after) || /\\(?:tag|label|eqno)\b/u.test(source)
    || source.includes(number.text)) return null;
  const body = tex.replace(style, '').trim();
  if (!sameTokens(scriptTokens(f.latex), scriptTokens(body))) return null;
  return { text: number.text, literal: source.slice(start, end) };
}

// Compare printed operator names without changing the expression we show.
// Bare spaced variables (e x p) are deliberately not operator commands.
function printedEquation(tex) {
  const names = tex.replace(/\\(operatorname|mathrm)\s*\{([A-Za-z \t]+)\}/gu,
    (match, command, chars, index) => {
      const name = chars.replace(/\s/gu, '');
      if (command === 'operatorname' && /^(log|exp|ln|sin|cos|tan|max|min)$/u.test(name)) return '\\' + name + ' ';
      if (name.length > 1 && /^\s*\(/u.test(tex.slice(index + match.length))) return '\\operatorname{' + name + '}';
      return match;
    });
  return scriptTokens(names.trim().replace(/(?<!\\)[,.;]$/u, ''));
}

function samePrintedEquation(a, b) {
  return sameTokens(printedEquation(a), printedEquation(b));
}

// Only add a delimiter around the exact printed characters. Spacing between
// tokens may differ, but a digit, font command, or subscript never may.
function locate(text, wanted, items, existing, count) {
  if (wanted.length < 2 || wanted.length > 500) return null;
  const matches = [];
  for (let i = 0; i <= items.length - wanted.length; i++) {
    if (wanted[0][0] !== items[i][0] || !sameTokens(wanted, items.slice(i, i + wanted.length))) continue;
    const start = items[i].index;
    const last = items[i + wanted.length - 1];
    const end = last.index + last[0].length;
    if (existing.some(range => range.start < end && range.end > start)
      || /[\\\p{L}\d_^$]/u.test(text[start - 1] || '')
      || /[\p{L}\d_^$]/u.test(text[end] || '')
      || /[$\n]/u.test(text.slice(start, end))) continue;
    if (matches.length >= count || start < (matches.at(-1)?.end || 0)) return null;
    matches.push({ start, end });
  }
  return matches.length === count ? matches : null;
}

// A single scripted glyph can be transcribed with or without braces.
// Add delimiters only. Never infer a different letter, digit, font or index.
function simpleScript(wanted) {
  const compact = wanted.map(token => token[0]).join('');
  const raw = /^\\mathrm\{(.+)\}$/u.exec(compact)?.[1] ?? compact;
  const match = /^([A-Za-z][_^])(?:\{([A-Za-z0-9])\}|([A-Za-z0-9]))$/u.exec(raw);
  return match ? tokens(match[1] + (match[2] || match[3])) : null;
}

// An image model can leave a complete function definition on a line of
// its own without math delimiters. Compare typed names to contiguous words,
// never to spaced variables, and only wrap the original line.
function locateFunction(text, latex) {
  if (text.length > 12000 || /[$\x60]|\\[()[\]]/u.test(text)) return null;
  const name = /\\(?:operatorname\*?|mathrm)\s*\{([A-Za-z \t]+)\}\s*(?=(?:\\left\s*)?\()/gu;
  const plain = latex.replace(name, (_, word) => ' ' + word.replace(/\s/gu, '') + ' ');
  if (plain === latex) return null;
  const symbols = s => [...s.replace(/\\(?:left|right)\s*(?=[()]|\\Vert(?![A-Za-z]))/gu, '')
    .replace(/\\Vert(?![A-Za-z])/gu, '\\|').replace(/([_^])\s*\{\s*([A-Za-z0-9])\s*\}/gu, '$1$2 ')
    .replace(/\\vert\b/gu, '|').replace(/\\ast\b/gu, '*')
    .matchAll(/\\[A-Za-z]+|\\\S|[A-Za-z]+|\d+|[^\s]/gu)];
  const expected = symbols(plain);
  let location;
  for (const line of text.matchAll(/^[ \t]*[A-Za-z]{2,}[ \t]*\([A-Za-z0-9, ]+\)[ \t]*=[^=\n]+$/gmu)) {
    if (!sameTokens(symbols(line[0]), expected)) continue;
    if (location) return null;
    location = { start: line.index, end: line.index + line[0].length };
  }
  return location ? [location] : null;
}

// A single printed function needs no generated paraphrase. Require exact
// lettering in both native views and the formula crop, and opaque white
// pixels everywhere else. Always surface a warning on this shortcut.
function agreedFunctionDisplay(original, padded, { size, formulas, clippedBottomY }, readBitmap) {
  if (clippedBottomY != null || !size || formulas?.length !== 1) return null;
  const formula = formulas[0];
  if (!formula.display || !(formula.confidence >= .3) || formula.reviewEdge || formula.reviewAccent
    || formula.reviewSymbol || !formula.latex || formula.latex.length > 1024) return null;
  const text = original?.text;
  if (!text || text.length > 512 || text !== padded?.text || !(Math.min(original.confidence, padded.confidence) >= .5)
    || !/^[ a-zA-Z0-9(),+*=.-]+$/u.test(text) || !locateFunction(text, formula.latex)
    || !inkInside(size, formula, readBitmap)) return null;
  // The native views have established the name as a single word. Keep
  // commands, operands and the reader's own spelling elsewhere untouched.
  const tex = formula.latex.replace(/(\\(?:operatorname\*?|mathrm))\s*\{([A-Za-z \t]+)\}\s*\(/gu,
    (_, command, name) => command + '{' + name.replace(/\s/gu, '') + '}(');
  return { source: '$$' + tex + '$$', uncertain: ['请核对函数名、括号和运算符。'] };
}

function reconcileFormulas(value, { formulas = [], clippedBottomY } = {}) {
  if (typeof value?.source !== 'string' || value.source.length > 45000
    || !Array.isArray(value.uncertain) || value.uncertain.length > 20) throw new Error('reading-image-invalid-output');
  const { source } = value;
  const uncertain = [...value.uncertain];
  const ranges = mathRanges(source);
  const available = ranges.map(range => tokens(range.tex));
  const items = tokens(source);
  const additions = [];
  let mismatch = false;
  const missing = new Map();
  for (const formula of formulas) {
    const wanted = tokens(formula.latex);
    const matched = available.findIndex(item => sameTokens(wanted, item));
    const risky = formula.confidence < .5 || formula.reviewEdge || formula.reviewAccent || formula.reviewSymbol;
    if (risky) mismatch = true;
    if (matched !== -1) {
      available.splice(matched, 1);
      continue;
    }
    const key = JSON.stringify(wanted.map(token => token[0]));
    const delimiter = formula.display ? '$$' : '$';
    const group = missing.get(key) || { wanted, delimiter, count: 0 };
    group.count++;
    if (risky || group.delimiter !== delimiter) group.blocked = true;
    missing.set(key, group);
  }
  // Count exact repeat occurrences after consuming existing delimited expressions.
  // Resolve larger expressions first so a repeated sub-expression cannot mark
  // the middle of a longer, independently recognized equation.
  for (const group of [...missing.values()].sort((a, b) => b.wanted.length - a.wanted.length)) {
    const find = target => locate(source, target, items, [...ranges, ...additions], group.count);
    let positions = !group.blocked && find(group.wanted);
    if (!positions) {
      mismatch = true;
      const withoutStyle = !group.blocked && group.delimiter === '$' && simpleScript(group.wanted);
      if (withoutStyle) positions = find(withoutStyle);
      if (!positions && !group.blocked && !ranges.length && formulas.length === 1 && clippedBottomY == null
        && formulas[0].display && formulas[0].confidence >= .5) positions = locateFunction(source, formulas[0].latex);
    }
    if (positions) for (const place of positions) additions.push({ ...place, delimiter: group.delimiter });
  }
  // Standalone TeX glyphs are otherwise displayed as literal backslashes.
  for (const hit of source.matchAll(/(?<![\\$\w])\\(?:var)?(?:alpha|beta|gamma|delta|epsilon|zeta|eta|theta|iota|kappa|lambda|mu|nu|xi|pi|rho|sigma|tau|upsilon|phi|chi|psi|omega)(?![\w^{}$])/giu)) {
    const start = hit.index;
    if (![...ranges, ...additions].some(r => start >= r.start && start < r.end))
      additions.push({ start, end: start + hit[0].length, delimiter: '$' });
  }
  let text = source;
  for (const { start, end, delimiter } of additions.sort((a, b) => b.start - a.start)) {
    text = text.slice(0, start) + delimiter + text.slice(start, end) + delimiter + text.slice(end);
  }
  if (clippedBottomY != null) uncertain.push('底部可能有被截断的公式。请把下一行也框进来。');
  if (mismatch) uncertain.push('请核对字形、符号和上下标。');
  return { source: text, uncertain: uncertain.slice(0, 20) };
}

module.exports = { reconcileFormulas, formulaAreas, missingEquationNumber, samePrintedEquation, agreedFunctionDisplay };
