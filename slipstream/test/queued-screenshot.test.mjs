import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmQueuedScreenshot, resumeQueuedScreenshot } from '../src/renderer/utils/foregroundCaptureGuard.mjs';

function panel() {
  const events = [];
  const operators = {
    settle: ({ kind }) => events.push('settled ' + kind),
    start: mode => events.push('start ' + mode),
    stopping: () => events.push('stopping'),
    cancelProcessing: () => events.push('cancel processing'),
    cancelVerification: () => events.push('cancel verification'),
  };
  return { events, operators };
}

test('an idle queued selection retires the settings request before opening its own mode', () => {
  for (const mode of [undefined, 'regular', 'formula', 'note']) {
    const { events, operators } = panel();
    assert(confirmQueuedScreenshot({ status: 'waiting', mode }, operators));
    assert.deepEqual(events, ['settled screenshot', 'start ' + mode]);
  }
});

test('a confirmed selection waits for the active task and cancellation to settle', () => {
  for (const [task, event] of [['processing', 'cancel processing'], ['verifying', 'cancel verification']]) {
    const { events, operators } = panel();
    const queued = { mode: 'formula', status: 'waiting' };
    assert(confirmQueuedScreenshot(queued, { ...operators, [task]: true }));
    const stopping = { ...queued, status: 'stopping' };
    assert.equal(confirmQueuedScreenshot(stopping, operators), false);
    assert.deepEqual(events, ['settled screenshot', 'stopping', event]);
    let ready;
    const frames = {
      requestAnimationFrame: next => { assert.equal(ready, undefined); ready = next; return 16; },
      cancelAnimationFrame: id => { assert.equal(id, 16); ready = undefined; },
    };
    for (const busy of ['processing', 'verifying', 'cancellingProcessing', 'cancellingVerification']) {
      resumeQueuedScreenshot(stopping, { [busy]: true }, operators.start, frames);
      assert.equal(ready, undefined);
    }
    resumeQueuedScreenshot(queued, {}, operators.start, frames);
    resumeQueuedScreenshot(null, {}, operators.start, frames);
    assert.equal(ready, undefined, 'waiting or removed requests never start themselves');
    const cancel = resumeQueuedScreenshot(stopping, {}, operators.start, frames);
    assert.equal(events.length, 3);
    cancel();
    assert.equal(ready, undefined, 'a new foreground task can cancel a pending paint');
    resumeQueuedScreenshot(stopping, {}, operators.start, frames);
    ready();
    assert.deepEqual(events.slice(3), ['start formula']);
  }
});
