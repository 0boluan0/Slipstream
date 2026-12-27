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
  missing: '可选下载约 1.82 GB。请预留至少 2.1 GB。',
  space: '空间不足，请预留至少 2.1 GB 再试。',
  failed: '手写包下载未完成。请检查 Hugging Face 的连接后重试。',
  'requires-reader': '请先安装本机阅读包，再添加手写识别。',
};

const formulaNotices = {
  ...handwritingNotices,
  missing: '另下载 1.44 GB，需预留 1.7 GB 空间。',
  space: '空间不足，请预留至少 1.7 GB 再试。',
  failed: '增强包下载未完成。可以继续用现有手写包。',
  'requires-handwriting': '请先安装手写识别包。',
};

function PackDownload({ installed, manage, pack, copy, prefix = '', children }) {
  const [state, setState] = useState({ status: installed ? 'installed' : 'missing' });
  const sequence = useRef(0);
  const request = useCallback(action => manage(prefix + action), [manage, prefix]);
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
    <>
      <p role="status" aria-live="polite">
        {busy
          ? state.status === 'cancelling' ? '正在停止下载…'
            : state.percent === 99 ? '正在校验' + pack + '…' : '正在准备' + pack + ' ' + state.percent + '%'
          : copy[state.status] || copy.failed}
      </p>
      {children}
      {busy && <progress aria-label={pack + '下载'} max="100" value={state.percent || 0} />}
      {!installed && (
        <button type="button" className="provider-connection-test-button"
          disabled={state.status === 'cancelling'}
          onClick={() => act(busy ? 'cancel' : 'install')}>
          {busy ? '取消下载' : '下载' + pack}
        </button>
      )}
    </>
  );
}

function HandwritingOptions({ imageEnabled, formulaInstalled, manage }) {
  return (
    <>
      <p>{imageEnabled ? '截图或选图时，按数字键选择内容。' : '先在下方启用图片阅读，随后就可以框选手写原稿。'}</p>
      <dl className="ink-modes">
        <dt><kbd>2</kbd>手写公式</dt><dd>{formulaInstalled ? 'GLM-OCR' : 'PaddleOCR-VL 1.6'}</dd>
        <dt><kbd>3</kbd>手写图文</dt><dd>PaddleOCR-VL 1.6</dd>
      </dl>
      {formulaInstalled
        ? <small>点「再认一稿」，用原手写包核对公式。即使两稿相同，也请对照原图检查上下标和分母。</small>
        : <>
            <small>在本机转写。请对照原图检查上下标和分母。</small>
            <div className="ink-extra">
              <strong>手写公式增强<span>可选</span></strong>
              <p>用 GLM-OCR 先读单条公式，再按需用原手写包对照。手写图文不变。</p>
              <PackDownload manage={manage} prefix="formula-" pack="公式增强包" copy={formulaNotices} />
            </div>
          </>}
    </>
  );
}

export default function LocalReaderInstall({ installed, manage, handwriting = false, imageEnabled, formulaInstalled }) {
  if (!handwriting) return (
    <div className="provider-connection-card local-reader-install">
      <strong>Qwen3-VL 4B · 无需 API Key</strong>
      <PackDownload installed={installed} manage={manage} pack="本机阅读包" copy={notices}>
        <small>从 Hugging Face 下载 Qwen 模型，从 GitHub 下载 llama.cpp。校验通过后才会启用试读。</small>
      </PackDownload>
    </div>
  );
  return (
    <div className="provider-connection-card local-reader-install" data-handwriting
      id="handwriting-settings" tabIndex={-1} role="group" aria-label="手写识别">
      <strong><PencilSimpleLine size={18} aria-hidden="true" />手写识别
        <span>{installed ? '本机已安装' : '可选'}</span></strong>
      {installed ? <HandwritingOptions imageEnabled={imageEnabled} formulaInstalled={formulaInstalled} manage={manage} />
        : <PackDownload manage={manage} pack="手写识别包" prefix="handwriting-" copy={handwritingNotices}>
            <small>从 Hugging Face 下载 PaddleOCR-VL 1.6。在本机转写，核对原图后再读。</small>
          </PackDownload>}
    </div>
  );
}
