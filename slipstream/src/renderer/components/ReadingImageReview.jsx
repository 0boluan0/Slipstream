import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { cropPixels } from '../../shared/image-selection.mjs';
import { X } from '../phosphorIcons';
// Keep the optional dialog and its styles in the same on-demand resource.
import imageReviewCss from './ReadingImageReview.css?inline';

const failures = {
  'reading-image-too-large': '选区太大。请只框出需要阅读的几行。',
  'reading-destination-changed': '处理方式已更改。请关闭预览，确认当前服务后重新选择图片。',
  'reading-card-limit': '请先关闭几张不用的阅读卡片。',
  'reading-busy': '还有其他操作正在进行，请稍后重试。',
  'reading-capture-pending': '请先完成屏幕框选或按 Esc 取消。',
  'reading-invalid-image': '图片没有读出。请换一张 PNG、JPEG 或 WebP 图片。',
};

export default function ReadingImageReview({ file, description, open, close }) {
  const dialog = useRef(null), preview = useRef(null), bitmap = useRef(null), drag = useRef(null);
  const [size, setSize] = useState(null);
  const [region, setRegion] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [missed, setMissed] = useState(false);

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
      const scale = Math.min(1, 1700 / Math.max(width, height));
      const canvas = preview.current;
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      setSize({ width, height });
    }
    load().catch(e => {
      if (!cancelled) setError(e.message === 'reading-image-too-large'
        ? '图片太大。请先截取需要的几行再粘贴。' : failures['reading-invalid-image']);
    });
    return () => { cancelled = true; bitmap.current?.close(); bitmap.current = null; };
  }, [file]);

  function start(e) {
    if (busy || !size || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    setDragging(true);
    setRegion(null);
    setError('');
  }
  function cancelDrag(e) {
    if (drag.current?.pointerId !== e.pointerId) return;
    drag.current = null;
    setRegion(null);
    setDragging(false);
    setMissed(true);
    setError('还没有选中内容。请重新拖动框选，或明确选择整图。');
  }
  function track(e) {
    if (drag.current?.pointerId !== e.pointerId) return;
    const next = cropPixels(drag.current, { x: e.clientX, y: e.clientY }, preview.current.getBoundingClientRect(), size);
    setRegion(next);
    if (e.type === 'pointerup') {
      if (!next || next.width < 6 || next.height < 6
        || Math.abs(e.clientX - drag.current.x) < 3 || Math.abs(e.clientY - drag.current.y) < 3) return cancelDrag(e);
      drag.current = null;
      setMissed(false);
      setDragging(false);
    }
  }

  async function submit() {
    if (busy || dragging || missed || !bitmap.current) return;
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
      const result = await open(canvas.toDataURL('image/png'));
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
      onKeyDown={e => e.stopPropagation()}>
      <style>{imageReviewCss}</style>
      <header>
        <div>
          <h2 id="image-review-title">选择要读的部分</h2>
          <p>拖动框选几行，或直接读这张小图。确认前只在本机预览。</p>
        </div>
        <button type="button" className="image-dismiss" aria-label="关闭图片预览" disabled={busy} onClick={close}><X size={18} /></button>
      </header>
      <div className="image-stage" hidden={!size}>
        <div className="image-surface">
          <canvas ref={preview} aria-label="图片预览，拖动可框选局部" onPointerDown={start} onPointerMove={track} onPointerUp={track}
            onPointerCancel={cancelDrag} onLostPointerCapture={cancelDrag} />
          {region && <div className="image-crop" style={{
            left: region.x / size.width * 100 + '%', top: region.y / size.height * 100 + '%',
            width: region.width / size.width * 100 + '%', height: region.height / size.height * 100 + '%',
          }} />}
        </div>
      </div>
      {size && <div className="image-region">
        <span role="status">{!region && (dragging || missed) ? '等待框选' : <>
          {region ? '当前选区' : '整张图片'} · {(region || size).width} × {(region || size).height}
        </>}</span>
        {(region || missed) && <button disabled={busy || dragging} type="button" onClick={() => {
          setMissed(false); setRegion(null); setError('');
        }}>选择整图</button>}
      </div>}
      <p className="image-target">{description}</p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button disabled={busy} type="button" onClick={close}>取消</button>
        <button disabled={!size || busy || dragging || missed} className="image-confirm" type="button" onClick={submit}>
          {busy ? '正在打开…' : region || missed || dragging ? '只读选区' : '读这张图'}
        </button>
      </footer>
    </dialog>
  );
}
