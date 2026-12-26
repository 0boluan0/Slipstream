'use strict';

// The test field belongs to one DOM node. Checks alongside a reply use
// the question and original definition only. No IPC or model calls here.
window.readingCaseView = (() => {
  const { readCases, atInput, checkpoints, questionPoints } = window.readingPiecewise;
  const element = (name, text) => {
    const el = document.createElement(name);
    if (text) el.textContent = text;
    return el;
  };

  function rowName(point) {
    if (point.conflict) return `第 ${point.conflict.join('、')} 行同时成立`;
    return point.row ? `第 ${point.row} 行` : '没有符合的行';
  }

  function create(source, image) {
    const rule = readCases(source, { imageReading: image });
    if (!rule) return null;
    const points = checkpoints(rule);
    const panel = element('details');
    panel.className = 'case-check reading-disclosure';
    const heading = element('summary', '代入数值看分段');
    heading.append(element('span', image ? '按识别文字' : '按原式'));
    const form = element('div');
    form.className = 'case-choices';
    const label = element('label', rule.variable + ' = ');
    const field = element('input');
    field.type = 'text';
    field.maxLength = 18;
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.placeholder = '输入数值';
    field.setAttribute('aria-label', `代入 ${rule.variable} 的值，仅在这张卡片试算`);
    label.append(field);
    form.append(label);
    const result = element('output');
    result.setAttribute('aria-live', 'polite');
    const buttons = points.map(point => {
      const button = element('button', point.input);
      button.type = 'button';
      button.setAttribute('aria-label', `代入 ${rule.variable} = ${point.input}`);
      button.onclick = () => show(point);
      form.append(button);
      return button;
    });
    panel.append(heading, form, result);

    function show(point) {
      field.value = point.input;
      display(point);
    }

    function display(point) {
      buttons.forEach((button, i) => button.setAttribute('aria-pressed',
        String(Boolean(point && Number(point.input) === Number(points[i].input)))));
      const unfinished = /^[+−-]?$|^[+−-]?\d*\.$/u.test(field.value.trim());
      field.setAttribute('aria-invalid', String(!point && !unfinished));
      if (!point) {
        result.textContent = unfinished ? '输入数值，或点旁边的数。' : '请输入整数或小数，整数最多 8 位，小数最多 6 位。';
        return;
      }
      const label = element('strong', rowName(point));
      result.replaceChildren(label);
      if (!point.row) return;
      const row = rule.rows[point.row - 1];
      const condition = row.condition === 'otherwise' ? '其余情况' : row.condition;
      result.append(element('span', condition));
      if (point.value !== null) result.append(element('b', '取值 ' + point.value));
      if (point.value !== row.expression) {
        const formula = element('span');
        formula.className = 'case-expression';
        window.renderReadingMath(formula, '原式 $' + row.expression + '$');
        result.append(formula);
      }
    }
    show(points[0]);
    field.oninput = () => display(atInput(rule, field.value));
    field.onfocus = () => field.select();
    panel.ontoggle = () => {
      if (panel.open) panel.scrollIntoView({ block: 'nearest' });
    };
    panel.onkeydown = event => {
      if (event.key !== 'Escape' || event.isComposing || !panel.open) return;
      event.preventDefault();
      panel.open = false;
      heading.focus();
    };
    return { panel, rule };
  }

  const note = document.getElementById('case-evidence');
  let active, previousQuestion;
  function showEvidence(check, image, question) {
    if (check === active && question === previousQuestion) return;
    previousQuestion = question;
    active = check;
    note.hidden = !check;
    note.replaceChildren();
    if (!check) return;
    note.append(element('strong', image ? '按识别文字代入' : '按原式代入'));
    for (const point of questionPoints(check.rule, question)) {
      const name = `${check.rule.variable} = ${point.input}\u3000${rowName(point)}`;
      note.append(element('span', point.value === null ? name : `${name}，取 ${point.value}`));
    }
  }
  return { create, showEvidence };
})();
