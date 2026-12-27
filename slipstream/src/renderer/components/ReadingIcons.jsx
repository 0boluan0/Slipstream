import React from 'react';

// Single-stroke glyphs for the reader toolbar and the two image actions.
// Keep the corners legible at 18 px and share the same focus colour as text.
function Glyph({ children, size, width = 1.75 }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth={width} strokeLinejoin="round" strokeLinecap="round">
      {children}
    </svg>
  );
}

export function ScanIcon({ size = 23 }) {
  return (
    <Glyph size={size} width={2}>
      <path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M5 12h14" />
    </Glyph>
  );
}

export function ClipboardIcon({ size = 23 }) {
  return (
    <Glyph size={size}>
      <path d="M8 4H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M8.5 11.5h7m-7 4h5" />
      <rect x="8" y="2" width="8" height="5" rx="2" />
    </Glyph>
  );
}

export function PictureIcon() {
  return (
    <Glyph size={20}>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="8" cy="9" r="1.4" />
      <path d="m4 18 4-4 3 3 5-6 5 5" />
    </Glyph>
  );
}

export function SettingsIcon({ size }) {
  return (
    <Glyph size={size}>
      <path d="M10 2h4l.7 2.5 2.4 1.4 2.6-.6 2 3.4-1.8 2v2.6l1.8 2-2 3.4-2.6-.6-2.4 1.4L14 22h-4l-.7-2.5-2.4-1.4-2.6.6-2-3.4 1.8-2v-2.6l-1.8-2 2-3.4 2.6.6 2.4-1.4Z" />
      <circle cx="12" cy="12" r="3.4" />
    </Glyph>
  );
}
