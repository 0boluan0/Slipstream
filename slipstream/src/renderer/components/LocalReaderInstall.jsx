import React, { useCallback, useEffect, useState } from 'react';

const notices = {
  installed: '已安装。下方试读将检查文件、公式和选词解释。',
  missing: '约 3 GB。请预留至少 3.5 GB，安装后可离线阅读。',
  cancelled: '下载已取消，临时文件已清除。',
  space: '可用空间不足。请留出至少 3.5 GB 再试。',
  integrity: '未能核对文件，已停止安装。请检查阅读包和下载来源。',
  failed: '下载未完成。请检查 GitHub 和 Hugging Face 的连接后重试。',
};

export default function LocalReaderInstall({ installed, manage }) {
  const [state, setState] = useState({ status: installed ? 'installed' : 'missing' });
  const busy = ['busy', 'cancelling'].includes(state.status);
  const act = useCallback(async action => {
    if (action === 'install') setState({ status: 'busy', percent: 0 });
    if (action === 'cancel') setState({ status: 'cancelling' });
    try {
      const result = await manage(action);
      if (action !== 'cancel') setState(result);
    } catch {
      setState({ status: 'failed' });
    }
  }, [manage]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      manage('status').then(result => {
        if (!active) return;
        setState(last => last.status === 'cancelling' && result.status === 'busy' ? last : result);
      }).catch(() => { if (active) setState({ status: 'failed' }); });
    };
    if (!busy) return;
    const timer = setInterval(refresh, 750);
    return () => { active = false; clearInterval(timer); };
  }, [busy, manage]);

  useEffect(() => {
    if (!installed) act('status');
  }, [act, installed]);

  return (
    <div className="provider-connection-card local-reader-install">
      <strong>Qwen3-VL 4B · 无需 API Key</strong>
      <p role="status" aria-live="polite">
        {busy
          ? state.status === 'cancelling' ? '正在停止下载…'
            : state.percent === 99 ? '正在校验阅读包…' : '正在准备本机阅读包 ' + state.percent + '%'
          : notices[state.status] || notices.failed}
      </p>
      <small>从 Hugging Face 下载 Qwen 模型，从 GitHub 下载 llama.cpp。校验通过后才会启用试读。</small>
      {busy && <progress aria-label="阅读包下载" max="100" value={state.percent || 0} />}
      {!installed && (
        <button type="button" className="provider-connection-test-button"
          disabled={state.status === 'cancelling'}
          onClick={() => act(busy ? 'cancel' : 'install')}>
          {busy ? '取消下载' : '下载本机阅读包'}
        </button>
      )}
    </div>
  );
}
