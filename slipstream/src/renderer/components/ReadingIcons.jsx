import React, { memo } from 'react';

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

export function ScanIcon() {
  return (
    <Glyph size={23} width={2}>
      <path d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3M5 12h14" />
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

// The diagram uses the sample term. It never enters an actual reading.
export const CaptureExample = memo(function CaptureExample() {
  return (
    <svg className="capture-example" aria-hidden="true" viewBox="0 0 244 177" fill="none">
      <defs>
        <linearGradient id="mesh-rule" x1="4" x2="225" y1="60" y2="112" gradientUnits="userSpaceOnUse">
          <stop stopColor="#84A8FF" stopOpacity="0" />
          <stop offset=".42" stopColor="#689CFF" />
          <stop offset=".77" stopColor="#a6efff" />
          <stop offset="1" stopColor="#b4ceff" />
        </linearGradient>
        <linearGradient id="mesh-glass" x1=".2" y1="0" x2=".7" y2="1">
          <stop stopColor="#95bfff" stopOpacity=".32" />
          <stop offset="1" stopColor="#457FEB" stopOpacity=".21" />
        </linearGradient>
        <pattern id="mesh-grid" width="15" height="15" patternUnits="userSpaceOnUse">
          <path d="M0 15V0H15" stroke="#bddfff" opacity=".19" strokeWidth=".7" />
        </pattern>
        <linearGradient id="mesh-mask-gradient">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".6" stopColor="white" />
        </linearGradient>
        <mask id="mesh-mask">
          <rect x="-50" width="330" height="200" fill="url(#mesh-mask-gradient)" />
        </mask>
      </defs>
      <rect x="-50" width="330" height="200" fill="url(#mesh-grid)" mask="url(#mesh-mask)" />
      <g transform="rotate(-12 160 107)" stroke="url(#mesh-rule)" strokeWidth=".75">
        {Array.from({ length: 36 }, (_, i) => (
          <path key={i} d={`M-32 ${111+i*2.7} C53 ${112+i*3},99 ${152-i},149 ${100+i*1.33} S199 ${6+i*6} 277 ${15+i*3}`} />
        ))}
      </g>
      <g transform="rotate(-4 145 85)">
        <path d="M53 23h70m15 0h56M53 31h112m-112 74h29" stroke="#C2DBFF" opacity=".42" strokeWidth="2.2"
          strokeLinecap="round" strokeDasharray="23 6 41 5 18 7 32 4" />
        <rect x="48" y="43" width="153" height="47" fill="#152E68" opacity=".83" />
        <rect className="example-highlight" x="48" y="43" width="153" height="47" fill="url(#mesh-glass)" stroke="#9FDBFF" strokeWidth="1.2" />
        <text x="124" y="75" textAnchor="middle" fill="white" fontSize="25.5" fontFamily="Georgia, serif">eigenvector</text>
        <path d="M45 40h6v6h-6zM198 40h6v6h-6zM45 87h6v6h-6zM198 87h6v6h-6z" fill="#eefbff" />
      </g>
      <g className="example-reply">
        <rect x="70" y="107" width="119" height="40" rx="12" fill="#08193C" opacity=".3" />
        <rect x="70" y="102" width="119" height="40" rx="11" fill="#f2f7ff" />
        <path d="M85 114v9h10m-4 4 4-4-4-4" stroke="#315EC1" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        <text x="140" y="128" fill="#17316C" textAnchor="middle" fontSize="17" fontWeight="580">特征向量</text>
      </g>
      <path className="example-pointer" d="m194 80 34 17-14 3 7 14-8 4-7-14-10 11Z"
        fill="#101b36" stroke="#fff" strokeWidth="2.2" strokeLinejoin="round" />
    </svg>
  );
});
