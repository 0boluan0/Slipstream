import test from 'node:test';
import assert from 'node:assert/strict';
import { clockReadings } from '../src/main/reading-times.js';

test('time pairs preserve exact spellings in order and never use a system time zone', () => {
  assert.deepEqual(clockReadings('Start at 8 am and return by 7 PM London time.', '请八点开始，七点前返回。'), [
    { source: '8 am', clock: '08:00' }, { source: '7 PM', clock: '19:00' },
  ]);
  assert.deepEqual(clockReadings('From 12:05\u202fa.m. to 12:15PM UTC.'), [
    { source: '12:05\u202fa.m.', clock: '00:05' }, { source: '12:15PM', clock: '12:15' },
  ]);
  assert.deepEqual(clockReadings('At 08:20 pm (doors close at 08:20 pm).'), [{ source: '08:20 pm', clock: '20:20' }]);
});

test('retain potentially ambiguous noon and midnight wording for manual verification', () => {
  assert.deepEqual(clockReadings('12:00 AM or 12 p.m.?'), [
    { source: '12:00 AM', clock: null }, { source: '12 p.m.', clock: null },
  ]);
});

test('do not promote scientific units, math, addresses, malformed or partial times to clock readings', () => {
  for (const text of ['1 pm = 1000000 am', 'The radius is 3 pm.', 'The beam was measured at 5 pm.',
    'X2pm, v1.2pm, 17pm, 0:40 am, 14:23 pm, 2:63AM, 1:2 PM.', '8:04:26 pm, 9.10 am, 09:30 amp.',
    'https://example.org/8am and test@10PM.net', 'Compute $x=3:25 PM$ after 11:00.', 'const label = \x603:45 pm\x60;']) {
    assert.deepEqual(clockReadings(text), [], text);
  }
  assert.deepEqual(clockReadings('Use 5 pm for the radius and meet at 9:05 pm.', '半径5皮米，在晚上9点05分会面。'),
    [{ source: '9:05 pm', clock: '21:05' }]);
});
