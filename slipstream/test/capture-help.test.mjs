import test from 'node:test';
import assert from 'node:assert/strict';

test('a refusal presents usable alternatives for the actual model and registered shortcut, without opening settings automatically', async () => {
  const { createCaptureHelp } = await import('../src/main/capture-help.js');
  let open = 0, home = 0;
  let shown;
  const ask = createCaptureHelp({
    showDialog: options => { shown = options; return answer.promise; },
    showHome: () => { home++; },
    openSettings: () => { open++; },
  });
  let answer = Promise.withResolvers();
  const options = { name: 'Slipstream Next', status: 'denied', image: true,
    shortcut: { registered: true, accelerator: 'Alt+Shift+P' } };
  const first = ask(options);
  const duplicate = ask(options);
  assert.equal(duplicate, first);
  assert.equal(home + open, 0);
  assert.match(shown.detail, /Option\+Shift\+P/);
  assert.match(shown.detail, /Slipstream Next/);
  assert.match(shown.detail, /Control.*Shift.*Command.*4/);
  answer.resolve({ response: shown.cancelId });
  await first;
  assert.equal(home + open, 0);
  answer = Promise.withResolvers();
  const second = ask({ ...options, shortcut: { ...options.shortcut, registered: false } });
  assert.doesNotMatch(shown.detail, /Option/);
  assert.match(shown.detail, /粘贴/);
  answer.resolve({ response: shown.buttons.findIndex(x => x.includes('设置')) });
  await second;
  assert.equal(open, 1);
  answer = Promise.withResolvers();
  const third = ask({ ...options, image: false, status: 'restricted' });
  assert.doesNotMatch(shown.detail, /Control|Option/);
  assert(!shown.buttons.some(x => x.includes('设置')));
  answer.resolve({ response: shown.buttons.findIndex(x => x.includes('首页')) });
  await third;
  assert.equal(home, 1);
});
