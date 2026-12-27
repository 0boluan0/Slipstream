import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PencilSimpleLine } from '../phosphorIcons';

const notices = {
  installed: '已安装。下方试读将检查文件、公式和选词解释。',
  missing: '约 3 GB。请预留至少 3.5 GB，安装后可离线阅读。',
  cancelled: '下载已取消，临时文件已清除。',
  space: '可用空间不足。请留出至少 3.5 GB 再试。',
  integrity: '未能核对文件，已停止安装。请检查阅读包和下载来源。',
  failed: '下载未完成。请检查 GitHub 和 Hugging Face 的连接后重试。',
  'other-transfer': '另一个阅读包正在下载。完成后再试。',
};

const handwritingNotices = {
  ...notices,
  installed: '截图时按 2 读一条手写公式，按 3 读手写图文。粘贴图片也可选择这两种模式。',
  missing: '可选下载约 1.82 GB。请预留至少 2.1 GB。',
  space: '空间不足，请预留至少 2.1 GB 再试。',
  failed: '手写包下载未完成。请检查 Hugging Face 的连接后重试。',
  'requires-reader': '请先安装本机阅读包，再添加手写识别。',
};

export default function LocalReaderInstall({ installed, manage, handwriting = false, imageEnabled }) {
  const [state, setState] = useState({ status: installed ? 'installed' : 'missing' });
  const pack = handwriting ? '手写识别包' : '本机阅读包';
  const copy = handwriting ? handwritingNotices : notices;
  const sequence = useRef(0);
  const request = useCallback(action => manage(handwriting ? 'handwriting-' + action : action), [manage, handwriting]);
  const busy = ['busy', 'cancelling'].includes(state.status);
  const act = useCallback(async action => {
    const ticket = action === 'cancel' ? sequence.current : ++sequence.current;
    if (action === 'install') setState({ status: 'busy', percent: 0 });
    if (action === 'cancel') setState({ status: 'cancelling' });
    try {
      const result = await request(action);
      if (action !== 'cancel' && sequence.current === ticket) setState(result);
    } catch {
      if (sequence.current === ticket) setState({ status: 'failed' });
    }
  }, [request]);

  useEffect(() => {
    let active = true;
    const refresh = () => {
      request('status').then(result => {
        if (!active) return;
        setState(last => !['busy', 'cancelling'].includes(last.status)
          || (last.status === 'cancelling' && result.status === 'busy') ? last : result);
      }).catch(() => { if (active) setState({ status: 'failed' }); });
    };
    if (!busy) return;
    const timer = setInterval(refresh, 750);
    return () => { active = false; clearInterval(timer); };
  }, [busy, request]);

  useEffect(() => {
    if (!installed) act('status');
  }, [act, installed]);

  return (
    <div className="provider-connection-card local-reader-install" data-handwriting={handwriting || undefined}
      id={handwriting ? 'handwriting-settings' : undefined} tabIndex={handwriting ? -1 : undefined}
      role={handwriting ? 'group' : undefined} aria-label={handwriting ? '手写识别' : undefined}>
      {handwriting ? <strong><PencilSimpleLine size={18} aria-hidden="true" />手写识别
        <span>{installed ? '已安装' : '可选'}</span></strong> : <strong>Qwen3-VL 4B · 无需 API Key</strong>}
      <p role="status" aria-live="polite">
        {busy
          ? state.status === 'cancelling' ? '正在停止下载…'
            : state.percent === 99 ? '正在校验' + pack + '…' : '正在准备' + pack + ' ' + state.percent + '%'
          : handwriting && installed && !imageEnabled ? '先在下方启用图片阅读，随后就可以框选手写原稿。'
            : copy[state.status] || copy.failed}
      </p>
      {handwriting ? <small>{installed
        ? 'PaddleOCR-VL 1.6 在本机转写。请先核对笔迹，尤其是上下标和分母。'
        : '从 Hugging Face 下载 PaddleOCR-VL 1.6。在本机转写，核对原图后再读。'}</small>
        : <small>从 Hugging Face 下载 Qwen 模型，从 GitHub 下载 llama.cpp。校验通过后才会启用试读。</small>}
      {busy && <progress aria-label={pack + '下载'} max="100" value={state.percent || 0} />}
      {!installed && (
        <button type="button" className="provider-connection-test-button"
          disabled={state.status === 'cancelling'}
          onClick={() => act(busy ? 'cancel' : 'install')}>
          {busy ? '取消下载' : '下载' + pack}
        </button>
      )}
    </div>
  );
}
