import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, PencilSimpleLine } from '../phosphorIcons';

const service = 'analysis-location-title';
const preferences = 'preferences-title';
const shortcuts = 'shortcut-settings-title';
const status = 'support-diagnostics-title';
const sections = [
  [service, '阅读服务', '服务'],
  [preferences, '隐私与行为', '隐私'],
  [shortcuts, '快捷键', '快捷键'],
  [status, '应用状态', '状态'],
];

function anchor(heading) {
  return heading.closest('.support-diagnostics') || heading;
}

// Keep the form mounted when moving between sections. A change of location
// must not discard an unsaved provider, credential or keyboard shortcut.
export default function SettingsNavigation({ panelRef, openPreferences }) {
  const [location, setLocation] = useState(service);
  const move = useRef(0);

  useEffect(() => {
    const scroll = panelRef.current.querySelector('.settings-panel__scroll');
    const details = scroll.querySelector('.secondary-settings');
    const headings = sections.slice(1).map(([id]) => document.getElementById(id));
    function trackPosition() {
      if (move.current) return;
      const top = scroll.getBoundingClientRect().top;
      const end = scroll.scrollHeight - scroll.scrollTop <= scroll.clientHeight + 1;
      let current = service;
      for (const heading of headings) {
        const box = anchor(heading).getBoundingClientRect();
        if (box.height && box.top <= top + 24) current = heading.id;
      }
      // Several headings can fit at the bottom. Preserve an explicit jump
      // as long as its focused heading is visible there.
      if (scroll.scrollTop < 1) current = service;
      else if (end) {
        const focused = document.activeElement;
        current = headings.includes(focused) && focused.getBoundingClientRect().top >= top
          ? focused.id : status;
      }
      setLocation(current);
    }
    const observer = new ResizeObserver(trackPosition);
    observer.observe(scroll);
    observer.observe(details);
    scroll.addEventListener('scroll', trackPosition, { passive: true });
    return () => {
      cancelAnimationFrame(move.current);
      move.current = 0;
      observer.disconnect();
      scroll.removeEventListener('scroll', trackPosition);
    };
  }, [panelRef]);

  function jump(id) {
    if (id === preferences || id === shortcuts) openPreferences(true);
    cancelAnimationFrame(move.current);
    move.current = requestAnimationFrame(() => {
      move.current = 0;
      const target = document.getElementById(id);
      if (!target) return;
      target.focus({ preventScroll: true });
      if (id === service) panelRef.current.querySelector('.settings-panel__scroll').scrollTop = 0;
      else anchor(target).scrollIntoView({ block: 'start', behavior: 'instant' });
      setLocation(id);
    });
  }

  return (
    <nav className="settings-navigation" aria-label="跳到设置分区">
      {sections.map(([id, label, compact]) => (
        <button key={id} type="button" aria-label={label} aria-controls={id}
          aria-current={location === id ? 'location' : undefined} onClick={() => jump(id)}>
          <span>{label}</span>
          <span>{compact}</span>
        </button>
      ))}
    </nav>
  );
}

export function ReadingServiceSummary({ mode, destination, handwriting }) {
  const visitHandwriting = () => {
    const section = document.getElementById('handwriting-settings');
    if (!section) return;
    section.focus({ preventScroll: true });
    section.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  return (
    <div className="reader-service">
      <div role="status">
        <strong>{mode}</strong>
        <span>{destination}</span>
      </div>
      {handwriting !== undefined && (
        <button type="button" aria-controls="handwriting-settings" onClick={visitHandwriting}
          title="查看手写识别与使用方法">
          <PencilSimpleLine size={16} />
          {handwriting ? '手写已安装' : '添加手写'}
          <ArrowRight size={13} />
        </button>
      )}
    </div>
  );
}
