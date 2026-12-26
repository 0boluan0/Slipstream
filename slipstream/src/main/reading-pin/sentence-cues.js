'use strict';

// Literal reading aids for short English sentences. Keep offsets in the
// original UTF-16 string, never in the translation or the model's answer.
const sentenceCues = (() => {
  const sentences = new Intl.Segmenter('en', { granularity: 'sentence' });
  const subject = /^(?:(?:the|a|an|this|these|those|each|every|our|their|your|my|his|her)(?:[ \t]+[a-z][a-z'-]{0,17}){1,3}|he|she|it|they|we|you|i)/iu;
  const embedded = /\s(?:and|or|of|to|for|that|which|who|when|if|he|she|it|they|we|you|i|in|on|from|with|by)\b/iu;
  const auxiliary = /(?:will|must|can|shall|could|would|may|might|should)\s+be|(?:have|has|had)\s+been|am|is|are|was|were/u;
  const participle = /[a-z]{3,}ed|brought|built|bought|chosen|cut|done|drawn|driven|found|given|held|kept|known|left|made|paid|put|read|run|seen|sent|shown|sold|taken|taught|told|written/u;
  const passive = new RegExp('(' + subject.source + ')\\s+(' + auxiliary.source + ')\\s+(' + participle.source + ')\\b', 'iu');
  const agent = /^\s+by\s+(?!(?:design|nature|default|now|then|accident|chance|mistake)\b)[a-z]/iu;
  const complement = /^\s+(?:to|of|from)\s+[a-z]/iu;
  const possessives = { my: '我的', our: '我们的', your: '你的', his: '他的', their: '他们的', its: '它的' };
  const condition = /\b(?:if\s+and\s+only\s+if|only\s+(?:when|after|if))\b/iu;
  const complex = /[,;:]|n['’]t\b|\b(?:no|not|never|nor|without|cannot|if|unless|whether|neither|phrase|expression|words?)\b/iu;

  function passiveSubject(sentence) {
    const match = passive.exec(sentence);
    if (!match || embedded.test(match[1])) return;
    const rest = sentence.slice(match[0].length);
    // Simple "be + ...ed" often describes a state. Limit the hint to a
    // by-phrase, or a recipient/complement with a modal or irregular form.
    if (agent.test(rest) || (complement.test(rest)
      && (/\sbe$/iu.test(match[2]) || !/ed$/iu.test(match[3])))) return match[1];
  }

  // A connective can be highlighted even when we cannot safely separate two
  // statements. Leave questions, instructions, reported speech and fragments
  // as ordinary prose rather than offering a deduction.
  function statement(value) {
    if (/^(?:can|could|would|will|should|do|did|does|is|are|was|were|must|might|may|when|why|who|what|how|where)\b/iu.test(value)
      || /\b(?:that|which|whether|unless|although|except|and|but|until|while|because|says?|said|asks?|asked|told|mentions?|means?|claims?|thinks?|thought|believes?|possible|likely|suggests?|concludes?|concluded)\b/iu.test(value)
      || /[.!…:;,“”"]/u.test(value)) return false;
    if (/^(?:we|you|they|i|he|she|it|this)\s+[a-z]/iu.test(value)) return true;
    if (/\s(?:is|are|was|were|am|has|have|had|can|could|shall|should|will|would|may|might|must)\s+\S/iu.test(value)) return true;
    return /^(?:the|a|an|these|those|our|their|his|her|your|my|each|every|some|any|both)\s+\S+\s+.*[a-z]{2,}(?:s|ed)\b/iu.test(value);
  }

  function conditional(sentence, index, add, singleRule) {
    const match = condition.exec(sentence);
    if (!match) return;
    const before = sentence.slice(0, match.index);
    const after = sentence.slice(match.index + match[0].length);
    if (!/[a-z]\s+[a-z]/iu.test(before) || complex.test(before)
      || !/^\s+[a-z]/iu.test(after) || !/[a-z]\s+[a-z]/iu.test(after)
      || /[,;:]|\b(?:or|unless|but)\b/iu.test(after) || condition.test(after)) return;
    const left = before.trim(), right = after.replace(/\.$/u, '').trim();
    const first = index + before.indexOf(left);
    const last = index + match.index + match[0].length + after.indexOf(right);
    const clauses = singleRule && statement(left) && statement(right) && !complex.test(right)
      ? [[first, first + left.length], [last, last + right.length]] : undefined;
    const [kind, tip] = /^if\b/iu.test(match[0]) ? ['both', '当且仅当。前后可以互相推出。']
      : /after$/iu.test(match[0]) ? ['order', '后面这件事得先发生。']
        : ['necessary', '后面的条件必须满足。反过来未必成立。'];
    add(kind, match[0], tip, match.index, clauses);
  }

  return text => {
    if (typeof text !== 'string' || !text || text.length > 700 || /[${}<>~_\x60\\|=“”"]/u.test(text)) return [];
    const notes = [];
    // A shortcut next to the answer must point at one unambiguous rule,
    // even when the paragraph contains two occurrences of the same phrase.
    const singleRule = text.match(/\bonly\s+(?:when|after|if)\b/giu)?.length === 1;
    // A wrapped line in a pasted PDF is not necessarily a sentence end.
    // Normalize only for segmentation and keep every UTF-16 offset intact.
    const lines = text.replace(/(?:\r\n?|\n)(?:[ \t]*(?:\r\n?|\n))*/gu,
      gap => /^(?:\r\n?|\n)$/u.test(gap) ? ' '.repeat(gap.length) : gap);
    for (const { segment, index } of sentences.segment(lines)) {
      const sentence = text.slice(index, index + segment.length).trimEnd();
      if (!sentence || sentence.length > 240 || /[?()[\]]/u.test(sentence)) continue;
      const add = (kind, anchor, tip, offset, clauses) => {
        if (notes.length >= 2 || notes.some(cue => cue.kind === kind)) return;
        notes.push({ kind, start: index + offset, end: index + offset + anchor.length, tip,
          sentence: [index, index + sentence.length],
          ...(clauses && { clauses }) });
      };

      const recipient = passiveSubject(sentence);
      if (recipient) add('passive', recipient, '可以先理解为承受动作的一方。', 0);
      conditional(sentence, index, add, singleRule);
      // Possessive determiners start a noun phrase. Don't guess where the
      // phrase ends or whether its owner is also the actor.
      const owner = /\bof\s+(my|our|your|his|their|its)(?=\s+[a-z])/iu.exec(sentence);
      if (owner) {
        const word = owner[1], meaning = possessives[word.toLowerCase()];
        add('possessive', word, '和后面的词一起读成“' + meaning + '…”。谁做动作还要看整句。',
          owner.index + owner[0].length - word.length);
      }
      if (notes.length === 2) break;
    }
    return notes.sort((a, b) => a.start - b.start);
  };
})();

if (typeof module === 'object' && module.exports) module.exports = sentenceCues;
else window.readingSentenceCues = sentenceCues;
