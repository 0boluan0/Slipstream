'use strict';

const entryKind = require('../shared/reading-entry.cjs');

// Order is the amount of space needed. Switching back to a smaller tool
// leaves the card still until the reader actually dismisses the panel.
const CLOSED = 0, WRITING = 1, ENTRY = 2, WORD = 3, ANSWER = 4, TERM = 5;
function lookupStage(view) {
  const { sourceText, lookup, lookupStatus, lookupNotice } = view;
  if (lookup?.kind === 'clarification') return lookupStatus === 'composing' ? WRITING : ANSWER;
  if (lookup?.quote && lookup.quote === sourceText && !lookup.reference && !lookup.localCard && entryKind.onCard(view)
    && (lookupStatus === 'loading' || (lookupStatus === 'done' && lookup.basis === 'general'))) return ENTRY;
  // Allow room for the context and actions without opening a full-height
  // panel for a single word. A long final answer can still expand once.
  if (lookup?.quote && !lookup.reference && !lookup.localCard && lookup.quote.length <= 30
    && (lookupStatus === 'loading' || (lookupStatus === 'done' && lookup.basis === 'contextual'
      && (lookup.meaning?.length || 0) + (lookup.note?.length || 0) <= 140))) return WORD;
  return lookup || lookupNotice ? TERM : CLOSED;
}

function sizeLookup(pin, from, screen, entryHeight = 0) {
  const to = lookupStage(pin.view);
  if (!entryHeight && (to === from || (to && to < from))) return;
  if (pin.manuallyResized || pin.view.collapsed || pin.view.referenceOnly) return;
  const bounds = pin.window.getBounds();
  const { workArea: area, id } = screen.getDisplayMatching(bounds);
  const previous = pin.lookupFit;
  const compact = previous?.compact ?? bounds.height;
  // Remember the top edge across both automatic expansions. Honor a move
  // between writing and sending, including a move to a different display.
  const top = previous && previous.display === id && previous.y === bounds.y ? previous.top : bounds.y;
  const zoom = pin.window.webContents.getZoomFactor();
  const limit = Math.ceil(680 * zoom);
  const stacked = bounds.width < 380 * zoom || pin.view.sourceText?.length > 12;
  // Always measure from the original card, including after a follow-up.
  const target = to === WRITING ? compact + Math.ceil(110 * zoom)
    : to === ENTRY ? Math.max(Math.ceil(Math.max(entryHeight, stacked ? 418 : 372) * zoom),
      compact + Math.ceil((stacked ? 206 : 184) * zoom))
    : to === WORD ? Math.max(Math.ceil(Math.max(entryHeight, 488) * zoom), compact + Math.ceil(208 * zoom))
    : to === ANSWER ? Math.max(Math.ceil(496 * zoom), compact + Math.ceil(235 * zoom)) : limit;
  const height = Math.min(area.height, to ? Math.max(bounds.height, Math.min(target, limit)) : compact);
  const y = Math.max(area.y, Math.min(top, area.y + area.height - height));
  pin.lookupFit = to ? { display: id, compact, top, y } : null;
  if (height !== bounds.height || y !== bounds.y) pin.window.setBounds({ ...bounds, height, y });
}

// Only one measured expansion for a completed, still-current definition.
// A late layout callback must never grow a dismissed or manually sized card.
function fitEntry(pin, payload, screen) {
  const stage = payload.inText === true ? WORD : ENTRY;
  if (pin.manuallyResized || pin.view.collapsed || pin.view.referenceOnly
    || pin.revision !== payload.revision || pin.lookupSequence !== payload.lookupSequence
    || pin.view.lookupStatus !== 'done' || lookupStage(pin.view) !== stage
    || !pin.lookupFit || pin.lookupFit.measured === pin.lookupSequence
    || !Number.isFinite(payload.height) || payload.height <= 0) return false;
  sizeLookup(pin, stage, screen, payload.height);
  pin.lookupFit.measured = pin.lookupSequence;
  return true;
}

module.exports = { lookupStage, sizeLookup, fitEntry };
