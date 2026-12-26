'use strict';

// Resolve a reply against the one visible card. No renderer-provided answer,
// transcript store, or previous question from another request is needed.
const { randomUUID } = require('node:crypto');
const { normalizeQuestion } = require('./reading-clarification');

function scope(request, generation) {
  const { revision, target, segmentId, start, end } = request;
  return { generation, revision, target, segmentId, start, end };
}

function withReplyOption(result, request, generation, backend) {
  if (result.kind !== 'clarification' || !result.meaning) return result;
  return { ...result, reply: {
    id: randomUUID(),
    enabled: backend === 'on_device' && Boolean(result.question),
    local: backend === 'on_device',
    scope: scope(request, generation),
  } };
}

function resolveTurn(lookup, status, request, generation) {
  if (request.replyTo === undefined) return null;
  const link = status === 'done' ? lookup?.reply : status === 'error' ? lookup?.previousTurn : null;
  if (!link || lookup.kind !== 'clarification' || link.id !== request.replyTo
    || !['paragraph', 'translation', 'original'].includes(request.target) || !normalizeQuestion(request.question)
    || Object.entries(scope(request, generation)).some(([key, value]) => value !== link.scope[key])) {
    throw new Error('reading-invalid-input');
  }
  if (status === 'error') return link;
  const question = lookup.question || (lookup.quote ? '讲解选中的译文' : '讲解这段原文');
  return { ...link, exchange: { question, answer: lookup.meaning } };
}

module.exports = { withReplyOption, resolveTurn };
