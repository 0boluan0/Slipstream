import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { connectReadingHome } from '../src/main/reading-home.js';
import { createReadingLevels, followReadingWindow } from '../src/main/reading-window-levels.js';
import { IPC_CHANNELS } from '../src/shared/constants.cjs';
import { setupPins } from './helpers/detached-pins.cjs';

test('阅读卡能载入定位控件，同时拒绝不属于卡片的文件和网络请求', t => {
  const { manager, cards } = setupPins({
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
  });
  t.after(() => manager.dispose());
  assert(manager.openText('That term occurs twice.').success);
  const [card] = cards;
  const allowed = relative => {
    const url = new URL(relative, card.webContents.mainFrame.url).href;
    let decision;
    card.allowFile({ url }, ({ cancel }) => { decision = !cancel; });
    return decision;
  };
  for (const control of ['window-controls.js', 'point-word.js', 'lookup-marker.js', 'question.svg']) {
    assert.equal(allowed(control), true, control);
  }
  for (const external of ['../main.js', 'preload.js', 'lookup-marker.js?extra=1', 'https://example.org/lookup-marker.js']) {
    assert.equal(allowed(external), false, external);
  }
});

test('新卡先送出当前序号，窗口和正文都准备好后只显示一次', async t => {
  for (const order of ['window-first', 'reader-first', 'jump', 'closed']) {
    const { manager, cards } = setupPins({
      getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
      processReadingText: async () => ({ translation: '样本相互独立。', terms: [] }),
    });
    t.after(() => manager.dispose());
    assert(manager.openText('The samples are independent.').success);
    cards[0].act('ready');
    assert(manager.openText('The estimator is unbiased.').success);
    const second = cards[1];
    const events = [];
    second.on('message', (channel, value) => {
      if (channel === 'reading-pin:position') events.push(value);
    });
    second.showInactive = () => events.push('inactive');
    second.show = () => events.push('show');
    second.focus = () => events.push('focus');
    second.isVisible = () => events.includes('show') || events.includes('inactive');
    const position = { index: 2, total: 2 };
    if (order === 'reader-first') {
      second.act('ready');
      assert.deepEqual(events, [position]);
      second.emit('ready-to-show');
    } else {
      second.emit('ready-to-show');
      if (order === 'jump') assert(manager.showLatest());
      assert.deepEqual(events, [], order);
      if (order === 'closed') {
        second.act('close');
        assert(second.isDestroyed());
        continue;
      }
      second.act('ready');
    }
    second.act('ready');
    await setImmediate();
    assert.deepEqual(events, order === 'jump' ? [position, 'show', 'focus'] : [position, 'inactive'], order);
  }
});

test('同一轮翻译的推送保持有序，反复读取不会产生新状态', async t => {
  const { manager, cards } = setupPins({
    getSettings: () => ({ setupMode: 'full', activeBackend: 'on_device', activeModel: 'local' }),
    processReadingText: async () => ({ translation: '这一步需要重复。', terms: [] }),
  });
  t.after(() => manager.dispose());
  assert(manager.openText('This step must be repeated.').success);
  const [card] = cards;
  const messages = [];
  card.on('message', (key, value) => {
    if (key === 'reading-pin:state') messages.push(structuredClone(value));
  });
  const first = card.act('ready').state;
  await setImmediate();
  const last = card.act('ready').state;
  assert.equal(last.phase, 'done');
  assert(messages.some(value => value.phase === 'translating' && value.revision === last.revision));
  assert.equal(messages.at(-1).phase, 'done');
  assert.deepEqual(last, messages.at(-1));
  assert.deepEqual(card.act('ready').state, last);
  const order = [first, ...messages].map(value => value.viewSequence);
  assert(order.every((value, index) => Number.isSafeInteger(value) && (!index || value > order[index - 1])));
});

function surface(id, x, top = false) {
  const messages = [];
  const window = Object.assign(new EventEmitter(), {
    webContents: {
      id, isCrashed: () => false, isDestroyed: () => false, isLoadingMainFrame: () => false,
      send: (...args) => messages.push(args),
    },
    messages, top, x, visible: true, destroyed: false,
    isDestroyed: () => window.destroyed,
    isAlwaysOnTop: () => window.top,
    setAlwaysOnTop(value) { this.top = value; },
    isVisible: () => window.visible,
    getBounds: () => ({ x: window.x, y: 100, width: 320, height: 380 }),
  });
  return window;
}

test('在副屏阅读时，只有会挡住首页的置顶卡需要让开', () => {
  const home = surface(1, -510);
  const readers = [surface(2, -830, true), surface(3, -190, true), surface(4, -400, true), surface(5, -400)];
  const pins = new Map(readers.map(window => [window.webContents.id, { window, view: { topmost: window.top } }]));
  const levels = createReadingLevels({ pins, getFocusedWindow: () => null });
  levels.arrange(home);
  assert.deepEqual(readers.map(w => w.top), [true, true, false, false]);
  home.x += 1;
  levels.arrange(home);
  assert.deepEqual(readers.map(w => w.top), [true, false, false, false]);
  pins.get(3).view.topmost = false;
  levels.arrange();
  assert.deepEqual(readers.map(w => w.top), [true, false, true, false]);
});

test('返回已失效的卡片时保留首页，卡片数量更新不传阅读内容也不移动输入焦点', () => {
  const home = surface(1, 0);
  const readers = { readerCount: 2, text: 'Keep this on the card.', showLatest: () => false, arrange() {} };
  const nav = connectReadingHome({ home, getReaders: () => readers,
    show: () => { home.visible = true; }, hide: () => { home.visible = false; } });
  assert(nav.open());
  readers.readerCount = 0;
  assert.equal(nav.back(), false);
  assert(home.visible);
  assert.deepEqual(home.messages, [
    [IPC_CHANNELS.READING_WINDOWS_CHANGED, { count: 2, focusInput: true }],
    [IPC_CHANNELS.READING_WINDOWS_CHANGED, { count: 0, focusInput: false }],
  ]);
  home.destroyed = true;
  nav.publish();
  assert.equal(home.messages.length, 2);
});

test('首页失焦后若立刻又选另一张，以当前焦点为准', async () => {
  const home = surface(1, 0);
  const first = surface(2, 20);
  const second = surface(3, 25, true);
  let active = home;
  const pins = new Map([first, second].map(window => [window.webContents.id, { window, view: { topmost: window.top } }]));
  const levels = createReadingLevels({ pins, getFocusedWindow: () => active });
  connectReadingHome({ home, getReaders: () => levels });
  home.emit('focus');
  assert(!second.top);
  home.emit('blur');
  active = first;
  await setImmediate();
  assert(!second.top);
  active = null;
  home.emit('hide');
  assert(second.top);
});

test('卡片盒打开前迟到的移动事件不会把阅读卡片提前置顶', () => {
  const reader = surface(1, 0, true);
  reader.isFocused = () => true;
  const pins = new Map([[1, { window: reader, view: { topmost: true } }]]);
  const levels = createReadingLevels({ pins, getFocusedWindow: () => reader });
  followReadingWindow(reader, levels.arrange);
  reader.setAlwaysOnTop(false);
  reader.emit('move');
  reader.emit('resize');
  levels.arrange();
  assert(!reader.top, 'leave the library in front until the reader actually regains focus');
  reader.emit('focus');
  assert(reader.top);
});
