'use strict';

// One way back to the question whose source or translation the reader selected.
// A new comparison replaces the old one, without keeping a history of answers.
function current(pin, generation) {
  const back = pin.comparison;
  if (!back || back.generation !== generation || pin.generation !== generation
    || back.revision !== pin.revision || back.paperId !== pin.view.paperId
    || back.segmentId !== pin.view.lookup?.segmentId) return null;
  const segment = pin.view.segments.find(s => s.id === back.segmentId);
  return segment?.status === 'done' && segment.source === back.source
    && segment.translation === back.translation ? back : null;
}

function forRequest(pin, payload, generation) {
  const { segmentId, start, end, target, fromComparison } = payload;
  const english = target === undefined || target === 'source' || target === 'original';
  const translated = target === 'translation';
  if (fromComparison === undefined) {
    const back = current(pin, generation);
    // The child may turn from a term explanation into a question or retry.
    return back && (english || translated) && back.translated === translated
      && back.segmentId === segmentId && back.start === start
      && back.end === end && !payload.referenceSymbol ? back : null;
  }

  const { lookup, lookupStatus, lookupDestination } = pin.view;
  const segment = pin.view.segments.find(s => s.id === segmentId);
  const passage = translated ? segment?.translation : segment?.source;
  if ((!english && !translated) || !Number.isSafeInteger(fromComparison) || fromComparison !== pin.lookupSequence
    || lookup?.kind !== 'clarification' || lookup.segmentId !== segmentId || segment?.status !== 'done'
    || typeof passage !== 'string' || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)
    || start < 0 || start >= end || end > passage.length || end - start > 1500
    || payload.question !== undefined || payload.replyTo !== undefined || payload.referenceSymbol !== undefined) {
    throw new Error('reading-invalid-input');
  }
  // An unfinished request would have to be sent again to reconstruct it.
  if (pin.generation !== generation || !pin.resumeLookup || !['done', 'composing'].includes(lookupStatus)) return null;
  return { generation, revision: pin.revision, paperId: pin.view.paperId, segmentId, start, end, translated,
    source: segment.source, translation: segment.translation, request: pin.resumeLookup,
    lookup, lookupStatus, lookupDestination };
}

module.exports = { current, forRequest };
