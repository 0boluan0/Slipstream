import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { centerImage, imageFocus, startCrop, trackCrop, zoomFactors } from '../../shared/image-selection.mjs';
import { PencilSimpleLine, TextAa, X } from '../phosphorIcons';
// Keep the optional dialog and its styles in the same on-demand resource.
import imageReviewCss from './ReadingImageReview.css?inline';

const failures = {
  'reading-image-too-large': '选区太大。请只框出需要阅读的几行。',
  'reading-destination-changed': '处理方式已更改。请关闭预览，确认当前服务后重新选择图片。',
  'reading-card-limit': '请先关闭几张不用的阅读卡片。',
  'reading-busy': '还有其他操作正在进行，请稍后重试。',
  'reading-capture-pending': '请先完成屏幕框选或按 Esc 取消。',
  'reading-invalid-image': '图片没有读出。请换一张 PNG、JPEG 或 WebP 图片。',
  'handwriting-unavailable': '手写包不可用。请检查本机阅读设置，或选择常规阅读。',
};

const modes = [
  { id: '', label: '常规', Icon: TextAa },
  { id: 'formula', label: '手写公式' },
  { id: 'note', label: '手写图文', Icon: PencilSimpleLine },
];

function OriginalType({ selected, choose, disabled }) {
  return (
    <div className="original-type" role="radiogroup" aria-label="原稿类型">
      {modes.map(({ id, label, Icon }) => (
        <label key={id}>
          <input type="radio" name="original-type" disabled={disabled} value={id}
            checked={id === selected} onChange={() => choose(id)} />
          {Icon ? <Icon size={16} aria-hidden="true" /> : <i aria-hidden="true">ƒ</i>}
          {label}
        </label>
      ))}
    </div>
  );
}

function destinationText({ location, providerLabel }, selected) {
  const subject = selected ? '选区' : '整张图片';
  if (location === 'local') return providerLabel === 'Ollama'
    ? `${subject}由本机的 Ollama 处理。` : `${subject}和提问只在这台 Mac 上处理。`;
  if (location === 'local-loopback') return `${subject}会交给本机兼容服务。该服务可能联网或收费。`;
  if (location === 'online') return `确认后将${subject}发给 ${providerLabel}，可能产生费用。`;
  return '处理位置尚未确认。请关闭预览，检查阅读服务设置。';
}

function paintImage(canvas, image, enlarged) {
  const { width, height } = image;
  // Keep one bounded display buffer. The submitted crop always comes from
  // the source bitmap, regardless of the display resolution or zoom.
  const scale = Math.min(1, (enlarged ? 4096 : 1700) / Math.max(width, height),
    Math.sqrt(4_000_000 / (width * height)));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  if (enlarged && canvas.width >= w && canvas.height >= h) return;
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(image, 0, 0, w, h);
}

