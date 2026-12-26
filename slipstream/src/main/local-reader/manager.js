'use strict';

const { installPack } = require('./install');
const { packPresent } = require('./pack');

function createManager({ install = installPack, present = packPresent } = {}) {
  let controller, percent, transfer;
  function cancel() {
    controller?.abort();
    // Closing a confirmation dialog does not need to delay shutdown. Once a
    // download starts, wait for installPack's finally to reclaim staging.
    return transfer?.promise;
  }

  async function manage(action, window, dialog) {
    if (action === 'cancel') {
      cancel();
      return { status: 'cancelling' };
    }
    if (action === 'status') return controller ? { status: 'busy', percent } : { status: present() ? 'installed' : 'missing' };
    if (action !== 'install') return { status: 'invalid' };
    if (controller) return { status: 'busy', percent };
    controller = new AbortController();
    percent = 0;
    try {
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', title: 'Slipstream', message: '下载本机阅读包？',
        detail: '将从 Hugging Face 下载 Qwen3-VL-4B，从 GitHub 下载 llama.cpp 运行程序。约 3 GB，安装前会核对文件。阅读时无需联网，选区保留在这台 Mac。',
        buttons: ['取消', '下载并安装'], cancelId: 0, defaultId: 1, noLink: true,
      });
      if (response !== 1 || controller.signal.aborted) return { status: 'cancelled' };
      transfer = Promise.withResolvers();
      await install({ signal: controller.signal, onProgress: value => { percent = value; } });
      return { status: 'installed' };
    } catch (error) {
      if (controller.signal.aborted) return { status: 'cancelled' };
      const status = { 'local-reader-space': 'space', 'local-reader-integrity': 'integrity' }[error.message];
      return { status: status || 'failed' };
    } finally {
      transfer?.resolve();
      transfer = null;
      controller = null;
    }
  }
  return { manage, cancel };
}

const { manage, cancel } = createManager();
module.exports = { manage, cancel, createManager };
