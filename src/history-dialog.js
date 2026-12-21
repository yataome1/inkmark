// 版本历史对话框与“与磁盘版本比较”视图（specs/022 FR-2206）。浏览器中挂到 window.HistoryDialog。
/* global LineDiff, DocFormat */
'use strict';

(function (root) {
  const SOURCE_LABELS = { save: '保存', external: '外部修改前', discarded: '放弃的编辑', 'before-restore': '恢复版本前' };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, action, className = 'about-button') {
    const b = el('button', className, text);
    b.type = 'button';
    b.addEventListener('click', action);
    return b;
  }

  function closeButton(action) {
    const b = el('button', 'dialog-close');
    b.type = 'button';
    b.title = '关闭 (Esc)';
    b.setAttribute('aria-label', '关闭');
    b.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true"><line x1="3.5" y1="3.5" x2="12.5" y2="12.5"/><line x1="12.5" y1="3.5" x2="3.5" y2="12.5"/></svg>';
    b.addEventListener('click', action);
    return b;
  }

  const pad = (n) => String(n).padStart(2, '0');
  function formatTime(ms) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function formatSize(n) {
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }

  /** 逐行差异：before 中的行标为删除、after 中的行标为新增；过大时返回 null */
  function renderDiff(before, after) {
    const ops = LineDiff.diff(before.split('\n'), after.split('\n'));
    if (ops.tooLarge) return null;
    const box = el('div', 'history-content');
    if (!ops.some((o) => o.op !== '=')) box.append(el('div', 'diff-line fold', '内容相同'));
    for (const o of LineDiff.fold(ops)) {
      if (o.op === '…') box.append(el('div', 'diff-line fold', `… 省略 ${o.count} 行 …`));
      else
        box.append(el('div', `diff-line${o.op === '+' ? ' add' : o.op === '-' ? ' del' : ''}`, `${o.op === '=' ? ' ' : o.op} ${o.text}`));
    }
    return box;
  }

  function renderText(text) {
    const box = el('div', 'history-content');
    box.append(el('div', 'diff-line', text));
    return box;
  }

  /**
   * @param {{ dialog: HTMLDialogElement, api: object, onStatus: (text: string) => void,
   *   currentText: () => string, onRestore: (raw: string) => void, confirmClear: (name: string) => Promise<boolean> }} o
   */
  function create({ dialog, api, onStatus, currentText, onRestore, confirmClear }) {
    dialog.append(el('div', 'about-frame'));
    dialog.setAttribute('aria-labelledby', 'history-title');
    dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());

    function frame(title, ...body) {
      const header = el('header', 'about-header');
      const heading = el('h2', 'about-heading', title);
      heading.id = 'history-title';
      heading.title = title;
      header.append(
        heading,
        closeButton(() => dialog.close()),
      );
      const content = el('div', 'about-body history-body');
      content.append(...body);
      dialog.firstElementChild.replaceChildren(header, content);
    }

    function showModal() {
      if (!dialog.open) dialog.showModal();
    }

    /** 文件的版本历史：左侧列表，右侧差异或全文 */
    async function open({ path, name }) {
      let info;
      try {
        info = await api.historyList(path);
      } catch (e) {
        alert(`无法读取版本历史：\n${e}`);
        return;
      }
      const title = `版本历史 — ${name}`;
      if (info.tooLarge || !info.versions.length) {
        const note = info.tooLarge
          ? '文件超过 10MB，不记录版本历史。'
          : '还没有历史版本。保存文件、外部程序修改文件或恢复版本时会自动记录。';
        frame(title, el('p', 'about-muted', note));
        showModal();
        return;
      }

      const list = el('ul', 'history-list');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', '历史版本');
      const view = el('div', 'history-view');
      const diffMode = button('差异', () => setMode('diff'));
      const textMode = button('全文', () => setMode('text'));
      const toggle = el('div', 'history-toggle');
      toggle.append(diffMode, textMode);
      const note = el('div', 'about-muted history-note');
      view.append(toggle, note, el('div', 'history-content'));

      const restore = button('恢复此版本', () => selected && onRestore(selected.raw), 'about-button primary');
      const copy = button('复制全文', async () => {
        if (!selected) return;
        await navigator.clipboard.writeText(selected.body);
        onStatus('已复制该版本全文');
      });
      const clear = button(
        '清除此文件的历史',
        async () => {
          if (!(await confirmClear(name))) return;
          try {
            await api.historyClear(path);
          } catch (e) {
            alert(`无法清除版本历史：\n${e}`);
            return;
          }
          onStatus('已清除此文件的版本历史');
          open({ path, name });
        },
        'about-link',
      );
      const actions = el('div', 'image-folder-actions history-actions');
      actions.append(restore, copy, clear);

      const layout = el('div', 'history-layout');
      layout.append(list, view);
      frame(title, layout, actions);

      let mode = 'diff';
      let selected = null; // { version, raw, body, item }：读取完成的版本，按钮只作用于它
      let token = 0;

      function highlight(item) {
        list.querySelectorAll('.history-item').forEach((b) => {
          b.classList.toggle('selected', b === item);
          b.setAttribute('aria-selected', String(b === item));
        });
      }

      function setSelected(value) {
        selected = value;
        restore.disabled = copy.disabled = !selected;
      }

      function render() {
        diffMode.setAttribute('aria-pressed', String(mode === 'diff'));
        textMode.setAttribute('aria-pressed', String(mode === 'text'));
        if (!selected) return;
        let box = null;
        note.textContent = '';
        if (mode === 'diff') {
          box = renderDiff(selected.body, currentText());
          note.textContent = box ? '与当前编辑内容比较：红色为该版本中的行，绿色为当前内容中的行。' : '差异过大，已改为显示全文。';
        }
        note.hidden = !note.textContent;
        view.replaceChildren(toggle, note, box || renderText(selected.body));
      }

      function setMode(m) {
        mode = m;
        render();
      }

      /** 读取完成前禁用“恢复此版本”“复制全文”，避免作用于之前选中的版本；读取失败时回到之前的选择 */
      async function select(version, item) {
        if (selected && selected.version.id === version.id) return;
        const previous = selected;
        const mine = ++token;
        highlight(item);
        setSelected(null);
        let raw;
        try {
          raw = await api.historyRead(path, version.id);
        } catch (e) {
          if (mine !== token) return;
          alert(`无法读取该版本：\n${e}`);
          highlight(previous?.item);
          setSelected(previous);
          return;
        }
        if (mine !== token) return;
        setSelected({ version, raw, body: DocFormat.split(raw).body, item });
        render();
      }

      const items = info.versions.map((v) => {
        const li = el('li');
        const item = button('', () => select(v, item), 'history-item');
        item.setAttribute('role', 'option');
        item.append(
          el('span', 'history-item-time', formatTime(v.time)),
          el('span', 'history-item-meta', `${SOURCE_LABELS[v.source] || v.source} · ${formatSize(v.size)}`),
        );
        li.append(item);
        list.append(li);
        return item;
      });
      showModal();
      select(info.versions[0], items[0]);
    }

    /** 恢复提示条的“查看差异”：磁盘版本与当前内容（US1-1、US1-3） */
    function compare({ name, before, after }) {
      const box = renderDiff(before, after);
      const note = el('p', 'about-muted history-note', box ? '红色为磁盘上的内容，绿色为恢复的未保存内容。' : '差异过大，无法逐行比较。');
      frame(`与磁盘版本的差异 — ${name}`, note, box || renderText(after));
      showModal();
    }

    return { open, compare, close: () => dialog.close() };
  }

  const api = { create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HistoryDialog = api;
})(this);
