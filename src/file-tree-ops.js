// 文件树管理（specs/024 FR-2404）：选中行与键盘、右键菜单、内联命名框、拖动移动。
// 文件操作本身由调用方经 Rust 执行（ops.*），这里只负责交互；纯函数 mapPath / under 供测试。
/* global ContextMenu */
'use strict';

(function (root) {
  /** 浏览器中为 window.TabUtils；Node 测试中由测试挂到 globalThis */
  const TU = () => root.TabUtils || globalThis.TabUtils;
  const keyOf = (p, os) => TU().pathKey(p, os);
  const sepOf = (os) => (os === 'macos' ? '/' : '\\');

  /** p 是否等于 dir 或位于其下 */
  function under(p, dir, os) {
    const k = keyOf(p, os);
    const d = keyOf(dir, os);
    return k === d || k.startsWith(d.endsWith(sepOf(os)) ? d : d + sepOf(os));
  }

  /** 改名、移动后的新路径：p 等于 from 或位于其下时替换前缀，否则返回 null（FR-2405） */
  function mapPath(p, from, to, os) {
    if (!p || !under(p, from, os)) return null;
    return TU().normalizePath(to, os) + TU().normalizePath(p, os).slice(TU().normalizePath(from, os).length);
  }

  /** 相对于工作区根目录的路径（“复制相对路径”） */
  function relative(p, base, os) {
    if (!under(p, base, os)) return p;
    return TU()
      .normalizePath(p, os)
      .slice(TU().normalizePath(base, os).length)
      .replace(/^[\\/]+/, '');
  }

  /**
   * @param {object} o
   * @param {HTMLElement} o.tree #tree
   * @param {HTMLElement} o.pane 文件页（空白处右键）
   * @param {HTMLElement} o.header 工作区标题行（拖到这里即移到根目录）
   * @param {'windows'|'macos'} o.os
   * @param {() => string|null} o.root 当前工作区根目录
   * @param {(row: HTMLElement) => Promise<void>} o.activate 单击：打开文件或展开 / 收起文件夹
   * @param {(dir: string) => Promise<HTMLElement|null>} o.expand 展开文件夹并返回其子列表
   * @param {object} o.ops create(dir, name, kind)、rename(path, name)、move(path, dir)、trash(path, dir)：成功返回 null，失败返回错误文字
   * @param {(path: string, dir: boolean) => object} o.favoriteItem 右键菜单中的收藏项
   * @param {(path: string) => void} o.reveal
   * @param {(text: string) => void} o.copy
   * @param {string} o.revealLabel
   * @param {() => void} [o.onEditEnd] 命名框关闭后（补做期间推迟的刷新）
   */
  function create(o) {
    const P = root.PlatformKeys;
    const combo = (e) => P.eventCombo(e, o.os);
    // 按键取自命令登记表（specs/027）；按键时再展开，登记表在启动后才读入
    const treeKey = (id) => P.forOs(root.Registry.keysOf(id)[0], o.os);
    let editing = null; // 当前的命名框 { li, cancel }
    o.tree.tabIndex = 0;

    const rows = () => [...o.tree.querySelectorAll('.row[data-path]')].filter((r) => r.offsetParent !== null);
    const selected = () => o.tree.querySelector('.row.selected');
    const isDir = (row) => row.dataset.dir === '1';
    const parentOf = (row) => row.parentElement.parentElement.closest('li')?.querySelector(':scope > .row')?.dataset.path || o.root();

    function select(row) {
      o.tree.querySelectorAll('.row.selected').forEach((r) => r !== row && r.classList.remove('selected'));
      if (!row) return;
      row.classList.add('selected');
      row.scrollIntoView({ block: 'nearest' });
    }

    function selectPath(p) {
      select(rows().find((r) => keyOf(r.dataset.path, o.os) === keyOf(p, o.os)) || null);
    }

    /** 内联命名框：在 host 之后（改名时替换行内名称）显示输入框与错误提示 */
    function nameBox({ li, input, onSubmit, onClose }) {
      cancelEdit();
      const error = document.createElement('div');
      error.className = 'tree-error';
      error.hidden = true;
      li.append(error);
      let busy = false;
      const close = () => {
        if (editing?.li !== li) return;
        editing = null;
        error.remove();
        onClose();
        o.onEditEnd?.();
      };
      const submit = async () => {
        if (busy) return;
        busy = true;
        const message = await onSubmit(input.value);
        busy = false;
        if (message) {
          error.textContent = message;
          error.hidden = false;
          input.focus();
        } else {
          close();
        }
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          submit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          close();
          o.tree.focus();
        }
      });
      input.addEventListener('input', () => (error.hidden = true));
      input.addEventListener('blur', () => setTimeout(() => !busy && document.activeElement !== input && close(), 0));
      editing = { li, cancel: close };
      input.focus();
    }

    function cancelEdit() {
      editing?.cancel();
    }

    const makeInput = (value) => {
      const input = document.createElement('input');
      input.className = 'tree-input';
      input.type = 'text';
      input.spellcheck = false;
      input.value = value;
      return input;
    };

    /** 新建文件或文件夹（US4-1）：命名框位于目标文件夹子列表顶部 */
    async function startCreate(dir, kind) {
      const ul = await o.expand(dir);
      if (!ul) return;
      const li = document.createElement('li');
      li.className = 'name-box';
      const row = document.createElement('div');
      row.className = 'row editing';
      row.style.paddingLeft = `${14 + Number(ul.dataset.depth || 0) * 14}px`;
      const icon = document.createElement('span');
      icon.className = 'icon';
      icon.innerHTML = kind === 'dir' ? root.Icons?.svg('chevronRight') || '▸' : '';
      const typeIcon = document.createElement('span');
      typeIcon.className = 'type-icon';
      typeIcon.innerHTML = root.Icons?.svg(kind === 'dir' ? 'folder' : 'fileText') || '';
      const input = makeInput('');
      input.placeholder = kind === 'dir' ? '文件夹名称' : '文件名称';
      row.append(icon, typeIcon, input);
      li.append(row);
      ul.querySelector(':scope > li.empty')?.remove();
      ul.prepend(li);
      const onClose = () => {
        li.remove();
        if (!ul.children.length) ul.innerHTML = '<li class="row empty">（空）</li>';
      };
      nameBox({ li, input, onSubmit: (name) => o.ops.create(dir, name, kind), onClose });
    }

    /** 重命名（US4-2）：行内名称换成输入框，文件只预选文件名部分 */
    function startRename(row) {
      const name = row.querySelector('.name');
      const input = makeInput(name.textContent);
      name.hidden = true;
      name.after(input);
      row.classList.add('editing');
      const dot = isDir(row) ? -1 : input.value.lastIndexOf('.');
      nameBox({
        li: row.parentElement,
        input,
        onSubmit: (value) => (value === name.textContent ? Promise.resolve(null) : o.ops.rename(row.dataset.path, value)),
        onClose: () => {
          input.remove();
          name.hidden = false;
          row.classList.remove('editing');
        },
      });
      input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
    }

    async function remove(row) {
      await o.ops.trash(row.dataset.path, isDir(row));
    }

    function menu(e, row) {
      e.preventDefault();
      e.stopPropagation();
      const base = o.root();
      if (!base) return;
      if (row) select(row);
      const dir = row ? (isDir(row) ? row.dataset.path : parentOf(row)) : base;
      const items = [
        { label: '新建文件', action: () => startCreate(dir, 'file') },
        { label: '新建文件夹', action: () => startCreate(dir, 'dir') },
      ];
      if (row) {
        const p = row.dataset.path;
        items.push(
          '-',
          { label: '重命名', shortcut: root.Registry.keysOf('tree-rename')[0], action: () => startRename(row) },
          { label: '删除', shortcut: root.Registry.keysOf('tree-delete')[0], action: () => remove(row) },
          '-',
          { label: o.revealLabel, action: () => o.reveal(p) },
          { label: '复制路径', action: () => o.copy(p) },
          { label: '复制相对路径', action: () => o.copy(relative(p, base, o.os)) },
          '-',
          o.favoriteItem(p, isDir(row)),
        );
      }
      ContextMenu.show(e.clientX, e.clientY, items);
    }

    // ---------------------------------------------------------------- 拖动移动（US4-3）

    function dropTarget(x, y, source) {
      const el = document.elementFromPoint(x, y);
      const header = el?.closest('#folder-name');
      const row = header ? null : el?.closest('#tree .row[data-path]');
      const dir = header ? o.root() : row && isDir(row) ? row.dataset.path : null;
      if (!dir) return null;
      // 不能拖到自身、自身的子文件夹，或它已在的文件夹
      if (under(dir, source.dataset.path, o.os) || keyOf(dir, o.os) === keyOf(parentOf(source), o.os)) return null;
      return { el: header || row, dir };
    }

    function enableDrag(row) {
      row.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || row.classList.contains('editing') || e.target.closest('button')) return;
        const start = { x: e.clientX, y: e.clientY };
        let dragging = false;
        let target = null;
        const mark = (t) => {
          target?.el.classList.remove('drop-target');
          target = t;
          target?.el.classList.add('drop-target');
        };
        const move = (ev) => {
          if (!dragging) {
            if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 4) return;
            dragging = true;
            row.classList.add('dragging');
            document.body.classList.add('tree-dragging');
          }
          mark(dropTarget(ev.clientX, ev.clientY, row));
        };
        const up = () => {
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', up);
          window.removeEventListener('pointercancel', up);
          if (!dragging) return;
          row.classList.remove('dragging');
          document.body.classList.remove('tree-dragging');
          // 松开后紧跟的 click 不应打开
          row.addEventListener('click', (c) => c.stopImmediatePropagation(), { capture: true, once: true });
          const t = target;
          mark(null);
          if (t) o.ops.move(row.dataset.path, t.dir);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
      });
    }

    /** 文件树每建立一行调用一次 */
    function attachRow(row) {
      row.addEventListener('contextmenu', (e) => menu(e, row));
      row.addEventListener('click', async (e) => {
        if (row.classList.contains('editing') || e.target.closest('button')) return;
        select(row);
        await o.activate(row);
        // 打开文件后焦点留在文件树，便于继续用键盘操作（US4-2、US4-4）
        if (document.activeElement !== o.tree && !o.tree.contains(document.activeElement)) o.tree.focus({ preventScroll: true });
      });
      enableDrag(row);
    }

    o.tree.addEventListener('keydown', (e) => {
      if (e.target !== o.tree) return;
      const c = combo(e);
      const row = selected();
      const list = rows();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const i = list.indexOf(row);
        const next = list[e.key === 'ArrowDown' ? Math.min(i + 1, list.length - 1) : Math.max(i - 1, 0)];
        if (next) select(next);
      } else if (row && c === treeKey('tree-rename')) {
        startRename(row);
      } else if (row && c === treeKey('tree-delete')) {
        remove(row);
      } else if (row && e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        o.activate(row);
      } else if (row && e.key === 'ArrowRight' && isDir(row) && !row.classList.contains('open')) {
        o.activate(row);
      } else if (row && e.key === 'ArrowLeft' && isDir(row) && row.classList.contains('open')) {
        o.activate(row);
      } else {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    });
    o.pane.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.row, #folder-name') || !o.root()) return;
      menu(e, null);
    });
    o.header.addEventListener('contextmenu', (e) => {
      if (!o.root()) return;
      e.preventDefault();
      e.stopPropagation();
      ContextMenu.show(e.clientX, e.clientY, [
        { label: '新建文件', action: () => startCreate(o.root(), 'file') },
        { label: '新建文件夹', action: () => startCreate(o.root(), 'dir') },
        '-',
        { label: o.revealLabel, action: () => o.reveal(o.root()) },
        { label: '复制路径', action: () => o.copy(o.root()) },
        '-',
        o.favoriteItem(o.root(), true),
      ]);
    });

    return {
      attachRow,
      select,
      selectPath,
      selectedPath: () => selected()?.dataset.path || null,
      startCreate,
      cancelEdit,
      /** 正在改名的行已不存在（如被外部删除）时取消改名（边界情况） */
      isEditing: () => !!editing,
      editingRowPath: () => editing?.li.querySelector(':scope > .row[data-path]')?.dataset.path || null,
    };
  }

  const api = { create, mapPath, under, relative };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FileTreeOps = api;
})(this);
