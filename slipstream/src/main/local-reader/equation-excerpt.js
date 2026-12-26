'use strict';

const { mathRanges } = require('../../shared/reading-math.cjs');

// This is a model input only. Never change the original text used for
// selections, comparison, correction, copying or source-quote validation.
function compact(tex) {
  // Keep commands containing literal text, escaped spacing, macros and
  // custom equation labels intact. A double backslash is a row break.
  if (/[#%\x60]/u.test(tex) || /\\tag(?!\{[\d.]+\})/u.test(tex)) return tex;
  for (const [command] of tex.matchAll(/\\(?:[a-zA-Z]+|.)/gu)) {
    if (/^\\(?:\s|\w*text|verb|hbox|mbox|url|href|html|def|newcommand|renewcommand|color|includegraphics)/u.test(command)) return tex;
  }
  return tex.replace(/[ \t]+/gu, (space, index) => {
    // Never fuse digits or turn a command and its operand into a new command.
    const before = tex[index - 1] || '', after = tex[index + space.length] || '';
    return /[\p{L}\d\\]/u.test(before) && /[\p{L}\d]/u.test(after) ? space : '';
  });
}

function equationExcerpt(text) {
  const parts = mathRanges(text);
  if (!parts.some(part => part.display && /\\[a-zA-Z]+[ \t]+\{/u.test(part.tex))) return null;
  const chunks = [];
  let start = 0;
  for (const part of parts) {
    const delimiter = (part.end - part.start - part.tex.length) / 2;
    chunks.push(text.slice(start, part.start + delimiter), compact(part.tex));
    start = part.end - delimiter;
  }
  chunks.push(text.slice(start));
  const excerpt = chunks.join('');
  return excerpt === text ? null : excerpt;
}

module.exports = { equationExcerpt };
