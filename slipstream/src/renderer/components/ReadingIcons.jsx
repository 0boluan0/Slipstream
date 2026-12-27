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

// A small paper diagram shows what gets selected without sending a sample.
export const CaptureExample = memo(function CaptureExample() {
  // The setup screen can sit above a mounted, hidden home. SVG paint
  // servers are document-wide, so each illustration needs its own ids.
  const paper = React.useId();
  const grid = React.useId();
  return (
    <svg className="capture-example" aria-hidden="true" viewBox="0 0 200 125" fill="none">
      <defs>
        <pattern id={grid} width="12" height="12" patternUnits="userSpaceOnUse">
          <path d="M0 12V0H12" stroke="#85a5c9" opacity=".45" strokeWidth=".7" />
        </pattern>
        <linearGradient id={paper} x2="0.8" y2=".9">
          <stop stopColor="#fffdf5" /><stop offset="1" stopColor="#eef2f9" />
        </linearGradient>
      </defs>
      <g stroke="#b0dbff" opacity=".23" strokeWidth=".72">
        {Array.from({ length: 23 }, (_, i) => (
          <path key={i} d={`M-84 ${145 + i * 2.1} C-11 ${117 + i},-8 ${95 - i * 1.6},28 ${89 - i * 2} S147 ${35 + i} 202 ${i * 1.6}`} />
        ))}
      </g>
      <g transform="rotate(-8 125 60)">
        <rect x="27" y="-31" width="157" height="197" rx="8" fill="#8cafff" opacity=".21" />
        <rect x="39" y="-25" width="157" height="180" rx="6" fill={`url(#${paper})`} />
        <rect x="39" y="-25" width="157" height="180" rx="6" fill={`url(#${grid})`} />
        <g strokeWidth="1.4" strokeLinecap="round">
          <path d="M66 7v29h108" stroke="#5778a5" />
          <path d="M66 36 142 3m-10-1 10 1-8 8" stroke="#2860c6" strokeWidth="2" />
          <path d="M66 36l44-19-7-1m7 1-4 6" stroke="#de765e" strokeWidth="2" />
          <path d="M57 86h112M57 96h91m12 0h17m-120 9h32m9 0h40m13 0h29m-121 9h73" stroke="#7791b3" strokeDasharray="22 4 18 5 32 5 12 4" />
        </g>
        <text x="128" y="31" fontFamily="Georgia, serif" fill="#1b4da4" fontSize="14" fontStyle="italic">Av = λv</text>
        <path d="M58 52Q111 54 172 51L169 69Q114 72 57 70Z" fill="#ffde75" />
        <text x="115" y="66" fontFamily="Georgia, serif" textAnchor="middle" fill="#192c51" fontSize="21">eigenvector</text>
        <rect x="55" y="43" width="121" height="33" rx="2" stroke="#123eae" strokeWidth="1.1" />
        <path d="M52 40h6v6h-6zM173 40h6v6h-6zM52 73h6v6h-6zM173 73h6v6h-6z" fill="#0f4fd5" />
      </g>
      <g className="example-reply">
        <rect x="31" y="85" width="101" height="31" rx="9" fill="#102751" opacity=".19" />
        <rect x="30" y="82" width="101" height="31" rx="9" fill="#1349bf" stroke="#88bbff" />
        <path d="M44 91v8h9m-3 3 3-3-3-3" stroke="white" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        <text x="91" y="103" fontSize="15" fontWeight="560" fill="white" textAnchor="middle">特征向量</text>
      </g>
      <path className="example-pointer" d="m160 62 31 15-12 3 7 13-8 4-6-14-10 10Z" fill="#172137" stroke="white" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
});
