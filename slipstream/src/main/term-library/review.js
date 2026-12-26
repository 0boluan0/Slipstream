'use strict';

// Compare exactly what was loaded, what the reader has typed, and what is on
// disk now. The dialog can return an edited draft but cannot perform a write.
window.reviewCardChanges = (original, draft, latest) => {
  const dialog = document.getElementById('card-review');
  const fields = document.getElementById('review-fields');
  const apply = document.getElementById('apply-review');
  const cancel = document.getElementById('cancel-review');
  const names = { notes: '我的理解', label: '中文名称', meaning: '概念解释', context: '在原文中的用法' };
  const merged = {};
  const undecided = new Set();
  fields.replaceChildren();
  function section(name) {
    const group = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = name;
    const options = document.createElement('div');
    options.className = 'review-options';
    group.append(legend, options);
    fields.append(group);
    return options;
  }
  function show(container, label, value, field, side) {
    const row = document.createElement(field ? 'label' : 'p');
    if (field) {
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = field;
      radio.id = field + '-' + side;
      radio.onchange = () => {
        merged[field] = value;
        undecided.delete(field);
        apply.disabled = undecided.size > 0;
      };
      row.append(radio);
    }
    const text = document.createElement('span');
    text.textContent = value || '（空）';
    row.append(label, text);
    container.append(row);
  }
  for (const [field, label] of Object.entries(names)) {
    const mine = draft[field], disk = latest[field];
    if (mine === disk) {
      merged[field] = mine;
      continue;
    }
    const options = section(label);
    if (mine === original[field] || disk === original[field]) {
      const edited = disk === original[field];
      merged[field] = edited ? mine : disk;
      show(options, edited ? '保留我的输入' : '采用文件中的改动', merged[field]);
    } else {
      undecided.add(field);
      show(options, '我的草稿', mine, field, 'mine');
      show(options, '文件中的最新内容', disk, field, 'disk');
    }
  }
  // The library UI only adds links. Respect any external removals.
  merged.links = [...new Set([...latest.links, ...draft.links.filter(id => !original.links.includes(id))])];
  if (JSON.stringify(latest.links) !== JSON.stringify(draft.links)) {
    show(section('关联卡片'), '沿用最新关联，保留这次新加的关联', merged.links.length + ' 张');
  }
  if (!fields.childElementCount) fields.textContent = '输入内容已经和文件一致。';
  document.getElementById('review-description').textContent = (undecided.size
    ? `共 ${fields.childElementCount} 项改动，其中 ${undecided.size} 项需要你选择。`
    : '两边的改动可以合并。') + '合并后仍是草稿，点「保存修改」才会写入文件。';
  apply.disabled = undecided.size > 0;
  return new Promise(resolve => {
    const finish = result => {
      dialog.close();
      fields.replaceChildren();
      cancel.onclick = apply.onclick = dialog.oncancel = null;
      resolve(result);
    };
    cancel.onclick = () => finish(null);
    dialog.oncancel = event => { event.preventDefault(); finish(null); };
    apply.onclick = () => finish(merged);
    dialog.showModal();
    fields.scrollTop = 0;
  });
};
