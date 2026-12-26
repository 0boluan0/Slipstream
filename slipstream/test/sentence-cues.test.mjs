import assert from 'node:assert/strict';
import test from 'node:test';
import sentenceCues from '../src/main/reading-pin/sentence-cues.js';

const anchors = text => sentenceCues(text).map(({ start, end, kind }) => [text.slice(start, end), kind]);

test('extract only the two clauses of the marked sentence with original UTF-16 offsets', () => {
  const first = 'The gate opens', last = 'the clock has stopped';
  for (const joiner of ['only if', 'only after', 'only when', 'if and only if']) {
    const passage = '⚙️ Instructions.  ' + first + '  ' + joiner + '\n' + last + '. Another sentence.';
    const cue = sentenceCues(passage).find(item => item.clauses);
    assert.ok(cue, joiner);
    assert.deepEqual(cue.clauses.map(([a, b]) => passage.slice(a, b)), [first, last]);
  }
});

test('avoid presenting a deduction about speech, a question, an incomplete clause or a compound rule', () => {
  for (const passage of [
    'You think that it works only if the handle turns.',
    'Would it work only if you pay', 'This is true only after three weeks.',
    'Access is granted only if the supervisor agrees, except on Monday.',
    'I heard "the gate opens only when the clock stops".',
    'You only get in only if the room is free or the desk agrees.',
    'If all players agree the game starts only when the lights change.',
    'A range is feasible only if the', 'Save files only when the queue is empty.',
    'The participants were told that food was available only after they finished.',
    'We conclude the rule applies only if the file exists.',
    'The gate opens only if you wait. The gate closes only if the bus has left.',
    'It is possible the water freezes only when temperatures fall.',
    'The club opens only if it rains and closes if the bell rings.',
    'I believe the gate opens only if you wait.',
    'You will know the result only after three full days.',
    'The book mentions only if the sentence is a question.',
    'The entry is valid only if a match exists or it was verified in person.'
  ]) assert.ok(!sentenceCues(passage).some(item => item.clauses), passage);
});

test('find the recipient of a short passive and a prerequisite in the original, in reading order', () => {
  const source = 'A new badge will be provided to you only after the old one expires.';
  assert.deepEqual(anchors(source), [['A new badge', 'passive'], ['only after', 'order']]);
  assert.deepEqual(anchors('The testers were invited by the team.'), [['The testers', 'passive']]);
  assert.deepEqual(anchors('The date has been chosen by the organisers.'), [['The date', 'passive']]);
  assert.deepEqual(anchors('The manager will invite the testers.'), []);
});

test('preserve direction, case and exact offsets, including non-ASCII and repeated words', () => {
  const source = 'Our first run failed 🫥. A trial of our software can start only if the owner agrees.';
  const cues = sentenceCues(source);
  assert.deepEqual(anchors(source), [['our', 'possessive'], ['only if', 'necessary']]);
  assert.equal(cues[0].start, source.indexOf('our software'));
  assert.deepEqual(anchors('This holds if and only if both sides agree.'), [['if and only if', 'both']]);
  assert.deepEqual(anchors('The pass works only when the light is green.'), [['only when', 'necessary']]);
  assert.deepEqual(anchors('Check the shape of THEIR input.'), [['THEIR', 'possessive']]);
});

test('stay silent for ambiguous, negated, fronted, quoted or incomplete conditions', () => {
  for (const source of [
    'The rent rises not only if demand rises but also when supply drops.',
    'The display does not change only when the window closes.',
    'We can proceed only if you agree or the supervisor intervenes.',
    'The note reads: you qualify only if your application is complete.',
    'They asked whether payment is due only after the review ends.',
    'The expression only if is important.',
    'It runs if, and only if, the owner asks.',
    'If you leave only when you finish, call first.',
    'Only after you arrive will the clock start.',
    'Use the words “only if” in a sentence.',
    "The term 'only if' is easy to overlook.",
    'The phrase only if has two words.',
    'Is the plan valid only if everyone agrees?',
    'We collect only if ...',
    'The test of her was premature.',
  ]) assert.deepEqual(anchors(source), [], source);
});

test('avoid assigning roles to long or nested subjects, ordinary adjectives, fragments, code or math', () => {
  for (const source of [
    'An oven was red by morning.',
    'She is tired.', 'The document is outdated.',
    'The children were tired after the trip.',
    'We are interested in your proposal.',
    'The value is related to the observed frequency.',
    'I was excited for the trip.', 'Their coach is married to a doctor.',
    'The speakers were prepared for an audience.',
    'The road is closed in winter.', 'They are bored with it.',
    'The inner frame is curved by design.',
    'The story I read is printed by a local publisher.',
    'They were running by the gate.',
    'The person who was promoted by the board spoke.',
    'The book he wrote was printed by a small press.',
    'The seat must be reserved seating.',
    'There was a change only.', 'A list of our_files is here.',
    'Run ' + String.fromCharCode(96) + 'echo of your message' + String.fromCharCode(96),
    'The code is valid only if $s>0$.', 'The output is sent to (',
    'A model was trained by us. '.repeat(60), null, false,
  ]) assert.deepEqual(anchors(source), [], String(source));
});

test('bound the space used by notes and never turn a repeated match into the wrong occurrence', () => {
  const source = 'An item of your choice may be available. The rest of your order is here. A new page will be printed by the clerk.';
  const notes = sentenceCues(source);
  assert.ok(notes.length > 0 && notes.length <= 2);
  assert.equal(notes.filter(n => n.kind === 'possessive').length, 1);
  for (const { start, end } of notes) assert.ok(start >= 0 && end > start && end <= source.length);
});
