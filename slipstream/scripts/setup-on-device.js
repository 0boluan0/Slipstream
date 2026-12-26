'use strict';

const { installPack } = require('../src/main/local-reader/install');

const cancellation = new AbortController();
process.once('SIGINT', () => cancellation.abort());
let last;
installPack({
  signal: cancellation.signal,
  onProgress(percent) {
    if (percent !== last) process.stdout.write('\rSlipstream · ' + percent + '% ');
    last = percent;
  },
}).then(() => console.log('\n本机阅读包已校验。请在专业阅读中选择「本机阅读」，试读后启用。'))
  .catch((error) => {
    console.error('\n' + (cancellation.signal.aborted ? '已取消' : ({
      'local-reader-space': '请先腾出至少 3.5 GB 空间。',
      'local-reader-unsupported': '需要 macOS 14 或更高版本和 Apple 芯片。',
      'local-reader-integrity': '未能核对阅读包内容。请检查已有文件和下载来源。',
    }[error.message] || '下载失败，请检查 GitHub 和 Hugging Face 的连接后重试。')));
    process.exitCode = 1;
  });
