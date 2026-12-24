// 编辑器粘贴管线（specs/011、020、026、028）：处理纯文本、Inkmark 表格、富文本 HTML 与图片粘贴。
/* global CM, EditorCommands, PasteTable, HtmlToMd, TextUtils */
'use strict';

(function (root) {
  const { EditorSelection, syntaxTree } = CM;
  const PLAIN_PASTE_NODES = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'MathBlock', 'InlineMath', 'Table']);

  /** 光标或选区端点位于代码块、行内代码、数学公式或已有表格内时，不触发自动转表格（FR-2008） */
  function isPlainPasteContext(state) {
    const tree = syntaxTree(state);
    const { from, to } = state.selection.main;
    const hitAt = (pos, side) => {
      for (let n = tree.resolveInner(pos, side); n; n = n.parent) {
        if (PLAIN_PASTE_NODES.has(n.name)) return true;
      }
      return false;
    };
    return hitAt(from, -1) || hitAt(from, 1) || (to !== from && (hitAt(to, -1) || hitAt(to, 1)));
  }

  /** 在正文合适空行边界内插入 Markdown 块（表格、富文本粘贴），光标落在其下方新段落行，作为单步撤销（FR-2001、FR-2011、FR-2604） */
  function insertTableBlock(view, markdown, range = view.state.selection.main) {
    const { state } = view;
    const { from, to } = range;
    const head = state.doc.lineAt(from);
    const tail = state.doc.lineAt(to);
    const lead = from > head.from ? '\n\n' : head.number > 1 && state.doc.line(head.number - 1).text.trim() ? '\n' : '';
    const nextLine = tail.number < state.doc.lines ? state.doc.line(tail.number + 1) : null;
    const trail = to < tail.to ? '\n\n' : nextLine && !nextLine.text.trim() ? '\n' : '\n\n';
    const caret = from + lead.length + markdown.length + 2;
    EditorCommands.isolated(view, () =>
      view.dispatch({
        changes: { from, to, insert: lead + markdown + trail },
        selection: EditorSelection.cursor(caret),
        userEvent: 'input.paste',
        scrollIntoView: true,
      }),
    );
  }

  function create({ onPasteImages, savePastedImage, onStatus, onReadOnly }) {
    let nextPastePlain = false;
    // 富文本粘贴等待图片保存期间的插入位置：随文档修改映射；换入其他文档时取消（plan 设计要点 3）
    const pendingPastes = new Set();

    function pastePlainText(view, text) {
      if (!text) return;
      EditorCommands.isolated(view, () =>
        view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true }),
      );
    }

    /** 只有一个段落时插入行内，否则作为独立的块；一步撤销 */
    function insertMarkdown(view, md, inline, range) {
      if (!inline) return insertTableBlock(view, md, range);
      EditorCommands.isolated(view, () =>
        view.dispatch({
          changes: { from: range.from, to: range.to, insert: md },
          selection: EditorSelection.cursor(range.from + md.length),
          userEvent: 'input.paste',
          scrollIntoView: true,
        }),
      );
    }

    /** 尝试将剪贴板 HTML 表格转换为 GFM 表格；返回 true 表示已消费粘贴事件 */
    function tryPasteHtmlTable(view, html) {
      if (!html || !root.PasteTable || isPlainPasteContext(view.state)) return false;
      const res = PasteTable.fromHtml(html);
      if (res.kind === 'table') {
        insertTableBlock(view, res.markdown);
        if (res.merged) onStatus?.('已粘贴为表格（合并单元格已自动拆分）');
        return true;
      }
      if (res.kind === 'too-large') {
        onStatus?.('表格过大，已按纯文本粘贴');
      }
      return false;
    }

    /** 带格式内容转为 Markdown 粘贴（specs/026 FR-2601..2604）；返回 true 表示已消费粘贴事件 */
    function tryPasteRich(view, html, files = []) {
      if (!html || !root.HtmlToMd || isPlainPasteContext(view.state)) return false;
      const res = HtmlToMd.convert(html);
      if (res.kind === 'table-only') return tryPasteHtmlTable(view, html); // specs/020，行为不变
      if (res.kind === 'too-large') onStatus?.('内容过大，已按纯文本粘贴');
      if (res.kind !== 'markdown' && res.kind !== 'image-only') return false;
      // 浏览器“复制图片”：交给粘贴图片流程，保存到图片文件夹（specs/011）
      if (res.kind === 'image-only' && files.some((f) => f.type.startsWith('image/'))) return false;
      const { from, to } = view.state.selection.main;
      const pos = { from, to, cancelled: false };
      const finish = (urls) => {
        pendingPastes.delete(pos);
        if (pos.cancelled) return onStatus?.('粘贴已取消');
        const md = res.images.length ? HtmlToMd.fillImages(res.markdown, res.images, urls) : res.markdown;
        const len = view.state.doc.length;
        const range = { from: Math.min(pos.from, len), to: Math.min(pos.to, len) };
        if (md) insertMarkdown(view, md, res.inline, range);
        const failed = urls.filter((u) => !u).length;
        if (failed) onStatus?.(`${failed} 张图片无法读取，已跳过`);
      };
      if (!res.images.length) {
        finish([]);
        return true;
      }
      pendingPastes.add(pos);
      Promise.allSettled(res.images.map((img) => (savePastedImage ? savePastedImage(img) : Promise.reject()))).then((list) =>
        finish(list.map((r) => (r.status === 'fulfilled' ? r.value : null))),
      );
      return true;
    }

    function pasteHandler(e, v) {
      if (e.target?.closest?.('.im-table')) {
        nextPastePlain = false;
        return false;
      }
      if (v.state.readOnly) {
        nextPastePlain = false;
        e.preventDefault();
        onReadOnly?.();
        return true;
      }
      const plainOnly = nextPastePlain;
      nextPastePlain = false;
      const html = e.clipboardData.getData('text/html');
      const hasText = e.clipboardData.types.includes('text/plain');
      const text = hasText ? e.clipboardData.getData('text/plain') : '';
      if (plainOnly) {
        e.preventDefault();
        pastePlainText(v, text);
        return true;
      }
      const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
      // Inkmark 复制的表格（data-inkmark="table"）粘回正文时无损还原原 Markdown 表格（specs/028 US1-2）
      if (html && /data-inkmark=["']table["']/i.test(html) && text.trim() && !isPlainPasteContext(v.state)) {
        e.preventDefault();
        insertTableBlock(v, text.replace(/\r\n/g, '\n').trim());
        return true;
      }
      if (tryPasteRich(v, html, images)) {
        e.preventDefault();
        return true;
      }
      if (hasText) return false;
      if (!images.length) return false;
      e.preventDefault();
      onPasteImages(images);
      return true;
    }

    return {
      pasteHandler,
      pastePlainText,
      tryPasteRich,
      setPlainOnce() {
        nextPastePlain = true;
      },
      mapRanges(changes) {
        for (const p of pendingPastes) Object.assign(p, TextUtils.mapPasteRange(p, changes));
      },
      cancelPending() {
        for (const p of pendingPastes) p.cancelled = true;
        pendingPastes.clear();
      },
    };
  }

  root.EditorPaste = { create, isPlainPasteContext, insertTableBlock };
})(this);
