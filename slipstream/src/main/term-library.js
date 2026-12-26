'use strict';

const { documentIssue } = require('./document-access');

const { mathAssetUrls } = require('./reading-math-assets');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function createTermLibrary({ BrowserWindow, ipcMain, shell, dialog, store, readerTheme }) {
  const directory = path.join(__dirname, 'term-library');
  const entry = path.join(directory, 'index.html');
  const entryUrl = pathToFileURL(entry).href;
  let window = null;
  let selectedId = null;
  function open(id = null) {
    selectedId = id;
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      window.webContents.send('term-library:refresh', selectedId);
      return;
    }
    window = new BrowserWindow({ width: 1000, height: 730, minWidth: 640, minHeight: 420,
      title: 'Slipstream · 术语卡片盒', backgroundColor: readerTheme?.background || '#f7f9fc', show: false,
      webPreferences: { preload: path.join(directory, 'preload.js'), contextIsolation: true,
        nodeIntegration: false, sandbox: true, partition: 'term-library', spellcheck: false } });
    readerTheme?.watch(window);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    window.webContents.on('will-attach-webview', (event) => event.preventDefault());
    window.webContents.on('will-prevent-unload', (event) => {
      const choice = dialog.showMessageBoxSync(window, { type: 'question', message: '卡片还有未保存的修改。',
        buttons: ['继续编辑', '放弃修改并关闭'], defaultId: 0, cancelId: 0, noLink: true });
      if (choice === 1) event.preventDefault();
    });
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    const allowed = ['index.html', '../../shared/reader-theme.css', '../../shared/folder-state.js', 'style.css', 'review.js', 'view.js']
      .map(file => pathToFileURL(path.join(directory, file)).href);
    window.webContents.session.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !allowed.includes(details.url) && !mathAssetUrls.includes(details.url) }));
    window.once('ready-to-show', () => { window?.show(); window?.focus(); });
    window.on('closed', () => { window = null; });
    void window.loadFile(entry);
  }
  ipcMain.handle('term-library:action', async (event, action, payload) => {
    if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame
      || event.senderFrame.url !== entryUrl) throw new Error('Untrusted term library');
    try {
      if (action === 'list') return { ...await store.list(), selectedId };
      if (action === 'availability' || action === 'download') {
        return await store.availability(action === 'download');
      }
      if (action === 'edit') {
        const card = await store.edit(payload?.id, payload?.changes, payload?.revision);
        return { card };
      }
      if (action === 'open-folder') {
        if (await shell.openPath(store.directory)) throw new Error('card-open-failed');
        return { success: true };
      }
      if (action === 'open-file') {
        if (await shell.openPath(await store.filePath(payload?.id))) throw new Error('card-open-failed');
        return { success: true };
      }
      if (action === 'reveal-file') { shell.showItemInFolder(await store.filePath(payload?.id)); return { success: true }; }
      throw new Error('Unsupported term library action');
    } catch (error) {
      const issue = documentIssue(error);
      if (issue) return { issue, error: issue === 'denied'
        ? '没有文稿访问权限。允许访问后请重试。' : '还在等待文稿访问。请在系统提示中选择后重试。' };
      if (error.message === 'card-not-downloaded') {
        return { error: '这张卡片或它关联的卡片尚未下载。已保留你的输入，取回卡片后再保存。', deferred: true };
      }
      if (error.message === 'card-conflict') {
        return { error: '这张卡片已在别处修改。你的输入还在，可以对照最新内容。', conflict: true };
      }
      return { error: '卡片操作没有完成。请检查本地文件夹后重试。' };
    }
  });
  return { open, dispose() { window?.destroy(); window = null; ipcMain.removeHandler('term-library:action'); } };
}
module.exports = { createTermLibrary };
