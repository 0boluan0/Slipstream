'use strict';

// Only wrap plain English text. The selection mapper recognises a single
// text node in a top-level mark, even when a selection crosses its edge.
window.annotateReadingSentence = (paragraph, image) => {
  const text = paragraph.dataset.mathSource;
  if (!text || paragraph.children.length || paragraph.textContent !== text) return null;
  const cues = window.readingSentenceCues?.(text);
  if (!cues?.length) return null;
  const note = document.createElement('div');
  note.className = 'sentence-notes';
  note.setAttribute('role', 'note');
  note.setAttribute('aria-label', image ? '按识别文字提示句式' : '原文句式提示');
  const fragment = document.createDocumentFragment();
  let offset = 0;
  for (const { start, end, tip } of cues) {
    const mark = document.createElement('mark');
    mark.className = 'sentence-cue';
    mark.textContent = text.slice(start, end);
    if (start > offset) fragment.append(text.slice(offset, start));
    fragment.append(mark);
    offset = end;

    const line = document.createElement('p'), label = document.createElement('strong');
    label.lang = 'en';
    label.textContent = mark.textContent;
    line.append(label, ' ' + tip);
    note.append(line);
  }
  if (offset < text.length) fragment.append(text.slice(offset));
  paragraph.replaceChildren(fragment);
  return note;
};
