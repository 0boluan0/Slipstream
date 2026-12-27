'use strict';

// Scale the existing image around a point in its fitted, unscaled box.
// No capture, second image, or call to the reader is involved.
window.createInkLens = function createInkLens(frame, image) {
  let hold = null;
  const originalLabel = frame.getAttribute('aria-label');
  const available = () => frame.hasAttribute('data-detail') && !frame.classList.contains('zoomed')
    && image.naturalWidth && image.clientWidth && image.clientHeight;

  function stop() {
    if (!hold) return;
    const { pointer } = hold;
    hold = null;
    frame.removeAttribute('data-looking');
    image.style.transformOrigin = '';
    if (pointer != null && frame.hasPointerCapture(pointer)) frame.releasePointerCapture(pointer);
  }

  function enable(active) {
    stop();
    frame.toggleAttribute('data-detail', active);
    if (active) {
      frame.setAttribute('aria-label', '手写原图。按住鼠标拖动看细节，或按住空格用方向键移动。松开还原。');
      frame.setAttribute('aria-keyshortcuts', 'Space');
    } else {
      frame.setAttribute('aria-label', originalLabel);
      frame.removeAttribute('aria-keyshortcuts');
    }
  }

  function point(x, y) {
    hold.x = Math.max(0, Math.min(1, x));
    hold.y = Math.max(0, Math.min(1, y));
    image.style.transformOrigin = (hold.x * 100) + '% ' + (hold.y * 100) + '%';
    frame.setAttribute('data-looking', '');
  }
  function follow(event) {
    const { left, top, width, height } = hold.rect;
    point((event.clientX - left) / width, (event.clientY - top) / height);
  }

  frame.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button || hold || !available()) return;
    event.preventDefault();
    frame.setPointerCapture(event.pointerId);
    hold = { pointer: event.pointerId, rect: image.getBoundingClientRect() };
    follow(event);
  });
  frame.addEventListener('pointermove', event => {
    if (event.pointerId === hold?.pointer) {
      if (event.buttons & 1) follow(event);
      else stop();
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    frame.addEventListener(type, event => { if (event.pointerId === hold?.pointer) stop(); });
  }

  frame.addEventListener('keydown', event => {
    if (!available() || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.key === ' ') {
      event.preventDefault();
      if (!hold && !event.repeat) {
        hold = { keyboard: true };
        point(.5, .5);
      }
      return;
    }
    if (!hold?.keyboard) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    point(hold.x + step[0] / 8, hold.y + step[1] / 8);
  });
  frame.addEventListener('keyup', event => { if (hold?.keyboard && event.key === ' ') stop(); });
  frame.addEventListener('blur', stop);
  window.addEventListener('blur', stop);
  window.addEventListener('resize', stop);
  image.addEventListener('load', stop);
  document.addEventListener('visibilitychange', stop);
  document.addEventListener('keydown', event => {
    if (hold && event.key === 'Escape') {
      event.preventDefault();
      stop();
    }
  });
  return enable;
};
