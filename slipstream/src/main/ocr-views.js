'use strict';

function ocrCancellation() {
  return Object.assign(new Error('OCR cancelled by user'), { isCancellation: true });
}

// One instance per selection. Character boxes are part of the same Vision
// observation, so the formula pass can reuse both layouts without rereading
// the screenshot. Never reuse unmasked pixels for a masked or cropped pass.
function createOcrViews(recognize, image, { signal, onProgress } = {}) {
  function view(padEdges) {
    let pending;
    return async () => {
      if (signal?.aborted) throw ocrCancellation();
      pending ??= recognize(image, { signal, padEdges, characters: true, onProgress: padEdges ? undefined : onProgress })
        .catch(error => {
          // A failed optional first pass must not poison a later required read.
          pending = null;
          throw error;
        });
      const result = await pending;
      if (signal?.aborted) throw ocrCancellation();
      return result;
    };
  }
  return { original: view(false), padded: view(true) };
}

module.exports = { createOcrViews, ocrCancellation };
