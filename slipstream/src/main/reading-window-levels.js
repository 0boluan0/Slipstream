'use strict';

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width
    && a.y < b.y + b.height && b.y < a.y + a.height;
}

// The pin button records the user's choice. The window level can temporarily
// differ while another Slipstream window in front would otherwise be obscured.
function createReadingLevels({ pins, getFocusedWindow }) {
  const lowered = new WeakSet();
  function arrange(front = getFocusedWindow(), { gainedFocus = false } = {}) {
    if (front?.isDestroyed()) return;
    const topmost = front && (pins.get(front.webContents.id)?.view.topmost ?? front.isAlwaysOnTop());
    const area = front && !topmost ? front.getBounds() : null;
    for (const { window, view } of pins.values()) {
      if (window.isDestroyed()) continue;
      if (window === front) {
        // A utility may still be opening. A queued resize or blur update
        // must not undo its explicit handoff before it can receive focus.
        const temporary = lowered.delete(window);
        if ((temporary || gainedFocus) && window.isAlwaysOnTop() !== view.topmost) {
          window.setAlwaysOnTop(view.topmost, 'floating');
        }
      } else if (area && view.topmost && window.isVisible() && overlaps(area, window.getBounds())) {
        if (window.isAlwaysOnTop()) {
          lowered.add(window);
          window.setAlwaysOnTop(false);
        }
      } else if (lowered.delete(window) && view.topmost) {
        window.setAlwaysOnTop(true, 'floating');
      }
    }
  }

  return { arrange };
}

function followReadingWindow(window, arrange) {
  const moved = () => {
    if (!window.isDestroyed() && window.isFocused() && !window.isAlwaysOnTop()) arrange(window);
  };
  window.on('move', moved);
  window.on('resize', moved);
  window.on('focus', () => arrange(window, { gainedFocus: true }));
  // During a focus transfer, the previous window blurs before the new
  // foreground window is known. Resolve it at delivery time.
  window.on('blur', () => setImmediate(() => arrange()));
  window.on('hide', () => arrange());
  window.on('closed', () => arrange());
}

module.exports = { createReadingLevels, followReadingWindow };
