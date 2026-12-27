'use strict';

// KaTeX displays columns but exposes rows in its accessible MathML.
// Use positional agreement, including signs, before enabling any cell.
function matrixCells(host, rows, columns) {
  const logical = host.querySelectorAll('.katex-mathml mtable');
  const visual = host.querySelectorAll('.katex-html .mtable');
  if (logical.length !== 1 || visual.length !== 1 || logical[0].children.length !== rows) return null;
  const lines = visual[0].querySelectorAll(':scope > .col-align-c > .vlist-t > .vlist-r:first-child > .vlist');
  if (lines.length !== columns || [...lines].some(line => line.children.length !== rows)) return null;
  const cells = [];
  for (const [y, row] of Array.from(logical[0].children).entries()) {
    if (row.children.length !== columns) return null;
    for (const [x, entry] of Array.from(row.children).entries()) {
      const mark = lines[x].children[y].lastElementChild;
      if ([...entry.querySelectorAll('*')].some(node => !['mstyle', 'mrow', 'mi', 'mo', 'mn'].includes(node.localName))) return null;
      const label = entry.textContent;
      if (!mark || mark.textContent !== label || !/^[\p{L}\d+−.]{1,7}$/u.test(label)) return null;
      cells.push({ mark, x, y, label });
    }
  }
  return cells;
}

window.createMatrixPosition = function createMatrixPosition(host, source) {
  const shape = window.inkSymbols.matrixShape(source);
  if (!shape || host.querySelector('.math-tag, .math-fallback')) return null;
  const { rows, columns } = shape;
  if (rows * columns < 2 || rows > 5 || columns > 5) return null;
  const cells = matrixCells(host, rows, columns);
  if (!cells) return null;
  const bar = document.createElement('div');
  bar.className = 'matrix-position structure-tools';
  const button = document.createElement('button');
  button.type = 'button';
  button.title = '点矩阵中的一项，或用方向键查看行列。Esc 取消。';
  button.setAttribute('aria-live', 'polite');
  button.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight Escape');
  const initial = `${rows} 行 ${columns} 列 · 点一项查看位置`;
  button.textContent = initial;
  bar.append(button);
  const position = cell => `第 ${cell.y + 1} 行 第 ${cell.x + 1} 列`;
  let index = -1;

  function select(i) {
    index = i;
    const active = cells[i];
    button.toggleAttribute('data-picked', Boolean(active));
    button.textContent = active ? position(active) + '　' + active.label : initial;
    for (const cell of cells) {
      cell.mark.toggleAttribute('data-current', cell === active);
      cell.mark.toggleAttribute('data-cross', cell !== active && (cell.x === active?.x || cell.y === active?.y));
    }
    if (active) active.mark.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  cells.forEach((cell, i) => {
    const { mark } = cell;
    mark.dataset.cell = i;
    mark.title = position(cell);
    mark.onclick = () => {
      if (!button.offsetWidth || !window.getSelection()?.isCollapsed) return;
      button.focus({ preventScroll: true });
      select(index === i ? -1 : i);
    };
  });
  button.onclick = () => select((index + 1) % cells.length);
  button.onkeydown = event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const here = cells[index];
    const { x, y } = here || cells[0];
    const moves = { Home: 0, End: cells.length - 1, ArrowUp: y ? index - columns : index,
      ArrowDown: y + 1 < rows ? index + columns : index, ArrowLeft: x ? index - 1 : index,
      ArrowRight: x + 1 < columns ? index + 1 : index };
    if (event.key === 'Escape' && here) select(-1);
    else if (Object.hasOwn(moves, event.key)) select(!here && event.key.startsWith('Arrow') ? 0 : moves[event.key]);
    else return;
    event.preventDefault();
  };
  return { bar, dispose() {
    for (const { mark } of cells) {
      mark.onclick = null;
      for (const key of ['data-current', 'data-cell', 'data-cross', 'title']) mark.removeAttribute(key);
    }
  } };
};
