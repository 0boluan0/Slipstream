'use strict';

const { displayShortcutAccelerator } = require('../shared/shortcut-accelerator.cjs');

function createCaptureHelp({ showDialog, showHome, openSettings }) {
  let pending;
  return function help({ name, status, image, shortcut }) {
    if (pending) return pending;
    const restricted = status === 'restricted';
    const paste = image
      ? '按 Control + Shift + Command + 4，拖框复制几行。' +
        (shortcut?.registered ? '再按 ' + displayShortcutAccelerator(shortcut.accelerator) + ' 预览图片。' : '回到首页按 ⌘V 粘贴图片。')
      : '复制选中的英文，回到首页按 ⌘V 粘贴。';
    const direct = restricted
      ? '这台 Mac 限制了直接截图。'
      : '如需直接框选，请在“系统设置 → 隐私与安全性 → 屏幕录制”中允许 ' + name + '，再退出并重新打开应用。';
    const buttons = ['回首页粘贴', ...restricted ? [] : ['打开系统设置…'], '取消'];
    pending = showDialog({
      type: 'info', title: name, message: '暂时无法直接截图',
      detail: paste + '\n\n' + direct,
      buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true,
    }).then(({ response }) => {
      if (response === 0) return showHome();
      if (response === 1 && !restricted) return openSettings();
    }).catch(() => showHome()).finally(() => { pending = null; });
    return pending;
  };
}

module.exports = { createCaptureHelp };
