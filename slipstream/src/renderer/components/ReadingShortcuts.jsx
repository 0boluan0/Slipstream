import React from 'react';
import { shortcutDisplayParts } from '../../shared/shortcut-accelerator.mjs';

const macSymbols = { Option: '⌥', Shift: '⇧', Command: '⌘', Control: '⌃' };

export function ClipboardKeys({ shortcut, platform }) {
  const keys = shortcutDisplayParts(shortcut, platform);
  const label = keys.join('+');
  return (
    <span title={label} aria-label={label}>
      {platform === 'darwin' ? keys.map(name => macSymbols[name] || name).join(' ') : label}
    </span>
  );
}

export function CaptureKeys({ shortcut, platform }) {
  const keys = shortcutDisplayParts(shortcut, platform);
  const label = keys.join('+');
  return (
    <span className="capture-keys" title={label} aria-label={label}>
      {keys.map((name, i) => (
        <kbd key={i} aria-label={name}>
          {platform === 'darwin' ? macSymbols[name] || name : name}
        </kbd>
      ))}
    </span>
  );
}