export default function ReadingImageReview({ file, disclosure, open, close, handwriting }) {
  const dialog = useRef(null), preview = useRef(null), bitmap = useRef(null), drag = useRef(null);
  const viewport = useRef(null), focusPoint = useRef(null);
  const [zoom, setZoom] = useState(0);
  const [size, setSize] = useState(null);
  const [region, setRegion] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [missed, setMissed] = useState(false);
  const [kind, setKind] = useState('');
  const canChoose = handwriting && disclosure.location === 'local';
  const mode = canChoose ? kind : '';
  const hasDestination = ['local', 'local-loopback', 'online'].includes(disclosure.location);

  useLayoutEffect(() => {
    const element = dialog.current;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('reading-invalid-image');
      if (file.size > 32 * 1024 * 1024) throw new Error('reading-image-too-large');
      const image = await createImageBitmap(file);
      if (cancelled) { image.close(); return; }
      const { width, height } = image;
      if (!width || !height || width * height > 24_000_000) {
        image.close();
        throw new Error('reading-image-too-large');
      }
      bitmap.current = image;
      paintImage(preview.current, image, false);
      setSize({ width, height });
    }
    load().catch(e => {
      if (!cancelled) setError(e.message === 'reading-image-too-large'
        ? '图片太大。请先截取需要的几行再粘贴。' : failures['reading-invalid-image']);
    });
    return () => { cancelled = true; bitmap.current?.close(); bitmap.current = null; };
  }, [file]);

  function magnify(index) {
    if (!size || busy || drag.current || index < 0 || index >= zoomFactors.length || index === zoom) return;
    focusPoint.current = imageFocus(viewport.current, preview.current, size, region);
    setZoom(index);
  }
  useLayoutEffect(() => {
    if (!focusPoint.current) return;
    if (zoom) paintImage(preview.current, bitmap.current, true);
    centerImage(viewport.current, preview.current, focusPoint.current);
    focusPoint.current = null;
  }, [zoom]);

  function handleKeys(e) {
    e.stopPropagation();
    if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') magnify(zoom + 1);
    else if (e.key === '-') magnify(zoom - 1);
    else if (e.key === '0') magnify(0);
    else return;
    e.preventDefault();
  }

  function start(e) {
    if (busy || drag.current || !size) return;
    drag.current = startCrop(e, viewport.current, preview.current);
    if (!drag.current) return;
    setDragging(true);
    setRegion(null);
  }
  function cancelDrag(e) {
    if (drag.current?.pointerId !== e.pointerId) return;
    drag.current = null;
    setRegion(null);
    setDragging(false);
    setMissed(true);
    setError('还没选好。请拖动框出要读的内容。');
  }
  function track(e) {
    if (drag.current?.pointerId !== e.pointerId) return;
    const next = trackCrop(e, drag.current, viewport.current, preview.current, size);
    setRegion(next);
    if (e.type === 'pointerup') {
      if (!next || next.width < 6 || next.height < 6) return cancelDrag(e);
      drag.current = null;
      setError('');
      setMissed(false);
      setDragging(false);
    }
  }

  async function submit() {
    if (busy || dragging || missed || !size || !hasDestination || !bitmap.current) return;
    setBusy(true);
    const { x, y, width, height } = region || { x: 0, y: 0, ...size };
    try {
      if (width > 8192 || height > 8192 || width * height > 12_000_000) throw new Error('reading-image-too-large');
      // Export the selected pixels only. No file name, metadata, path or
      // unselected pixels cross IPC, even for an online image model.
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(bitmap.current, x, y, width, height, 0, 0, width, height);
      const result = await open(canvas.toDataURL('image/png'), mode);
      if (result?.pinned) { close(); return; }
      throw new Error(result?.errorCode);
    } catch (e) {
      setError(failures[e.message] || '图片没有打开。选区已保留，请重试。');
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="image-review" aria-modal="true" aria-labelledby="image-review-title"
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}
      aria-describedby="image-review-intro image-destination" onKeyDown={handleKeys}>
      <style>{imageReviewCss}</style>
      <header>
        <div>
          <h2 id="image-review-title">框选要读的部分</h2>
          <p id="image-review-intro">{zoom ? '滚动查看，拖动框选。放大只改变预览。'
            : mode === 'formula' ? '只框一条公式，留全上下标、根号和分母。'
              : mode === 'note' ? '框几行笔记，保留紧挨着公式的条件。'
                : '框几行或保留整图。确认前只在本机预览。'}</p>
        </div>
        <button type="button" className="image-dismiss" aria-label="关闭图片预览" disabled={busy} onClick={close}><X size={18} /></button>
      </header>
      <div ref={viewport} className="image-stage" hidden={!size}
        style={size && { '--iw': size.width + 'px', '--aspect': size.width / size.height, '--zoom': zoomFactors[zoom] }}
        tabIndex={zoom ? 0 : -1} role="group" aria-label="图片预览，放大后可用方向键滚动"
        onPointerDown={start} onPointerMove={track} onPointerUp={track}
        onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag}>
        <div className="image-surface">
          <canvas ref={preview} aria-label="图片预览，拖动可框选局部" />
          {region && <div className="image-crop" style={{
            left: region.x / size.width * 100 + '%', top: region.y / size.height * 100 + '%',
            width: region.width / size.width * 100 + '%', height: region.height / size.height * 100 + '%',
          }} />}
        </div>
      </div>
      {size && <div className="image-controls">
        <div className="image-region">
          <span role="status" aria-live={dragging ? 'off' : 'polite'}>{!region && (dragging || missed) ? '等待框选' : <>
            {region ? '当前选区' : '整张图片'}<span className="image-dimensions"> · {(region || size).width} × {(region || size).height}</span>
          </>}</span>
          <button disabled={busy || dragging || (!region && !missed)}
            style={{ visibility: region || missed ? 'visible' : 'hidden' }}
            type="button" onClick={() => {
            setMissed(false); setRegion(null); setError('');
          }}>选择整图</button>
        </div>
        <div className="image-tools" role="group" aria-label="缩放预览">
          <button type="button" disabled={busy || dragging || !zoom} className="image-zoom-out"
            aria-label="缩小预览" title="缩小预览 (−)" onClick={() => magnify(zoom - 1)}>−</button>
          <button type="button" disabled={busy || dragging} className="image-zoom-fit"
            aria-label="适应窗口" title="适应窗口 (0)" aria-pressed={!zoom}
            onClick={() => magnify(0)}>{zoom ? zoomFactors[zoom] + '×' : '适应'}</button>
          <button type="button" disabled={busy || dragging || zoom === zoomFactors.length - 1} className="image-zoom-in"
            aria-label="放大预览" title="放大预览 (+)" onClick={() => magnify(zoom + 1)}>+</button>
        </div>
      </div>}
      {canChoose && <OriginalType selected={mode} disabled={busy || dragging} choose={value => {
        setKind(value);
        if (!missed && size) setError('');
      }} />}
      <p className="image-target" id="image-destination" aria-live="polite">
        {mode ? '只在本机转写，核对笔迹后再读。'
          : destinationText(disclosure, Boolean(region || dragging || missed))}
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button disabled={busy} type="button" onClick={close}>取消</button>
        <button disabled={!size || !hasDestination || busy || dragging || missed} className="image-confirm" type="button"
          aria-describedby="image-destination" onClick={submit}>
          {busy ? '正在打开…' : region || missed || dragging
            ? mode ? '转写选区' : '只读选区'
            : mode ? '转写整张图' : '读整张图'}
        </button>
      </footer>
    </dialog>
  );
}
