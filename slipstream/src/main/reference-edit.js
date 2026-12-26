'use strict';

// A form lives in one reference window. Keep only its editable strings and
// its original revision in memory so a view reload cannot replace a draft.
// Prefilled quotes and source segments can exceed the *saved* field limits.
// Retain the complete selection while the reader trims it in the form.
const limits = { symbol: 1500, meaning: 1500, scope: 160, evidence: 10000 };

function updateReferenceEdit(previous, input, paperId) {
  const values = {};
  for (const [name, limit] of Object.entries(limits)) {
    const value = input?.values?.[name];
    if (typeof value !== 'string' || value.length > limit) return null;
    values[name] = value;
  }
  if (!previous) {
    const { id, revision, source = '' } = input;
    if (id !== undefined && (typeof id !== 'string' || id.length > 100 || !Number.isSafeInteger(revision))) return null;
    if (typeof source !== 'string' || source.length > 10000) return null;
    previous = { paperId, id, revision: id ? revision : undefined, source, initial: values };
  }
  const dirty = Object.keys(limits).some(name => previous.initial[name] !== values[name]);
  return { ...previous, values, dirty, details: input.details === true };
}

module.exports = { updateReferenceEdit };
