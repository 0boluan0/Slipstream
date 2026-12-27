'use strict';

const installer = require('./install');
const packs = require('./pack');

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

const formulaPrompt = {
  message: '下载手写公式增强包？',
  detail: '将从 Hugging Face 下载 GLM-OCR，约 1.44 GB。校验后优先用它识别单条手写公式。手写图文仍用原来的识别包。两个模型都在这台 Mac 上运行，识别结果请对照原图核对。',
  defaultId: 0,
};

const unimumerPrompt = {
  message: '下载新版手写公式增强包？',
  detail: '将从 Hugging Face 下载 Uni-MuMER 的两个模型文件，约 1.70 GB。由 mradermacher 转换，安装前会核对文件。单条公式会优先用新版在本机识别，已安装的旧包仍可切回。手写图文的识别方式不变。',
  defaultId: 0,
};

function createManager({ install = installer.installPack, present = packs.packPresent,
  inkPresent = packs.handwritingPresent, installInk = installer.installInk,
  unimumerPresent = packs.unimumerPresent, installUniMumer = installer.installUniMumer,
  formulaPresent = packs.formulaPresent, installFormula = installer.installFormula } = {}) {
  const choices = {
    reader: { present, install, prompt: readingPrompt },
    handwriting: { present: inkPresent, install: installInk, prompt: inkPrompt },
    formula: { present: formulaPresent, install: installFormula, prompt: formulaPrompt },
    unimumer: { present: unimumerPresent, install: installUniMumer, prompt: unimumerPrompt },
  };
  let current;
  function cancel() {
    current?.controller.abort();
    // Once a download starts, wait for its private staging folder to be removed.
    return current?.transfer?.promise;
  }

  async function manage(action, window, dialog) {
    const match = typeof action === 'string' && /^(?:(handwriting|formula|unimumer)-)?(status|cancel|install)$/u.exec(action);
    if (!match) return { status: 'invalid' };
    const [, kind = 'reader', request] = match;
    const target = choices[kind];
    const active = current?.target === target;
    if (request === 'cancel') {
      if (active) cancel();
      return { status: 'cancelling' };
    }
    if (request === 'status') {
      if (active) return { status: 'busy', percent: current.percent };
      return { status: target.present() ? 'installed' : 'missing' };
    }
    if (current) return active ? { status: 'busy', percent: current.percent } : { status: 'other-transfer' };
    if (kind !== 'reader' && !present()) return { status: 'requires-reader' };
    if ((kind === 'formula' || kind === 'unimumer') && !inkPresent()) return { status: 'requires-handwriting' };
    const job = { target, controller: new AbortController(), percent: 0 };
    const { signal } = job.controller;
    current = job;
    try {
      const { response } = await dialog.showMessageBox(window, {
        type: 'question', title: 'Slipstream', ...target.prompt,
        buttons: ['取消', '下载并安装'], cancelId: 0, noLink: true,
      });
      if (response !== 1 || signal.aborted) return { status: 'cancelled' };
      job.transfer = Promise.withResolvers();
      await target.install({ signal, onProgress: value => { job.percent = value; } });
      return { status: 'installed' };
    } catch (error) {
      if (signal.aborted) return { status: 'cancelled' };
      if (error?.message === 'local-reader-space') return { status: 'space' };
      return { status: error?.message === 'local-reader-integrity' ? 'integrity' : 'failed' };
    } finally {
      job.transfer?.resolve();
      current = null;
    }
  }
  return { manage, cancel };
}

const { manage, cancel } = createManager();
module.exports = { manage, cancel, createManager };
