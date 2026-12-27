'use strict';

// Order is the amount of space needed. Switching back to a smaller tool
// leaves the card still until the reader actually dismisses the panel.
const CLOSED = 0, WRITING = 1, WORD = 2, ANSWER = 3, TERM = 4;
function lookupStage({ lookup, lookupStatus, lookupNotice }) {
  if (lookup?.kind === 'clarification') return lookupStatus === 'composing' ? WRITING : ANSWER;
  // Allow room for the context and actions without opening a full-height
  // panel for a single word. A long final answer can still expand once.
  if (lookup?.quote && !lookup.reference && !lookup.localCard && lookup.quote.length <= 30
    && (lookupStatus === 'loading' || (lookupStatus === 'done' && lookup.basis === 'contextual'
      && (lookup.meaning?.length || 0) + (lookup.note?.length || 0) <= 140))) return WORD;
  return lookup || lookupNotice ? TERM : CLOSED;
}

function sizeLookup(pin, from, screen) {
  const to = lookupStage(pin.view);
  if (to === from || (to && to < from) || pin.manuallyResized || pin.view.collapsed || pin.view.referenceOnly) return;
  const bounds = pin.window.getBounds();
  const { workArea: area, id } = screen.getDisplayMatching(bounds);
  const previous = pin.lookupFit;
  const compact = previous?.compact ?? bounds.height;
  // Remember the top edge across both automatic expansions. Honor a move
  // between writing and sending, including a move to a different display.
  const top = previous && previous.display === id && previous.y === bounds.y ? previous.top : bounds.y;
  const zoom = pin.window.webContents.getZoomFactor();
  const limit = Math.ceil(680 * zoom);
  // Always measure from the original card, including after a follow-up.
  const target = to === WRITING ? compact + Math.ceil(110 * zoom)
    : to === WORD ? Math.max(Math.ceil(488 * zoom), compact + Math.ceil(208 * zoom))
    : to === ANSWER ? Math.max(Math.ceil(496 * zoom), compact + Math.ceil(235 * zoom)) : limit;
  const height = Math.min(area.height, to ? Math.max(bounds.height, Math.min(target, limit)) : compact);
  const y = Math.max(area.y, Math.min(top, area.y + area.height - height));
  pin.lookupFit = to ? { display: id, compact, top, y } : null;
  if (height !== bounds.height || y !== bounds.y) pin.window.setBounds({ ...bounds, height, y });
}

module.exports = { lookupStage, sizeLookup };
