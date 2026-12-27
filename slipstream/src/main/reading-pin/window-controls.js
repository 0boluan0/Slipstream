'use strict';

window.createReadingWindowControls = function createReadingWindowControls(act) {
  const byId = id => document.getElementById(id);
  const compact = window.matchMedia('(max-width: 365px)');
  const actions = byId('reader-actions');
  const more = byId('more-readers');
  const next = byId('next-reader');
  const another = byId('read-another');

  const panels = new Map([
    [actions, more],
    [byId('size-panel'), byId('appearance')],
    [byId('document-panel'), byId('documents')],
  ]);
  function closeMenu(restore = false) {
    for (const [panel, trigger] of panels) {
      if (!panel.matches(':popover-open')) continue;
      panel.hidePopover();
      if (restore) trigger.focus({ preventScroll: true });
      return true;
    }
    return false;
  }

  function layout() {
    const showMenu = compact.matches && !document.body.classList.contains('collapsed')
      && (!next.hidden || !another.hidden);
    more.hidden = !showMenu;
    if (showMenu && !actions.popover) actions.popover = 'auto';
    if (!showMenu && actions.popover) {
      if (actions.matches(':popover-open')) actions.hidePopover();
      actions.removeAttribute('popover');
    }
  }

  function navigate(action) {
    closeMenu();
    return act(action);
  }

  // A native resize and a zoom change can land in the same frame.
  // Read the new breakpoint before paint, even if 'change' is still queued.
  window.addEventListener('resize', layout);
  compact.addEventListener('change', layout);
  window.addEventListener('blur', () => closeMenu());
  byId('document-panel').addEventListener('click', event => {
    if (event.target.closest('button')) closeMenu();
  });
  for (const panel of panels.keys()) {
    panel.addEventListener('beforetoggle', event => {
      if (event.newState === 'open') byId('processing-info').open = false;
    });
  }
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if (event.key === 'Escape' && closeMenu(true)) {
      event.preventDefault();
    } else if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === 'Tab' && !next.hidden) {
      event.preventDefault();
      if (!event.repeat) navigate(event.shiftKey ? 'previous-reader' : 'next-reader');
    }
  });

  byId('close').onclick = () => act('close');
  byId('selection-cancel').onclick = byId('close').onclick;
  another.onclick = () => navigate('show-home');
  next.onclick = () => navigate('next-reader');
  byId('pin').onclick = () => act('toggle-top');
  byId('collapse').onclick = () => act('collapse');
  byId('titlebar').ondblclick = event => {
    if (!event.target.closest('button, [popover], .tabs, #selection-bar')) act('collapse');
  };

  window.readingPin.onPosition(({ index, total }) => {
    next.hidden = total < 2;
    byId('reader-number').textContent = `${index}/${total}`;
    next.setAttribute('aria-label', `下一张阅读卡片，当前第 ${index} 张，共 ${total} 张`);
    layout();
  });

  return function renderWindowControls(state) {
    byId('card-label').textContent = state.collapsed ? '双击展开' : '阅读';
    if (state.collapsed) closeMenu();
    document.body.classList.toggle('collapsed', Boolean(state.collapsed));
    another.hidden = !state.homeShortcut || state.collapsed;
    another.title = '回到首页，保留这张阅读卡片 · ' + state.homeShortcut;
    byId('collapse').setAttribute('aria-expanded', String(!state.collapsed));
    byId('collapse').setAttribute('aria-label', state.collapsed ? '展开卡片' : '收起卡片');
    byId('collapse').title = state.collapsed ? '展开卡片 · 双击顶部' : '收起卡片 · 双击顶部';
    byId('collapse').querySelector('img').src = state.collapsed ? './icons/ArrowsOutSimple.svg' : './icons/Minus.svg';
    byId('pin').setAttribute('aria-pressed', String(state.topmost));
    byId('pin').title = state.topmost ? '取消置顶' : '置顶';
    layout();
  };
};
