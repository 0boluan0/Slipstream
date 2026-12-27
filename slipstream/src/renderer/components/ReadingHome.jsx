import React, { useEffect, useState } from 'react';
import { takeReadingImage } from '../utils/readingTransfer.mjs';
import { BookOpen } from '../phosphorIcons';
import { CaptureExample } from './CaptureExample';
import { PictureIcon, ScanIcon } from './ReadingIcons';
import { CaptureKeys } from './ReadingShortcuts';
import HelpTip from './HelpTip';

// Keep the textarea mounted. A preview can be cancelled without losing a
// draft or selection. Refusing a drop must never offer to retry the last read.
export function ReadingSurface({ start, allowImage, textOnly, onFile, children }) {
  const [over, setOver] = useState(false);
  const [hint, setHint] = useState('');
  const clearHint = () => setHint('');
  const accept = event => {
    setOver(false);
    const transfer = takeReadingImage(event, { enabled: allowImage, textOnly: start && textOnly });
    if (!transfer) return;
    setHint(transfer.hint || '');
    if (transfer.file) onFile(transfer.file);
  };
  useEffect(() => {
    if (!over) return;
    const clear = () => setOver(false);
    const events = ['blur', 'drop', 'dragend'];
    for (const event of events) window.addEventListener(event, clear);
    return () => { for (const event of events) window.removeEventListener(event, clear); };
  }, [over]);
  return (
    <section className={`capture-card${start ? ' reading-start' : ''}`}
      onPaste={accept} onDrop={accept}
      onInputCapture={hint ? clearHint : undefined}
      onClickCapture={hint ? clearHint : undefined}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        if (allowImage) {
          event.dataTransfer.dropEffect = 'copy';
          setOver(true);
        }
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setOver(false);
      }}>
      {start && hint && <p className="reading-file-hint" role="status">{hint}</p>}
      {children}
      {start && allowImage && over && (
        <div role="status" className="reading-drop">
          <PictureIcon />
          <strong>松开预览图片</strong>
          <span>先框选要读的部分，确认后再读。</span>
        </div>
      )}
    </section>
  );
}

export function ReturnToReading({ count, onReturn, platform }) {
  if (!count) return null;
  const key = platform === 'darwin' ? '⇧⌘R' : 'Ctrl+Shift+R';
  return (
    <button type="button" className="reading-return" title={`显示最近的阅读卡片 · ${key}`} onClick={onReturn}>
      <BookOpen size={16} />
      <span>回到阅读{count > 1 && `（${count} 张）`}</span>
      <kbd>{key}</kbd>
    </button>
  );
}

export function ReadingCapture({ onCapture, shortcut, platform, image, allowImage, basic, handwriting, macSelection }) {
  return (
    <div className="reading-capture-entry" data-ink={handwriting || undefined}>
      <h1 aria-label="截图阅读">
        <button type="button" className="reading-capture-primary" onClick={() => onCapture('regular')}>
          <span className="capture-copy">
            <span className="capture-action-name"><ScanIcon /><strong>截图阅读</strong></span>
            <small className="capture-intro">框住几行，松开看中文。<br />{basic ? '选中原文可以查词。' : '选中译文还能接着问。'}</small>
            {shortcut ? <CaptureKeys shortcut={shortcut} platform={platform} /> : <small>点击截图</small>}
          </span>
          <CaptureExample handwriting={handwriting} />
        </button>
      </h1>
      {handwriting && (
        <div className="ink-entries" role="group" aria-label="框选手写内容">
          <button type="button" className="ink-formula" title="只框一条完整的式子，留出上下标"
            aria-description="只框一条完整的式子，留出上下标" onClick={() => onCapture('formula')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M7 9.5h9m-.2-4C14 2 11 4 10.7 8L10 15c-.4 5-3.3 5.5-5 3m10-5 5 6m0-6-5 6" />
            </svg>
            手写公式
          </button>
          <button type="button" className="ink-note" title="把式子和旁边的说明一起框进来"
            aria-description="把式子和旁边的说明一起框进来" onClick={() => onCapture('note')}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
              <path d="m3.5 15 1-4L13 2.5a1.8 1.8 0 0 1 2.5 0L17 4a1.8 1.8 0 0 1 0 2.5L8 15l-4.5 1zM11.5 4.5l4 4M3 20c4-4 9 3.3 13 .3 1.3-1 2.8-2.6 5-1" />
            </svg>
            手写图文
          </button>
        </div>
      )}
      <HelpTip label="截图阅读的操作步骤">
        在变暗的屏幕上拖出亮框，松开看中文。按住 Shift 放大细节，按 Esc 取消。
        {handwriting && '圈手写前，按 2 读一条公式，按 3 读几行图文。'}
        {platform === 'darwin' && '首次截图需要屏幕录制权限。'}
        {platform === 'darwin' && !allowImage && '粘贴文字无需授权屏幕录制。'}
        {macSelection && '在支持的应用中，也可选中文字，右键点「服务」→「用 Slipstream 阅读所选文字」。'}
        {allowImage && (platform === 'darwin'
          ? '也可按 ⌃⇧⌘4 框选，回到这里粘贴截图或点击读取。无需授权屏幕录制。'
          : '也可粘贴截图或选择图片，先预览再确认。')}
        {!image && (platform === 'win32' ? '在设置中配置支持图片的服务，并完成试读后启用。' : '截图先在本机识字。')}
      </HelpTip>
    </div>
  );
}

export function ReadingComposer({ children, methods, submit, hasText, countLabel, blocked, onLoadExample,
  demo, allowImage, macSelection }) {
  return (
    <div className="reading-composer">
      <div className="composer-tools">
        <label htmlFor="reading-input">{allowImage ? '粘贴文字或截图' : '粘贴英文'}</label>
        {!hasText ? (
          <div className="capture-sample" role="note">
            <button type="button" onClick={onLoadExample}>载入示例</button>
            <HelpTip label="阅读示例说明">
              自拟短文，讲特征向量与特征值，含公式。{demo
                ? '点击“开始阅读”查看固定回复。' : '点击“开始阅读”才会处理。'}
            </HelpTip>
          </div>
        ) : <small className={blocked ? 'is-over-limit' : ''} aria-hidden="true">{countLabel}</small>}
      </div>
      <div className="reading-input-box">
        {children}
        <div className="reading-input-actions">{methods}{submit}</div>
      </div>
      {macSelection && !hasText && (
        <p className="reading-service-tip">在其他应用选中英文，也可右键点「服务」。
          <HelpTip label="如何用 Mac 服务读所选文字">
            在支持的应用中选中英文，右键点「服务」→「用 Slipstream 阅读所选文字」。也可以在应用菜单里找「服务」。
          </HelpTip>
        </p>
      )}
    </div>
  );
}
