'use strict';

window.createInkPalette = function createInkPalette(replace) {
  const get = id => document.getElementById(id);
  const dialog = get('ink-palette');
  const groups = [...get('palette-groups').querySelectorAll('button')];
  const choices = get('palette-choices');
  const keys = ['αβγδεζηθικλμνξπρστυφχψω', 'ΓΔΘΛΞΠΣΥΦΨΩϵϑϖϱςϕℓ', '∫∮∬∭∑∏∂∇∞∈∪∩⋃⋂→≈=≠<>≤≥±∓+−×⋅÷'];
  const names = [
    'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi chi psi omega',
    'Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega 变体epsilon 变体theta 变体pi 变体rho 词尾sigma 变体phi 手写体小写L',
    '积分 围道积分 二重积分 三重积分 求和 连乘 偏导数 梯度算子 无穷大 属于 并集 交集 大并集 大交集 右箭头 约等于 等于 不等于 小于 大于 小于等于 大于等于 正负 负正 加 减 乘 点乘 除',
  ].map(list => list.split(' '));
  const help = get('palette-help');
  const guide = help.textContent;
  let current;

  function select(i) {
    groups.forEach((group, j) => group.setAttribute('aria-pressed', String(i === j)));
    choices.replaceChildren();
    help.textContent = guide;
    for (const [at, key] of Array.from(keys[i]).entries()) {
      const button = document.createElement('button');
      button.textContent = key;
      const name = key + '  ' + names[i][at];
      button.setAttribute('aria-label', name);
      button.tabIndex = at ? -1 : 0;
      button.onpointerenter = button.onfocus = () => { help.textContent = name; };
      button.onpointerleave = button.onblur = () => { help.textContent = guide; };
      if (key === current) button.setAttribute('aria-current', 'true');
      button.onclick = () => {
        dialog.close();
        replace(key);
      };
      choices.append(button);
    }
  }

  groups.forEach((group, i) => { group.onclick = () => select(i); });
  get('palette-close').onclick = () => dialog.close();
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  });
  choices.addEventListener('keydown', event => {
    const row = getComputedStyle(choices).gridTemplateColumns.split(' ').length;
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }[event.key];
    if (!Number.isInteger(delta) || event.isComposing) return;
    event.preventDefault();
    const at = [...choices.children].indexOf(event.target);
    const next = choices.children[at + delta];
    if (!next) return;
    event.target.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  });

  function open(label) {
    current = label;
    get('palette-from').textContent = label;
    const group = keys.findIndex(set => set.includes(label));
    const i = group < 0 ? 0 : group;
    select(i);
    dialog.showModal();
    groups[i].focus({ preventScroll: true });
  }
  return { open, close: () => dialog.close() };
};
