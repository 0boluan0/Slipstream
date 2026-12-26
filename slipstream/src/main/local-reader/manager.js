'use strict';

const { installPack, installInk: installHandwriting } = require('./install');
const { packPresent, handwritingPresent } = require('./pack');

const readingPrompt = {
  message: '下载本机阅读包？',
  detail: '将从 Hugging Face 下载 Qwen3-VL-4B，从 GitHub 下载 llama.cpp 运行程序。约 3 GB，安装前会核对文件。阅读时无需联网，选区保留在这台 Mac。',
  defaultId: 1,
};
const inkPrompt = {
  message: '下载手写识别包？',
  detail: '将从 Hugging Face 下载 PaddleOCR-VL-1.6 的两个模型文件，约 1.82 GB。校验通过后，可在这台 Mac 上转写手写内容。手写稿可能有误，请对照原图核对。',
  defaultId: 0,
};

function createManager({ install = installPack, present = packPresent,
  inkPresent = handwritingPresent, installInk = installHandwriting } = {}) {
  let controller, percent, transfer, installingInk;
  function cancel() {
    controller?.abort();
    // Once a download starts, wait for its private staging folder to be removed.
    return transfer?.promise;
  }

  async function manage(action, window, dialog) {
    const ink = typeof action === 'string' && action.startsWith('handwriting-');
    const request = ink ? action.slice('handwriting-'.length) : action;
    const active = controller && ink === installingInk;
    if (request === 'cancel') {
      if (active) cancel();
      return { status: 'cancelling' };
    }
    if (request === 'status') {
      if (active) return { status: 'busy', percent };
      return { status: (ink ? inkPresent() : present()) ? 'installed' : 'missing' };
    }
    if (request !== 'install') return { status: 'invalid' };
    if (controller) return active ? { status: 'busy', percent } : { status: 'other-transfer' };
    if (ink && !present()) return { status: 'requires-reader' };
    installingInk = ink;
    controller = new AbortController();
    percent = 0;
    try {
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', title: 'Slipstream', ...(ink ? inkPrompt : readingPrompt),
        buttons: ['取消', '下载并安装'], cancelId: 0, noLink: true,
      });
      if (response !== 1 || controller.signal.aborted) return { status: 'cancelled' };
      transfer = Promise.withResolvers();
      const download = ink ? installInk : install;
      await download({ signal: controller.signal, onProgress: value => { percent = value; } });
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
