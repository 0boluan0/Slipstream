import test from 'node:test';
import assert from 'node:assert/strict';
import { updateReferenceEdit } from '../src/main/reference-edit.js';

const values = { symbol: 'v', meaning: '方向', scope: '', evidence: 'Choose a direction v.' };
const input = { id: 'first', revision: 2, values, source: values.evidence };

test('a reference draft keeps its original paper, revision and evidence across input and undo', () => {
  const original = updateReferenceEdit(null, input, 'paper');
  assert.equal(original.dirty, false);
  const changed = updateReferenceEdit(original, {
    id: 'second', revision: 3, source: 'Elsewhere', details: true, values: { ...values, scope: '补充材料' },
  }, 'other-paper');
  assert.deepEqual([changed.dirty, changed.paperId, changed.id, changed.revision, changed.source],
    [true, 'paper', 'first', 2, input.source]);
  assert.equal(changed.values.scope, '补充材料');
  assert.equal(changed.details, true);
  assert.equal(updateReferenceEdit(changed, { values }, 'paper').dirty, false);
  assert.equal(original.values.scope, '');
});

test('the in-memory reference form accepts only bounded editable fields', () => {
  for (const invalid of [undefined, null, {}, { values: [] }, { ...input, source: 'x'.repeat(10001) },
    { ...input, revision: {} }, { values: { ...values, scope: true } },
    { values: { ...values, evidence: 'x'.repeat(10001) } }]) {
    assert.equal(updateReferenceEdit(null, invalid, 'paper'), null);
  }
  const edited = updateReferenceEdit(null, { values: { ...values, another: 'ignored' } }, null);
  assert.deepEqual(edited.values, values);
  const prefilled = { ...values, symbol: 's'.repeat(200), evidence: 'a'.repeat(3001) };
  assert.deepEqual(updateReferenceEdit(null, { values: prefilled }, 'paper').values, prefilled);
});
