import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowClockwise,
  ArrowRight,
  Check,
  HardDrives,
  LockKey,
  Translate,
  WarningCircle,
} from '../phosphorIcons';
import constants from '../../shared/constants';
import { CaptureExample } from './CaptureExample';
import { ClipboardIcon, ScanIcon } from './ReadingIcons';
import { CaptureKeys } from './ReadingShortcuts';
import { useIpc } from '@renderer-ipc';
import { SETUP_MODES } from '../utils/setupReadiness.mjs';
import { describeSetupCaptureIntent } from '../utils/setupCaptureIntent.mjs';
import {
  claimSetupChoice,
  releaseSetupChoice,
  SETUP_CHOICE_ACTIONS,
  TRANSLATION_ONLY_SETUP_KEYS,
} from '../utils/setupChoiceTransaction.mjs';
import HelpTip from './HelpTip';
import './SetupGate.css';

const { LLM_BACKENDS, MODEL_IDS } = constants;

export default function SetupGate({
  settingsController,
  onConfigureFull,
  onPrepareFull,
  captureRequest = null,
  recoveryNotice = null,
  onDismissRecoveryNotice,
  settingsMenuRequest = null,
  onSettingsMenuRequestHandled,
  loading = false,
}) {
  const { platform } = useIpc();
  const shortcut = settingsController.settings?.screenshotShortcut || constants.DEFAULTS.SCREENSHOT_SHORTCUT;
  const {
    discardFailedSettings,
    retryFailedSettings,
    saveError,
    updateMultipleSettings,
  } = settingsController;
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [switchingToFull, setSwitchingToFull] = useState(false);
  const [localError, setLocalError] = useState('');
  const choiceLockRef = useRef(null);
  const recoveryNoticeRef = useRef(null);
  const recoveryNoticeFocusedRef = useRef(false);
  const recommendedCtaRef = useRef(null);
  const recommendedCtaFocusClaimedRef = useRef(false);
  const settingsMenuActionRef = useRef(null);
  const captureIntentCopy = describeSetupCaptureIntent(captureRequest);

  useEffect(() => {
    if (!recoveryNotice) {
      recoveryNoticeFocusedRef.current = false;
      return undefined;
    }
    if (recoveryNoticeFocusedRef.current) return undefined;
    let cancelled = false;
    let innerFrame = null;
    const outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        const target = recoveryNoticeRef.current;
        if (cancelled || !target) return;
        target.focus({ preventScroll: true });
        recoveryNoticeFocusedRef.current = document.activeElement === target;
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(outerFrame);
      if (innerFrame !== null) window.cancelAnimationFrame(innerFrame);
    };
  }, [recoveryNotice]);

  useEffect(() => {
    if (
      loading
      || recoveryNotice
      || saving
      || retrying
      || switchingToFull
      || recommendedCtaFocusClaimedRef.current
    ) return undefined;

    let cancelled = false;
    let innerFrame = null;
    const outerFrame = window.requestAnimationFrame(() => {
      innerFrame = window.requestAnimationFrame(() => {
        if (cancelled || document.querySelector('[aria-modal="true"]')) return;
        const target = recommendedCtaRef.current;
        if (!target || target.disabled || !target.isConnected || target.closest('[inert]')) return;
        const activeElement = document.activeElement;
        if (
          activeElement
          && activeElement !== document.body
          && activeElement !== document.documentElement
          && activeElement !== target
        ) return;
        target.focus({ preventScroll: true });
        recommendedCtaFocusClaimedRef.current = document.activeElement === target;
      });
    });
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(outerFrame);
      if (innerFrame !== null) window.cancelAnimationFrame(innerFrame);
    };
  }, [loading, recoveryNotice, retrying, saving, switchingToFull]);

  const configureFullAnalysis = useCallback(() => {
    const claim = claimSetupChoice(
      choiceLockRef,
      SETUP_CHOICE_ACTIONS.CONFIGURE_FULL,
    );
    if (!claim) return;
    setSwitchingToFull(true);
    setLocalError('');

    // A failed basic-translation transaction can contain already-confirmed
    // partial writes plus a retry that would later finish setupMode. Revoke
    // that retry before Settings becomes interactive so it cannot overwrite
    // the user's newer choice to configure full analysis.
    try {
      discardFailedSettings(TRANSLATION_ONLY_SETUP_KEYS);
      onConfigureFull();
    } catch {
      releaseSetupChoice(choiceLockRef, claim);
      setSwitchingToFull(false);
      setLocalError('暂时无法打开阅读服务设置，请重试。');
    }
  }, [discardFailedSettings, onConfigureFull]);

  const choiceBusy = saving || retrying || switchingToFull;

  useEffect(() => {
    const requestId = settingsMenuRequest?.requestId;
    if (!requestId) return;
    if (settingsMenuActionRef.current === requestId) {
      onSettingsMenuRequestHandled?.(requestId);
      return;
    }
    settingsMenuActionRef.current = requestId;
    if (!loading && !captureRequest && !recoveryNotice && !choiceBusy) {
      configureFullAnalysis();
    }
    // A capture choice, recovery notice, or setup transaction keeps ownership.
    // Command+, is a no-op in those states instead of becoming a delayed jump.
    onSettingsMenuRequestHandled?.(requestId);
  }, [
    captureRequest,
    choiceBusy,
    configureFullAnalysis,
    loading,
    onSettingsMenuRequestHandled,
    recoveryNotice,
    settingsMenuRequest,
  ]);

  if (loading) {
    return (
      <main className="setup-gate setup-gate--loading" aria-busy="true" aria-label="正在读取设置">
        <div className="setup-loading-mark" aria-hidden="true"><span className="stream-mark" /></div>
        <p>正在准备 Slipstream…</p>
      </main>
    );
  }

  const chooseTranslationOnly = async () => {
    const claim = claimSetupChoice(
      choiceLockRef,
      SETUP_CHOICE_ACTIONS.SAVE_TRANSLATION_ONLY,
    );
    if (!claim) return;
    setSaving(true);
    setLocalError('');
    try {
      await updateMultipleSettings({
        setupMode: SETUP_MODES.TRANSLATION_ONLY,
        activeBackend: LLM_BACKENDS.FREE_TRANSLATE,
        activeModel: MODEL_IDS[LLM_BACKENDS.FREE_TRANSLATE][0],
        languageHint: 'en',
      });
    } catch {
      setLocalError('暂时无法保存选择，请重试。');
    } finally {
      releaseSetupChoice(choiceLockRef, claim);
      setSaving(false);
    }
  };

  const retrySave = async () => {
    const claim = claimSetupChoice(
      choiceLockRef,
      SETUP_CHOICE_ACTIONS.RETRY_TRANSLATION_ONLY,
    );
    if (!claim) return;
    setRetrying(true);
    setLocalError('');
    try {
      await retryFailedSettings();
    } catch {
      setLocalError('仍然无法保存选择，请检查磁盘状态后再次重试。');
    } finally {
      releaseSetupChoice(choiceLockRef, claim);
      setRetrying(false);
    }
  };

  return (
    <main className="setup-gate">
      <div className="setup-window-header">
        <span className="stream-mark" aria-hidden="true" />Slipstream
        <span className="setup-eyebrow">首次使用</span>
      </div>
      <section className="setup-card" aria-labelledby="setup-title">
        <header className="setup-header">
          <h1 id="setup-title">框选屏幕上的英文，看中文和讲解</h1>
          <HelpTip label="首次使用说明">{platform === 'win32'
            ? '配置支持图片的服务，框选词句、公式和必要说明，看懂后继续读。'
            : '框选词句、公式和必要说明，读中文、查概念，再继续读。'}</HelpTip>
        </header>

        {recoveryNotice && (
          <div
            ref={recoveryNoticeRef}
            className="setup-recovery-notice"
            role="status"
            aria-live="polite"
            tabIndex={-1}
          >
            <span className="setup-recovery-notice__icon" aria-hidden="true">
              <HardDrives size={20} weight="fill" />
            </span>
            <span className="setup-recovery-notice__copy">
              <strong>已使用全新本机设置恢复</strong>
              <small>
                {recoveryNotice.backupCreated
                  ? `原设置文件已在本机归档为“${recoveryNotice.backupFileName}”。`
                  : '本次恢复没有创建归档文件。'}
                之前的设置、API Key 和已保存术语不会自动恢复。
              </small>
            </span>
            {onDismissRecoveryNotice && (
              <button type="button" onClick={onDismissRecoveryNotice}>知道了</button>
            )}
          </div>
        )}

        {captureIntentCopy && (
          <div
            className={`setup-capture-intent is-${captureIntentCopy.tone}`}
            role={captureIntentCopy.tone === 'warning' ? 'alert' : 'status'}
            aria-live={captureIntentCopy.tone === 'warning' ? 'assertive' : 'polite'}
          >
            <span className="setup-capture-intent__icon" aria-hidden="true">
              {captureRequest.kind === 'screenshot'
                ? <ScanIcon size={20} />
                : captureRequest.kind === 'clipboard-error'
                  ? <WarningCircle size={20} weight="fill" />
                  : <ClipboardIcon size={20} />}
            </span>
            <span>
              <strong>{captureIntentCopy.title}</strong>
              <small>{captureIntentCopy.detail}</small>
            </span>
          </div>
        )}

        {!recoveryNotice && !captureIntentCopy && (
          <figure className="setup-walkthrough">
            <figcaption>截图阅读示例。框住英文单词 eigenvector，看到中文“特征向量”。</figcaption>
            <ol>
              <li><span aria-hidden="true">1</span>{settingsController.shortcutStatus?.screenshot?.registered === false
                ? '在首页点「截图阅读」'
                : <>按 <CaptureKeys shortcut={shortcut} platform={platform} /></>}</li>
              <li><span aria-hidden="true">2</span>框住没读懂的几行</li>
              <li><span aria-hidden="true">3</span>松开看中文，按 Esc 返回</li>
            </ol>
            <CaptureExample />
          </figure>
        )}

        <div className="setup-choice-grid">
          <article className="setup-choice setup-choice--recommended">
            <div className="setup-choice-icon" aria-hidden="true"><Check size={22} weight="bold" /></div>
            <h2>专业阅读 <HelpTip label="专业阅读功能说明">
              对照原文与公式。划英文可查词，中英文都能提问。
            </HelpTip><span className="setup-choice-badge">推荐</span></h2>
            <div className="setup-requirements" role="note">
              {settingsController.settings?.localReaderSupported
                ? settingsController.settings.hasLocalReader ? '这台 Mac 已装好本机阅读包，可离线试读。' : '下载约 3 GB 的阅读包，离线看翻译和讲解。'
                : '本机使用需安装 Ollama 和支持图片的模型。'}
              也可用 API Key 连接在线服务，按用量收费。
            </div>
            <button
              ref={recommendedCtaRef}
              type="button"
              className="setup-primary"
              disabled={choiceBusy}
              onPointerEnter={onPrepareFull}
              onClick={configureFullAnalysis}
            >
              配置阅读服务 <ArrowRight size={17} />
            </button>
          </article>

          <article className="setup-choice setup-choice--basic">
            <div className="setup-choice-icon" aria-hidden="true"><Translate size={22} /></div>
            <h2>只用基础翻译 <HelpTip label="基础翻译功能说明">
              基础模式下选词会显示翻译。需要概念解释时，请在专业阅读里配置模型。
            </HelpTip></h2>
            <div className="setup-requirements">无需 API Key，在线翻译和查词。需要讲解和追问时，可在设置里启用专业阅读。</div>
            <button
              type="button"
              className="setup-secondary"
              disabled={choiceBusy}
              onClick={chooseTranslationOnly}
            >
              {saving ? '正在保存…' : '先用基础翻译'}
            </button>
          </article>
        </div>

        {(localError || saveError) && (
          <div className="setup-error" role="alert">
            <span>
              <strong>选择尚未保存</strong>
              {localError || '你的选择仍保留在当前页面，可以直接重试。'}
            </span>
            <button type="button" onClick={retrySave} disabled={choiceBusy} aria-busy={retrying}>
              <ArrowClockwise size={15} weight="bold" />
              {retrying ? '正在重新保存…' : '重试保存'}
            </button>
          </div>
        )}

        <footer className="setup-privacy">
          <LockKey size={15} />
          <span>基础翻译会把文字发给 Google 或 MyMemory。剪贴板自动检测默认关闭。</span>
        </footer>
      </section>
    </main>
  );
}
