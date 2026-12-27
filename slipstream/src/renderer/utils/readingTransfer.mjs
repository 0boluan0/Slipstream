// Native drops can navigate away from the reader. Always consume files,
// even during a handoff. Let ordinary text follow the editable field's path.
export function takeReadingImage(event, { enabled, textOnly }) {
  const files = (event.clipboardData || event.dataTransfer)?.files;
  if (!files?.length) return null;
  event.preventDefault();
  if (!enabled) return textOnly ? { hint: '当前模式只能粘贴文字。请复制英文后粘贴。' } : null;
  if (files.length > 1) return { hint: '请一次拖入或粘贴一张图片，再框出要读的部分。' };
  return { file: files[0] };
}
