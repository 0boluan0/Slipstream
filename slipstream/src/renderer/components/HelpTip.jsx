import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Pointer and keyboard can each address a different tip at the same time.
// The most recent interaction owns the single tooltip for this document.
let activeTip = null;

// Keep explanations outside scroll containers so a compact window cannot clip them.
export default function HelpTip({ label, children }) {
  const id = useId();
  const triggerRef = useRef(null);
  const tipRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({});

  function reveal() {
    if (activeTip && activeTip !== setOpen) activeTip(false);
    activeTip = setOpen;
    setOpen(true);
  }

  useLayoutEffect(() => () => {
    if (activeTip === setOpen) activeTip = null;
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const place = () => {
      const anchor = triggerRef.current?.getBoundingClientRect();
      const tip = tipRef.current?.getBoundingClientRect();
      if (!anchor || !tip) return;
      const gap = 8;
      const left = anchor.right - tip.width;
      const below = anchor.bottom;
      const top = below + tip.height <= window.innerHeight - gap
        ? below : Math.max(gap, Math.min(anchor.top - tip.height, window.innerHeight - tip.height - gap));
      setPosition({ '--help-x': (left - gap) + 'px', '--help-y': (top - gap) + 'px' });
    };
    place();
    const dismiss = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    };
    const blur = () => setOpen(false);
    window.addEventListener('blur', blur);
    document.addEventListener('keydown', dismiss, true);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('blur', blur);
      document.removeEventListener('keydown', dismiss, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);


  return (
    <span className="help-tip"
      onPointerEnter={reveal}
      onPointerLeave={() => setOpen(false)}
    >
      <button ref={triggerRef} type="button" className="help-tip__trigger"
        aria-label={label} aria-describedby={open ? id : undefined}
        onFocus={reveal} onBlur={() => setOpen(false)}
        onClick={reveal}
      ><span aria-hidden="true">?</span></button>
      {createPortal(
        <span className="help-tip__bounds" hidden={!open} style={position}>
          <span ref={tipRef} id={id} role="tooltip" hidden={!open} className="help-tip__content">{children}</span>
        </span>, document.body,
      )}
    </span>
  );
}
