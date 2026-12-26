export function normalizeClipboardPayload(payload) {
  if (typeof payload === 'string') {
    return { text: payload, source: 'monitor', error: null, truncated: false, originalLength: payload.length, confidence: null, blocks: [] };
  }
  if (payload?.source === 'shortcut' && !payload.text && !payload.error
    && (payload.previewPng instanceof Uint8Array || payload.imageError)) return payload;
  return {
    text: payload?.text || '',
    source: payload?.source || 'monitor',
    error: payload?.error || null,
    truncated: Boolean(payload?.truncated),
    originalLength: payload?.originalLength || payload?.text?.length || 0,
    confidence: payload?.confidence ?? null,
    blocks: Array.isArray(payload?.blocks) ? payload.blocks : [],
  };
}
