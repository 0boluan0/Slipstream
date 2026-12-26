import React, { memo } from 'react';
import { BookOpen } from '../phosphorIcons';
import { ScanIcon } from './ReadingIcons';
import { CaptureKeys } from './ReadingShortcuts';
import HelpTip from './HelpTip';

// An illustration of the actual gesture. Keep the guide and every line of
// the drawing out of the accessibility tree and out of the reading request.
const CaptureExample = memo(function CaptureExample() {
  return (
    <svg className="capture-example" aria-hidden="true" viewBox="0 0 356 150" fill="none">
      <defs>
        <linearGradient id="selection-current">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".32" stopColor="#a1e8ff" />
          <stop offset=".66" stopColor="#e1faff" />
          <stop offset="1" stopColor="#68f1ff" />
        </linearGradient>
        <linearGradient id="selection-paper" x2=".45" y2="1">
          <stop stopColor="#fff" />
          <stop offset="1" stopColor="#d2e5ff" />
        </linearGradient>
      </defs>
      <g stroke="url(#selection-current)" strokeWidth=".8">
        {Array.from({ length: 20 }, (_, i) => (
          <path key={i} opacity={.67 - i * .025}
            d={`M0 ${156 - i} C 102 ${178 - 4 * i} 111 ${16 + 5 * i} 201 ${55 + 2 * i} S 285 ${99 - 5 * i} 395 ${-24 - 2 * i}`} />
        ))}
      </g>
      <g transform="translate(166 31) rotate(-7 70 44)">
        <rect x="4" y="6" width="140" height="88" rx="11" fill="#002163" opacity=".14" />
        <rect width="140" height="88" rx="11" fill="url(#selection-paper)" stroke="white" />
        <path d="M17 15h61M87 15h33M17 73h36M61 73h25" stroke="#a7bfe1" strokeWidth="4" strokeLinecap="round" opacity=".73" />
        <rect className="example-highlight" x="16" y="27" width="108" height="33" rx="2" fill="#b8daff" />
        <text x="70" y="50" textAnchor="middle" fontFamily="Georgia, serif" fontSize="22" fontStyle="italic" fill="#144694">f (x) = x²</text>
        <g stroke="#1564f1" fill="white" strokeWidth="1.45">
          <rect x="16" y="27" width="108" height="33" rx="2" fill="none" />
          <rect x="13" y="24" width="6" height="6" rx="1.2" />
          <rect x="121" y="24" width="6" height="6" rx="1.2" />
          <rect x="13" y="57" width="6" height="6" rx="1.2" />
          <rect x="121" y="57" width="6" height="6" rx="1.2" />
        </g>
        <path className="example-pointer" d="M121 52l26 14-11 3 5 11-6 3-5-11-8 8Z"
          strokeWidth="2.5" stroke="white" fill="#1655d2" strokeLinejoin="round" />
      </g>
    </svg>
  );
});

export function ReadingHeading({ returnCount, onReturn, platform, basic }) {
  return (
    <div className="reading-heading">
      <div className="reading-heading-line">
        <h1>卡住哪一块，就划哪一块</h1>
        {returnCount > 0 && (
          <button type="button" className="reading-return"
            title={`显示最近的阅读卡片 · ${platform === 'darwin' ? '⇧⌘R' : 'Ctrl+Shift+R'}`}
            onClick={onReturn}>
            <BookOpen size={15} />回到阅读{returnCount > 1 && `（${returnCount} 张）`}
          </button>
        )}
      </div>
      <p>{basic ? '选几行英文，在原文旁看中文。' : '看中文译文，选中不懂的地方接着问。'}</p>
    </div>
  );
}

export function ReadingCapture({ onCapture, shortcut, platform, image, allowImage }) {
  return (
    <div className="reading-capture-entry">
      <button type="button" className="reading-capture-primary" onClick={onCapture}>
        <span className="capture-action-name"><ScanIcon /><strong>截图阅读</strong></span>
        <small>拖框选中，松开看中文</small>
        {shortcut ? <CaptureKeys shortcut={shortcut} platform={platform} /> : <small>点击截图</small>}
        <CaptureExample />
      </button>
      <HelpTip label="截图阅读的操作步骤">
        在变暗的屏幕上拖出亮框，松开看中文。按住 Shift 放大细节，按 Esc 取消。
        {platform === 'darwin' && '首次截图需要屏幕录制权限。'}
        {platform === 'darwin' && !allowImage && '粘贴文字无需授权屏幕录制。'}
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
