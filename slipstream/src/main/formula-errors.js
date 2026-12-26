'use strict';

// Only these codes may cross the process boundary. Native errors can include
// local paths, model internals and user content.
const messages = new Map([
  ['formula-ocr-timeout', '本机识别公式超时。请缩小到一两行再试。'],
  ['formula-region-limit', '这一块公式太多。请只选要看的公式和相邻几行。'],
  ['formula-image-size', '这张图超出了本机识别范围。请重新框选要看的部分。'],
  ['formula-invalid-latex', '有些数学符号没能读清。请放大原文后重新框选。'],
  ['formula-token-limit', '这条公式太长。请选一条完整的短式再试。'],
  ['formula-model-missing', '应用缺少公式识别文件。请重新安装应用。'],
  ['formula-model-integrity', '公式识别文件未通过校验。请重新安装应用。'],
  ['formula-worker-failed', '本机公式识别意外中断。请重试。'],
]);

function formulaMessage(code) { return messages.get(code); }

function formulaFailure(error) {
  const reason = error?.code === 'ENOENT' ? 'formula-model-missing'
    : messages.has(error?.message) ? error.message : 'formula-worker-failed';
  return { status: reason === 'formula-model-missing' ? 'unavailable' : 'failed', count: 0, reason };
}

module.exports = { formulaFailure, formulaMessage };
