'use strict';

const { DEFAULTS } = require('../shared/constants.cjs');

const messages = new Map([
  ['reading-invalid-input', '请选择一小段文字，再从「服务」打开。'],
  ['reading-card-limit', '请先关闭一张阅读卡片，再选中原文重试。'],
  ['reading-setup-required', '请先在 Slipstream 首页完成阅读设置，再选中原文重试。'],
  ['reading-capture-pending', '请先完成或取消屏幕框选，再选中文字。'],
]);
const busy = '暂时无法打开这段文字，请稍后重新选中原文，或粘贴到 Slipstream 首页。';

function install({ attach, open, ready, report }) {
  let active = true;
  let starting = true;
  let openedAtLaunch = false;
  function receive(text) {
    if (!active) return;
    let message = busy;
    try {
      if (typeof text !== 'string' || !text.trim() || text.length > DEFAULTS.MAX_TEXT_LENGTH
        || !text.isWellFormed() || text.includes('\0')) {
        message = messages.get('reading-invalid-input');
      } else if (ready()) {
        const result = open(text);
        if (result?.success) {
          if (starting) openedAtLaunch = true;
          return;
        }
        message = messages.get(result?.errorCode) || busy;
      }
    } catch { /* Never expose selected text or internal exceptions to the sender. */ }
    report(message);
  }
  try {
    attach(receive);
  } catch {
    active = false;
  }
  return {
    available: active,
    // The default home reveal would steal focus from the source application.
    // Explicit requests, startup errors and later launches are handled normally.
    finishStartup() {
      const serviceLaunch = starting && openedAtLaunch;
      starting = false;
      return serviceLaunch;
    },
    stop() { active = false; },
  };
}

module.exports = { install };
