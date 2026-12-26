'use strict';

// The two isolated windows share the same guidance, without receiving a path.
window.renderFolderState = (section, status, name) => {
  if (!status) { section.hidden = true; return; }
  const waiting = status === 'opening';
  const mac = /Mac/u.test(navigator.platform);
  const [title, text] = {
    opening: ['正在打开' + name, mac
      ? '如果 macOS 询问是否允许访问「文稿」，可以在系统提示中选择。关闭此窗口仍可临时阅读。'
      : '正在读取本地文稿。关闭此窗口仍可临时阅读。'],
    denied: ['没有文稿访问权限', mac
      ? '在系统设置中搜索「文件和文件夹」，检查 Slipstream 的文稿权限，再回来重新读取。'
      : '请检查「文稿」文件夹的访问权限，再回来重新读取。'],
    waiting: ['还没读到文稿', '请检查是否有系统访问提示。处理后可以重新读取，也可以先关闭窗口继续阅读。'],
    error: ['暂时无法打开' + name, '请检查本地文件能否正常打开。原文件会保留，稍后可以重新读取。'],
  }[status];
  section.hidden = false;
  if (section.dataset.status === status) return;
  section.dataset.status = status;
  section.querySelector('h2').textContent = title;
  section.querySelector('p').textContent = text;
  section.querySelector('button').hidden = waiting;
};
