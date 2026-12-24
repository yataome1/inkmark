// 即时渲染（FR-604、FR-605）：只用装饰改变显示，文档文本不变。
// 行内元素由 ViewPlugin 按可视区域计算；块级小部件必须由 StateField 提供，按块增量更新（FR-2501）。
// 性能基准见下方“块级装饰”处的注释与 specs/025-perf-find/checklist.md（NFR-2502）。
/* global CM, Render, Anchor, Finder, TableUi, TextUtils, MarkdownHtml, BlockCache, Icons */
'use strict';

(function (root) {
  const {
    ensureSyntaxTree,
    Decoration,
    EditorSelection,
    EditorView,
    Prec,
    StateEffect,
    StateField,
    ViewPlugin,
    WidgetType,
    keymap,
    syntaxTree,
    undo,
    redo,
  } = CM;

  const refresh = StateEffect.define(); // 主题变化等需要整篇重建的场景
  const thaw = StateEffect.define(); // 拖选或输入法组合结束：按 stale 增量补算，避免整篇重建
  let dragging = false;
  let jump = null; // 最近一次大纲/目录跳转：其上方的图表异步渲染完成后要重新定位

  const JUMP_MARGIN = 16; // 标题行上方留白，避免行首的内边距被裁掉

  /** 将即时渲染模式下当前查找命中（含长表格单元格内）居中滚动到视口，并在上方异步块渲染后修正 */
  function centerMatchInDOM(view) {
    const hit = view.contentDOM?.querySelector('.im-find-current, .im-find-empty-current');
    if (!hit) return false;
    const box = view.scrollDOM.getBoundingClientRect();
    const rect = hit.getBoundingClientRect();
    if (!box.height || (!rect.width && !rect.height)) return false;
    const delta = rect.top + rect.height / 2 - (box.top + box.height / 2);
    if (Math.abs(delta) > 4) view.scrollDOM.scrollTop += delta;
    const wrap = hit.closest('.im-table-wrap');
    if (wrap && wrap.scrollWidth > wrap.clientWidth) {
      const wbox = wrap.getBoundingClientRect();
      if (rect.left < wbox.left + 8 || rect.right > wbox.right - 8) {
        wrap.scrollLeft += rect.left + rect.width / 2 - (wbox.left + wbox.width / 2);
      }
    }
    return true;
  }

  function scrollToMatch(view, pos) {
    if (typeof requestAnimationFrame !== 'function' || !view.contentDOM || !view.scrollDOM) return;
    const current = { pos, until: Date.now() + 3000, match: true };
    jump = current;
    const cancel = () => {
      if (jump === current) jump = null;
    };
    view.scrollDOM.addEventListener('wheel', cancel, { once: true, passive: true });
    view.scrollDOM.addEventListener('pointerdown', cancel, { once: true, passive: true });
    let tries = 0;
    const check = () => {
      if (jump !== current) return;
      if (centerMatchInDOM(view)) {
        if (++tries < 8) requestAnimationFrame(check);
        return;
      }
      // 命中尚未进入视口（长距离跳转时上方块高度估算偏差所致）：按实际块位置拉回视口中心
      view.requestMeasure({
        read(v) {
          const b = v.lineBlockAt(pos);
          const box = v.scrollDOM.getBoundingClientRect();
          return v.documentTop + b.top + b.height / 2 - (box.top + box.height / 2);
        },
        write(delta, v) {
          if (jump !== current) return;
          if (Math.abs(delta) > 4) v.scrollDOM.scrollTop += delta;
          if (++tries < 12) requestAnimationFrame(check);
        },
      });
    };
    requestAnimationFrame(check);
  }

  function jumpTo(view, pos) {
    const current = { pos, until: Date.now() + 3000 };
    jump = current;
    view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: JUMP_MARGIN }) });
    // 第一次滚动时上方各行或目录小部件的高度可能为估算值，滚到后排版会改变高度：之后几帧按实际位置微调
    let tries = 0;
    const check = () =>
      view.requestMeasure({
        read(v) {
          // 目标行顶端相对滚动区顶端的距离（documentTop 已计入滚动位置）
          return v.documentTop + v.lineBlockAt(pos).top - v.scrollDOM.getBoundingClientRect().top;
        },
        write(offset, v) {
          if (jump !== current) return;
          if (offset < JUMP_MARGIN - 4 || offset > JUMP_MARGIN * 3) {
            v.scrollDOM.scrollTop += offset - JUMP_MARGIN;
          }
          if (++tries < 8) requestAnimationFrame(check);
        },
      });
    requestAnimationFrame(check);
  }

  // ---------------------------------------------------------------- 语法扩展

  const isSpace = (c) => c === 32 || c === 9 || c === 10 || Number.isNaN(c) || c === -1;

  const HighlightDelim = { resolve: 'Highlight', mark: 'HighlightMark' };
  const FRONT_MATTER_READ = 65537; // 多读一个字符，frontMatter 才能知道 64KB 处是否被截断

  const syntax = {
    remove: ['Superscript', 'Subscript', 'Emoji'], // 与 [^1] 脚注冲突，且 0.2.x 不支持
    defineNodes: [
      { name: 'InlineMath' },
      { name: 'InlineMathMark' },
      { name: 'MathBlock', block: true },
      { name: 'FrontMatter', block: true },
      { name: 'Highlight' },
      { name: 'HighlightMark' },
    ],
    parseInline: [
      {
        name: 'InlineMath',
        parse(cx, next, pos) {
          if (next !== 36 || cx.char(pos + 1) === 36) return -1;
          const first = cx.char(pos + 1);
          if (isSpace(first) || (first >= 48 && first <= 57)) return -1;
          for (let i = pos + 1; i < cx.end; i++) {
            const c = cx.char(i);
            if (c === 10) return -1;
            if (c === 92) i++;
            else if (c === 36) {
              if (isSpace(cx.char(i - 1))) return -1;
              return cx.addElement(
                cx.elt('InlineMath', pos, i + 1, [cx.elt('InlineMathMark', pos, pos + 1), cx.elt('InlineMathMark', i, i + 1)]),
              );
            }
          }
          return -1;
        },
      },
      {
        name: 'Highlight',
        parse(cx, next, pos) {
          if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61) return -1;
          return cx.addDelimiter(HighlightDelim, pos, pos + 2, !isSpace(cx.char(pos + 2)), !isSpace(cx.char(pos - 1)));
        },
      },
    ],
    parseBlock: [
      {
        // specs/023 FR-2301：lezer 只能预读一行，借运行时的 cx.input 读出文档开头判定结束行（research.md）
        name: 'FrontMatter',
        before: 'HorizontalRule',
        parse(cx, line) {
          if (cx.lineStart !== 0 || cx.depth !== 1 || typeof cx.input?.read !== 'function') return false;
          if (!/^(---|\+\+\+)\s*$/.test(line.text)) return false;
          const fm = TextUtils.frontMatter(cx.input.read(0, Math.min(cx.input.length, FRONT_MATTER_READ)));
          if (!fm) return false;
          while (cx.lineStart + line.text.length < fm.end && cx.nextLine());
          cx.nextLine();
          cx.addElement(cx.elt('FrontMatter', 0, fm.end));
          return true;
        },
      },
      {
        name: 'MathBlock',
        before: 'FencedCode',
        parse(cx, line) {
          if (!line.text.slice(line.pos).startsWith('$$')) return false;
          const from = cx.lineStart + line.pos;
          const rest = line.text.slice(line.pos + 2);
          const single = rest.indexOf('$$');
          if (single !== -1) {
            if (rest.slice(single + 2).trim()) return false;
            cx.addElement(cx.elt('MathBlock', from, cx.lineStart + line.pos + 2 + single + 2));
            cx.nextLine();
            return true;
          }
          // 预检后续是否存在闭合 $$，避免用户刚敲下 $$ 时吞掉整篇下半文档
          if (typeof cx.input?.read === 'function') {
            const after = cx.lineStart + line.text.length;
            const tail = cx.input.read(after, Math.min(cx.input.length, after + FRONT_MATTER_READ));
            if (!/\n[ \t]*\$\$[ \t]*(?:\n|$)/.test(tail)) return false;
          }
          let end = cx.lineStart + line.text.length;
          while (cx.nextLine()) {
            end = cx.lineStart + line.text.length;
            if (line.text.slice(line.pos).trimEnd() === '$$') {
              cx.nextLine();
              break;
            }
          }
          cx.addElement(cx.elt('MathBlock', from, end));
          return true;
        },
        endLeaf: (_cx, line) => line.text.slice(line.pos).startsWith('$$'),
      },
    ],
  };

  /** 第一个结束位置不早于 pos 的匹配下标（matches 按位置排序且互不重叠） */
  function firstMatchAt(matches, pos) {
    let lo = 0;
    let hi = matches.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (matches[mid].to < pos) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  const touches = (sel, from, to) => sel.ranges.some((r) => r.from <= to && r.to >= from);

  /** Front Matter（位于 0…to）是否展开：光标或选区触及，或查找的当前匹配在其中 */
  const frontMatterOpen = (state, to, matches = Finder.ranges(state)) =>
    touches(state.selection, 0, to) || matches.some((m) => m.current && m.from < to);

  /** GitHub 风格提示块（specs/023 FR-2303）：引用块第一段的第一行恰好为 [!TYPE] 时返回 { type, from, to }（标记区间） */
  function alertOf(doc, quote) {
    let c = quote.firstChild;
    while (c && c.name === 'QuoteMark') c = c.nextSibling;
    if (!c || c.name !== 'Paragraph') return null;
    const text = doc.sliceString(c.from, doc.lineAt(c.from).to);
    const type = MarkdownHtml.alertType(text);
    return type && { type, from: c.from, to: c.from + text.trimEnd().length };
  }

  /** 表格区间内的匹配 */
  function matchesIn(matches, from, to) {
    const out = [];
    for (let i = firstMatchAt(matches, from); i < matches.length && matches[i].from <= to; i++) out.push(matches[i]);
    return out;
  }

  // ---------------------------------------------------------------- 小部件

  const imageSizes = new Map();

  class ImageWidget extends WidgetType {
    constructor(src, alt, imageUrl, active = false) {
      super();
      this.src = src;
      this.alt = alt;
      this.imageUrl = imageUrl;
      this.active = active;
    }
    eq(o) {
      return o.src === this.src && o.alt === this.alt && o.active === this.active;
    }
    toDOM() {
      const img = document.createElement('img');
      img.className = this.active ? 'im-image im-image-active' : 'im-image';
      img.alt = this.alt;
      img.dataset.source = this.src;
      const size = imageSizes.get(this.src);
      if (size) {
        img.width = size.width; // 激活/未激活切换时占位不变，不跳动（FR-606）
        img.style.aspectRatio = `${size.width} / ${size.height}`;
      }
      img.onload = () => imageSizes.set(this.src, { width: img.naturalWidth, height: img.naturalHeight });
      this.imageUrl(this.src).then(
        (url) => {
          if (url) img.src = url;
          else img.classList.add('im-broken');
        },
        () => img.classList.add('im-broken'),
      );
      img.onerror = () => img.classList.add('im-broken');
      return img;
    }
    ignoreEvent() {
      return false;
    }
  }

  class MathWidget extends WidgetType {
    constructor(source, active = false) {
      super();
      this.source = source;
      this.active = active;
    }
    eq(o) {
      return o.source === this.source && o.active === this.active;
    }
    toDOM() {
      const el = document.createElement('span');
      el.className = this.active ? 'im-math im-math-preview' : 'im-math';
      el.dataset.source = this.source;
      Render.renderMath(el, this.source, false);
      return el;
    }
    ignoreEvent() {
      return false;
    }
  }

  class TextWidget extends WidgetType {
    constructor(cls, text) {
      super();
      this.cls = cls;
      this.text = text;
    }
    eq(o) {
      return o.cls === this.cls && o.text === this.text;
    }
    toDOM() {
      const el = document.createElement('span');
      el.className = this.cls;
      el.textContent = this.text;
      return el;
    }
    ignoreEvent() {
      return false;
    }
  }

  /** 提示块标题：自绘图标与中文标题，替换 [!TYPE] 标记（光标不在块内时） */
  class AlertTitleWidget extends WidgetType {
    constructor(type) {
      super();
      this.type = type;
    }
    eq(o) {
      return o.type === this.type;
    }
    toDOM() {
      const el = document.createElement('span');
      el.className = 'im-alert-title';
      const { icon, title } = MarkdownHtml.ALERTS[this.type];
      el.innerHTML = icon; // 固定常量
      el.append(title);
      return el;
    }
    ignoreEvent() {
      return false;
    }
  }

  class BreakWidget extends WidgetType {
    eq() {
      return true;
    }
    toDOM() {
      return document.createElement('br');
    }
  }

  class CheckboxWidget extends WidgetType {
    constructor(checked) {
      super();
      this.checked = checked;
    }
    eq(o) {
      return o.checked === this.checked;
    }
    toDOM(view) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.className = 'im-check';
      box.checked = this.checked;
      box.disabled = view.state.readOnly;
      box.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (view.state.readOnly) return;
        const pos = view.posAtDOM(box) + 1;
        view.dispatch({ changes: { from: pos, to: pos + 1, insert: this.checked ? ' ' : 'x' } });
      });
      return box;
    }
    ignoreEvent() {
      return true;
    }
  }

  const svgDone = new Map(); // 已渲染的 SVG 与高度：激活/未激活切换时同步显示，不闪烁

  /** 获取块级可视化元素（Mermaid / 块级公式）对应的文档范围与源码（specs/031） */
  function blockInfoAt(view, el) {
    if (!el) return null;
    const kind = el.classList.contains('im-mermaid') ? 'mermaid' : el.classList.contains('im-math') ? 'math' : null;
    if (!kind) return null;
    const pos = view.posAtDOM(el);
    let from = pos;
    let to = pos;
    view.state.field(blocks).deco.between(pos, pos, (f, t, d) => {
      if (d.spec.widget instanceof BlockWidget) {
        from = f;
        to = t;
      }
    });
    return { kind, from, to, source: el.dataset.source || '', view };
  }

  /** 块公式与 Mermaid：浏览态防误触（specs/031 FR-3101/FR-3102），仅通过悬停编辑按钮、双击或右键打开分栏弹窗 */
  class BlockWidget extends WidgetType {
    constructor(kind, source, theme, onEditBlock = null, onCopyBlock = null, readOnly = false, onCopyBlockImage = null) {
      super();
      this.kind = kind;
      this.source = source;
      this.theme = theme;
      this.onEditBlock = onEditBlock;
      this.onCopyBlock = onCopyBlock;
      this.readOnly = readOnly;
      this.onCopyBlockImage = onCopyBlockImage;
    }
    eq(o) {
      return o.kind === this.kind && o.source === this.source && o.theme === this.theme && o.readOnly === this.readOnly;
    }
    get key() {
      return `${this.theme}\n${this.source}`;
    }
    get estimatedHeight() {
      return this.kind === 'mermaid' ? svgDone.get(this.key)?.height || 240 : 72;
    }
    paint(el, body, view) {
      if (this.kind === 'math') {
        Render.renderMath(body, this.source, true);
        return;
      }
      const done = svgDone.get(this.key);
      if (done) {
        body.innerHTML = done.svg;
        return;
      }
      Render.renderMermaid(this.source, this.theme).then(
        (svg) => {
          if (el.dataset.source !== this.source) return;
          body.innerHTML = svg;
          body.classList.remove('im-error');
          svgDone.set(this.key, { svg, height: el.offsetHeight });
          view.requestMeasure();
          if (jump && Date.now() < jump.until) {
            if (jump.match) scrollToMatch(view, jump.pos);
            else view.dispatch({ effects: EditorView.scrollIntoView(jump.pos, { y: 'start' }) });
          }
        },
        (err) => {
          if (el.dataset.source !== this.source) return;
          body.classList.add('im-error');
          body.textContent = `图表错误：${err.message || err}`;
          view.requestMeasure();
        },
      );
    }
    triggerEdit(el, view) {
      if (view.state.readOnly || !this.onEditBlock) return;
      const info = blockInfoAt(view, el);
      if (info) this.onEditBlock(info);
    }
    toDOM(view) {
      const el = document.createElement('div');
      el.className = `im-block im-${this.kind}`;
      el.dataset.source = this.source;
      const body = document.createElement('div');
      body.className = 'im-block-body';
      const toolbar = document.createElement('div');
      toolbar.className = 'im-block-toolbar';
      const svgIcon = (name) => (typeof Icons !== 'undefined' ? Icons.svg(name) : '');

      if (!view.state.readOnly && this.onEditBlock) {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'im-block-btn im-block-edit';
        const editLabel = this.kind === 'mermaid' ? '编辑图表' : '编辑公式';
        editBtn.title = editLabel;
        editBtn.setAttribute('aria-label', editLabel);
        editBtn.innerHTML = svgIcon('edit');
        editBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        editBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.triggerEdit(el, view);
        });
        toolbar.append(editBtn);
      }

      if (this.onCopyBlock) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'im-block-btn im-block-copy';
        copyBtn.title = '复制源码';
        copyBtn.setAttribute('aria-label', '复制源码');
        copyBtn.innerHTML = svgIcon('copy');
        copyBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        copyBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.onCopyBlock(el.dataset.source, this.kind);
        });
        toolbar.append(copyBtn);
      }

      if (this.onCopyBlockImage) {
        const imgBtn = document.createElement('button');
        imgBtn.type = 'button';
        imgBtn.className = 'im-block-btn im-block-copy-image';
        imgBtn.title = '复制为图片';
        imgBtn.setAttribute('aria-label', '复制为图片');
        imgBtn.innerHTML = svgIcon('image');
        imgBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        imgBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          this.onCopyBlockImage(el);
        });
        toolbar.append(imgBtn);
      }

      if (toolbar.childElementCount) {
        const anchor = document.createElement('div');
        anchor.className = 'im-block-toolbar-anchor';
        anchor.append(toolbar);
        el.append(anchor);
      }
      el.append(body);

      const done = this.kind === 'mermaid' && svgDone.get(this.key);
      if (done) el.style.minHeight = `${done.height}px`;
      this.paint(el, body, view);

      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('.im-block-toolbar')) return;
        e.preventDefault();
      });
      el.addEventListener('dblclick', (e) => {
        if (e.target.closest('.im-block-toolbar')) return;
        e.preventDefault();
        this.triggerEdit(el, view);
      });
      return el;
    }
    updateDOM(el, view) {
      if (!el.classList.contains(`im-${this.kind}`)) return false;
      const body = el.querySelector('.im-block-body');
      if (!body) return false;
      el.dataset.source = this.source;
      clearTimeout(el.paintTimer);
      if (this.kind === 'math') this.paint(el, body, view);
      else el.paintTimer = setTimeout(() => this.paint(el, body, view), 300);
      return true;
    }
    ignoreEvent() {
      return true;
    }
  }

  /** 收起的 Front Matter（FR-2301）：一行“属性 · N 项”；单击把光标放进首个键所在行，展开原文 */
  class FrontMatterWidget extends WidgetType {
    constructor(keys, caretOffset) {
      super();
      this.keys = keys;
      this.caretOffset = caretOffset;
    }
    eq(o) {
      return o.keys === this.keys && o.caretOffset === this.caretOffset;
    }
    get estimatedHeight() {
      return 32;
    }
    toDOM(view) {
      const el = document.createElement('div');
      el.className = 'im-frontmatter-block';
      el.textContent = `属性 · ${this.keys} 项`;
      el.title = '单击展开';
      el.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        view.dispatch({ selection: { anchor: view.posAtDOM(el) + this.caretOffset } });
        view.focus();
      });
      return el;
    }
    ignoreEvent() {
      return true;
    }
  }

  class TocWidget extends WidgetType {
    constructor(headings) {
      super();
      this.headings = headings;
    }
    eq(o) {
      return this.key === o.key;
    }
    get key() {
      // 不含位置：上方的编辑只移动标题位置，目录内容不变，不需要重绘
      return JSON.stringify(this.headings.map((h) => [h.level, h.text]));
    }
    get estimatedHeight() {
      return Math.max(32, this.headings.length * 28 + 16);
    }
    toDOM(view) {
      const el = document.createElement('div');
      el.className = 'im-block im-toc';
      this.headings.forEach((h, i) => {
        const a = document.createElement('div');
        a.textContent = h.text;
        a.style.paddingLeft = `${(h.level - 1) * 20}px`;
        a.addEventListener('mousedown', (e) => {
          e.preventDefault();
          jumpTo(view, headingsOf(view.state, syntaxTree(view.state))[i].from);
        });
        el.append(a);
      });
      return el;
    }
    ignoreEvent() {
      return true;
    }
  }

  // ---------------------------------------------------------------- 表格

  /** 由语法树得到行列模型：每格记录源码区间，空单元格记录两竖线之间的间隙 */
  function tableModel(state, table) {
    const rows = [];
    let aligns = [];
    for (let row = table.firstChild; row; row = row.nextSibling) {
      if (row.name === 'TableDelimiter') {
        aligns = state
          .sliceDoc(row.from, row.to)
          .replace(/^\s*\|/, '')
          .replace(/\|\s*$/, '')
          .split('|')
          .map((d) => {
            const s = d.trim();
            return s.startsWith(':') && s.endsWith(':') ? 'center' : s.endsWith(':') ? 'right' : s.startsWith(':') ? 'left' : '';
          });
      } else if (row.name === 'TableHeader' || row.name === 'TableRow') {
        const cells = [];
        let gapFrom = row.from;
        let cell = null;
        let sawPipe = false;
        const flush = (gapTo) => {
          if (cell) cells.push({ from: cell.from, to: cell.to, text: state.sliceDoc(cell.from, cell.to) });
          else if (sawPipe || gapTo > gapFrom) cells.push({ gapFrom, gapTo, text: '' });
          cell = null;
        };
        for (let c = row.firstChild; c; c = c.nextSibling) {
          if (c.name === 'TableCell') cell = c;
          else if (c.name === 'TableDelimiter') {
            if (c.from > row.from || cell) flush(c.from);
            sawPipe = true;
            gapFrom = c.to;
          }
        }
        if (cell) flush(row.to);
        rows.push(cells);
      }
    }
    return { rows, aligns };
  }

  /** 在排版后的单元格文本节点上加查找高亮；marks 为相对可见文字的偏移，公式不参与计数（FR-610） */
  function applyCellMarks(td, marks) {
    const walker = document.createTreeWalker(td, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => (n.parentElement.closest('.katex') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
    });
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
    let offset = 0;
    for (const node of nodes) {
      const start = offset;
      offset += node.length;
      // 从后往前切分，前面的下标不受影响
      for (const m of [...marks].reverse()) {
        const from = Math.max(m.from - start, 0);
        const to = Math.min(m.to - start, node.length);
        if (from >= to) continue;
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
        const span = document.createElement('span');
        span.className = m.current ? 'im-find-current' : 'im-find';
        range.surroundContents(span);
      }
    }
  }

  function paintCell(td, cell) {
    td.innerHTML = Render.renderInline(cell.text);
    if (cell.marks?.length) applyCellMarks(td, cell.marks);
  }

  class TableWidget extends WidgetType {
    constructor(source, model) {
      super();
      this.source = source;
      this.model = model;
      // 构造时算好：比较时只比字符串（specs/025）
      this.marksKey = JSON.stringify(model.rows.map((cells) => cells.map((c) => c.marks)));
    }
    eq(o) {
      return o.source === this.source && o.marksKey === this.marksKey;
    }
    get estimatedHeight() {
      return this.model.rows.length * 38 + 16;
    }
    cellElements(dom) {
      return [...dom.rows].map((tr) => [...tr.cells]);
    }
    showCell(td, cell) {
      if (document.activeElement === td) {
        // 正在编辑：只差首尾空白时不动编辑框；确实不同（如撤销）时重设，光标放到变化片段末尾
        if (root.TableUtils.sameCellText(td.textContent, cell.text)) return;
        const prev = td.textContent;
        const next = cell.text;
        let pre = 0;
        while (pre < prev.length && pre < next.length && prev[pre] === next[pre]) pre++;
        let suf = 0;
        while (suf < prev.length - pre && suf < next.length - pre && prev[prev.length - 1 - suf] === next[next.length - 1 - suf]) suf++;
        const at = next.length - suf;
        td.textContent = next;
        if (td.firstChild) getSelection().collapse(td.firstChild, Math.min(at, next.length));
      } else {
        paintCell(td, cell);
      }
    }
    fill(dom, view) {
      const columns = this.model.rows[0].length;
      dom.replaceChildren();
      this.model.rows.forEach((cells, r) => {
        const tr = dom.insertRow();
        for (let c = 0; c < columns; c++) {
          const td = document.createElement(r === 0 ? 'th' : 'td');
          if (this.model.aligns[c]) td.style.textAlign = this.model.aligns[c];
          td.dataset.r = r;
          td.dataset.c = c;
          tr.append(td);
          if (cells[c]) {
            td.contentEditable = view.state.readOnly ? 'false' : 'plaintext-only';
            paintCell(td, cells[c]);
          }
        }
      });
      dom.widget = this;
      dom.view = view;
    }
    toDOM(view) {
      // 外层用内边距留白：CodeMirror 不计入小部件的外边距，位置映射会错位
      const wrap = document.createElement('div');
      wrap.className = 'im-table-wrap';
      const dom = document.createElement('table');
      dom.className = 'im-table';
      wrap.append(dom);
      this.fill(dom, view);
      TableUi.attach(wrap);
      const cellOf = (td) => dom.widget.model.rows[td.dataset.r][td.dataset.c];
      const commit = (td) => {
        const cell = cellOf(td);
        if (!cell) return;
        if (root.TableUtils.sameCellText(td.textContent, cell.text)) return;
        const text = root.TableUtils.cellSource(td.textContent).trim();
        // FR-602：只替换这个单元格的源码，其他单元格的空格排版不动
        const changes =
          cell.gapFrom === undefined
            ? { from: cell.from, to: cell.to, insert: text }
            : { from: cell.gapFrom, to: cell.gapTo, insert: ` ${text} ` };
        view.dispatch({ changes, userEvent: 'input.type' });
      };
      const cellCaret = (td) => {
        const sel = getSelection();
        if (!sel || !sel.rangeCount) return 0;
        if (sel.focusNode === td) return sel.focusOffset ? td.textContent.length : 0;
        if (td.contains(sel.focusNode)) return sel.focusOffset;
        return td.textContent.length;
      };
      dom.addEventListener('mousedown', (e) => {
        const td = e.target.closest('td,th');
        if (td) td._savedCaret = null;
      });
      dom.addEventListener('focusin', (e) => {
        const td = e.target.closest('td,th');
        const cell = td && cellOf(td);
        if (!cell) return;
        const saved = td._savedCaret;
        td._savedCaret = null;
        td.textContent = cell.text;
        // 窗口失焦（如截图/切窗）后切回同一单元格时恢复原光标，不跳回最左侧
        if (saved && saved.text === cell.text && td.firstChild) {
          getSelection().collapse(td.firstChild, Math.min(saved.at, cell.text.length));
        }
      });
      dom.addEventListener('focusout', (e) => {
        const td = e.target.closest('td,th');
        const cell = td && cellOf(td);
        if (!cell) return;
        td._savedCaret = { at: cellCaret(td), text: cell.text };
        paintCell(td, cell);
      });
      dom.addEventListener('input', (e) => {
        if (!e.isComposing) commit(e.target.closest('td,th'));
      });
      dom.addEventListener('compositionend', (e) => commit(e.target.closest('td,th')));
      dom.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          // Shift+Enter 在表格单元格内插入 <br> 换行（specs/020 FR-2005），不影响 Mod+Enter 插入新行
          if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && !view.state.readOnly) {
            const td = e.target.closest('td,th');
            if (td && cellOf(td)) {
              document.execCommand('insertText', false, '<br>');
              commit(td);
            }
          }
        }
        const key = e.key.toLowerCase();
        // macOS 为 ⌘Z / ⇧⌘Z（specs/015）
        const mod = root.PlatformKeys?.currentOs() === 'macos' ? e.metaKey : e.ctrlKey;
        if (mod && (key === 'z' || key === 'y')) {
          e.preventDefault();
          const savedTop = view.scrollDOM.scrollTop;
          const activeTd = e.target.closest('td,th');
          if (key === 'z' && !e.shiftKey) undo(view);
          else redo(view);
          // 单元格内撤销/重做不跳回文档旧选区（通常是顶部位置 0）
          if (activeTd && dom.contains(activeTd) && document.activeElement === activeTd) {
            view.scrollDOM.scrollTop = savedTop;
            requestAnimationFrame(() => {
              if (document.activeElement === activeTd) view.scrollDOM.scrollTop = savedTop;
            });
          }
        }
      });
      return wrap;
    }
    updateDOM(wrap, view) {
      const dom = wrap.firstChild;
      const same = dom.rows.length === this.model.rows.length && dom.rows[0]?.cells.length === this.model.rows[0].length;
      if (!same) {
        const focused = dom.contains(document.activeElement);
        this.fill(dom, view);
        if (focused) TableUi.restoreFocus(wrap);
        return true;
      }
      const old = dom.widget;
      dom.widget = this;
      this.cellElements(dom).forEach((tds, r) =>
        tds.forEach((td, c) => {
          const cell = this.model.rows[r][c];
          td.style.textAlign = this.model.aligns[c] || '';
          const prev = old.model.rows[r][c];
          if (cell && (cell.text !== prev?.text || JSON.stringify(cell.marks) !== JSON.stringify(prev?.marks))) this.showCell(td, cell);
        }),
      );
      return true;
    }
    ignoreEvent() {
      return true;
    }
  }

  // ---------------------------------------------------------------- 块级装饰（StateField）

  const mermaidTheme = () => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default');

  function headingsOf(state, tree) {
    const out = [];
    tree.iterate({
      enter(n) {
        const m = /^(?:ATX|Setext)Heading(\d)$/.exec(n.name);
        if (!m) return !['Paragraph', 'FencedCode', 'Table'].includes(n.name);
        // 目录显示纯文本，与大纲一致；ATX 结尾的 # 须与文字隔开空格才是标记（如 “C#” 保留）
        const text = TextUtils.stripInline(
          state
            .sliceDoc(n.from, n.to)
            .split('\n')[0]
            .replace(/^#{1,6}(?:[ \t]+|$)/, '')
            .replace(/(?:^|[ \t]+)#+[ \t]*$/, ''),
        );
        out.push({ level: Number(m[1]), text, from: n.from });
        return false;
      },
    });
    return out;
  }

  // 围栏行折叠为零高度：跨换行的替换装饰会让鼠标点击定位到错误的行
  const HIDDEN_LINE = Decoration.line({ class: 'im-fence-hidden' });

  // ---- 块级装饰按块增量更新（specs/025 FR-2501）
  // 产生块级装饰的节点（“块”）：FrontMatter、MathBlock、FencedCode、Table、[TOC] 段落；列表与引用只是容器。
  // 每个事务只重算脏区间内的块：修改区间、新旧选区、变化了的查找匹配、结构（块边界）有变化之处；
  // 其余块的装饰原样保留。主题切换等 refresh 仍整篇重建。
  // 性能基准：node scripts/bench-docs.mjs 生成文档，swift scripts/bench-webkit.swift 运行 scripts/bench-probe.js 测量（--verify 对拍），方法与结果见 specs/025-perf-find/checklist.md；
  // 修改本文件、anchor.js、find.js 后须重测，p95 退化超过 20% 视为缺陷（NFR-2502）。
  const CONTAINERS = new Set(['Document', 'Blockquote', 'BulletList', 'OrderedList', 'ListItem']);
  const BLOCKS = new Set(['FrontMatter', 'MathBlock', 'FencedCode', 'Table']);
  const isToc = (doc, n) => n.name === 'Paragraph' && n.to - n.from === 5 && /^\[toc\]$/i.test(doc.sliceString(n.from, n.to));

  /** 与 [from, to] 相交的块，按位置顺序 */
  function eachBlock(state, tree, from, to, fn) {
    const { doc } = state;
    tree.iterate({
      from,
      to,
      enter(n) {
        if (CONTAINERS.has(n.name)) return true;
        if (BLOCKS.has(n.name) || isToc(doc, n)) fn(n);
        return false;
      },
    });
  }

  /** 从 from 起按位置依次把块（含 from 处所在的块）交给 fn，fn 返回 false 时停止；用游标，可提前结束 */
  function scanBlocks(state, tree, from, fn) {
    const { doc } = state;
    const c = tree.cursor();
    c.moveTo(from, 1);
    while (!CONTAINERS.has(c.name) && c.parent());
    let ok = c.childAfter(from - 1) || c.next(false);
    while (ok) {
      if (c.to < from) ok = c.next(false);
      else if (CONTAINERS.has(c.name)) ok = c.next(true);
      else {
        if ((BLOCKS.has(c.name) || isToc(doc, c)) && fn(c) === false) return;
        ok = c.next(false);
      }
    }
  }

  function blockContext(state, tree, typing = null) {
    const ctx = {
      state,
      doc: state.doc,
      selection: state.selection,
      matches: Finder.ranges(state),
      theme: mermaidTheme(),
      typing,
      _headings: null,
      get headings() {
        return (this._headings ??= headingsOf(state, tree));
      },
    };
    return ctx;
  }

  /** 查找选区光标所在的可视化源码块（MathBlock 或已闭合 mermaid），用于手打时不立即收起（specs/031） */
  function visualBlockAt(state, tree, pos) {
    const { doc } = state;
    let hit = null;
    eachBlock(state, tree, pos, pos, (n) => {
      if (n.name === 'MathBlock') {
        hit = { from: doc.lineAt(n.from).from, to: doc.lineAt(n.to).to };
      } else if (n.name === 'FencedCode') {
        const info = n.node.getChild('CodeInfo');
        const lang = info ? doc.sliceString(info.from, info.to).trim().toLowerCase() : '';
        if (lang === 'mermaid') hit = { from: doc.lineAt(n.from).from, to: doc.lineAt(n.to).to };
      }
    });
    return hit;
  }

  let blockCallbacks = { onEditBlock: null, onCopyBlock: null, onCopyBlockImage: null };

  /** 一个块的装饰（规则与 0.13.2 的整篇重建相同），追加到 out */
  function blockDeco(n, ctx, out) {
    const { state, doc, selection, matches, typing } = ctx;
    const isTyping = (from, to) => !!typing && from <= typing.to && to >= typing.from;
    const showBlock = (kind, source) => {
      const from = doc.lineAt(n.from).from;
      const to = doc.lineAt(n.to).to;
      if (isTyping(from, to)) return;
      const widget = new BlockWidget(
        kind,
        source,
        ctx.theme,
        blockCallbacks.onEditBlock,
        blockCallbacks.onCopyBlock,
        !!state.readOnly,
        blockCallbacks.onCopyBlockImage,
      );
      out.push(Decoration.replace({ widget, block: true }).range(from, to));
    };
    if (n.name === 'FrontMatter') {
      // 光标、选区或查找的当前匹配在区段内时展开，否则收起（US1-2、spec 边界情况）
      if (!frontMatterOpen(state, n.to, matches)) {
        const text = doc.sliceString(n.from, n.to);
        const fm = TextUtils.frontMatter(text);
        const caret = Math.min(text.indexOf('\n') + 1, text.length);
        out.push(Decoration.replace({ widget: new FrontMatterWidget(fm ? fm.keys : 0, caret), block: true }).range(n.from, n.to));
      }
    } else if (n.name === 'MathBlock') {
      const text = doc.sliceString(n.from, n.to);
      if (text.length >= 4 && text.trimEnd().endsWith('$$')) {
        const source = text.replace(/^\$\$\s*/, '').replace(/\s*\$\$\s*$/, '');
        showBlock('math', source);
      }
    } else if (n.name === 'FencedCode') {
      const node = n.node;
      const first = doc.lineAt(n.from);
      const info = node.getChild('CodeInfo');
      const code = node.getChild('CodeText');
      const lang = info ? doc.sliceString(info.from, info.to).trim().toLowerCase() : '';
      const closing = node.lastChild;
      const closed = closing && closing.name === 'CodeMark' && closing.from !== node.firstChild.from;
      if (lang === 'mermaid' && code && closed) {
        showBlock('mermaid', doc.sliceString(code.from, code.to));
      } else if (code && !touches(selection, n.from, n.to)) {
        out.push(HIDDEN_LINE.range(first.from));
        if (closed) {
          out.push(HIDDEN_LINE.range(doc.lineAt(closing.from).from));
        }
      }
    } else if (n.name === 'Table') {
      const from = doc.lineAt(n.from).from;
      const to = doc.lineAt(n.to).to;
      const model = tableModel(state, n.node);
      const cells = model.rows.flat();
      const found = matchesIn(matches, from, to);
      for (const c of cells) {
        const base = c.from === undefined ? 0 : Finder.toVisible(state, c.from);
        c.marks =
          c.from === undefined
            ? []
            : found
                .filter((m) => c.from <= m.from && m.to <= c.to)
                .map((m) => ({ from: m.vFrom - base, to: m.vTo - base, current: !!m.current }));
      }
      if (model.rows.length && model.rows[0].length) {
        out.push(Decoration.replace({ widget: new TableWidget(doc.sliceString(from, to), model), block: true }).range(from, to));
      }
    } else if (isToc(doc, n) && !touches(selection, n.from, n.to)) {
      out.push(Decoration.replace({ widget: new TocWidget(ctx.headings), block: true }).range(n.from, n.to));
    }
  }

  /**
   * 增量重扫的起点。修改会改变它上方紧邻段落的解析：GFM 表格分隔行把上一行变成表头并结束其上的段落
   * （使普通的“[toc]”行成为目录块），setext 标题下划线把整段变成标题。因此从修改前一行所在块、
   * 以及与它之间没有空行的前一个块开始；再往前隔着空行的块不受影响。跨过修改处的旧块（Front Matter、
   * 围栏等）结束行变化时整块重新解释，也从它的开头开始。
   */
  function rescanStart(state, tree, entries, pos) {
    const { doc } = state;
    const line = doc.lineAt(pos);
    let start = line.number > 1 ? doc.line(line.number - 1).from : 0;
    let node = tree.resolveInner(start, 1);
    while (node.parent && !CONTAINERS.has(node.parent.name)) node = node.parent;
    if (!CONTAINERS.has(node.name)) {
      start = Math.min(start, node.from);
      const prev = node.prevSibling;
      if (prev && doc.lineAt(prev.to).number + 1 >= doc.lineAt(node.from).number) start = Math.min(start, prev.from);
    }
    // 旧条目中起点之前（或跨过起点）的最后一个也一起重扫：rescan 从已知条目开始对照；跨过起点的块
    // （如 Front Matter 的结束行被删）整块可能解释为别的结构（不用 findLast：Safari 15.4 才支持）
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].from < start) {
        start = entries[i].from;
        break;
      }
    }
    // Front Matter 的判定会读到 lezer 不知道的后文（syntax.parseBlock），复用旧树时它可能在远处修改后才出现或消失
    const top = tree.topNode.firstChild;
    const fmNow = top && top.name === 'FrontMatter' ? `${top.from}-${top.to}` : '';
    const fmBefore = entries.length && entries[0].name === 'FrontMatter' ? `${entries[0].from}-${entries[0].to}` : '';
    if (fmNow !== fmBefore) return 0;
    return doc.lineAt(start).from;
  }

  const entryOf = (doc, n) => ({ from: n.from, to: n.to, name: n.name === 'Paragraph' ? 'Toc' : n.name });

  /** 整篇重建：初始、refresh 与对拍用 */
  function rebuildAll(state, typing = null) {
    const tree = syntaxTree(state);
    const ctx = blockContext(state, tree, typing);
    const out = [];
    const entries = [];
    eachBlock(state, tree, 0, state.doc.length, (n) => {
      entries.push(entryOf(state.doc, n));
      blockDeco(n, ctx, out);
    });
    return { deco: Decoration.set(out, true), entries, stale: [], typing };
  }

  /** 只映射不重算（输入法组合、拖选中）：涉及的区间记为待重算，下一次正常更新时补上 */
  function mapOnly(value, tr) {
    const { changes } = tr;
    const stale = value.stale.map((r) => ({ from: changes.mapPos(r.from, 1), to: changes.mapPos(r.to, -1) }));
    changes.iterChangedRanges((_fA, _tA, fB, tB) => stale.push({ from: fB, to: tB }));
    for (const r of tr.startState.selection.ranges) stale.push({ from: changes.mapPos(r.from, -1), to: changes.mapPos(r.to, 1) });
    for (const r of tr.state.selection.ranges) stale.push({ from: r.from, to: r.to });
    const typing = value.typing ? { from: changes.mapPos(value.typing.from, -1), to: changes.mapPos(value.typing.to, 1) } : null;
    return { deco: value.deco.map(changes), entries: BlockCache.mapEntries(value.entries, (p, a) => changes.mapPos(p, a)), stale, typing };
  }

  function incremental(value, tr, treeChanged, findChanged) {
    const { state, changes } = tr;
    const { doc } = state;
    const tree = syntaxTree(state);
    const clamp = (p) => Math.max(0, Math.min(p, doc.length));
    const lines = (from, to) => ({ from: doc.lineAt(clamp(Math.min(from, to))).from, to: doc.lineAt(clamp(Math.max(from, to))).to });
    const dirty = [];
    let { deco, entries } = value;
    if (tr.docChanged) {
      deco = deco.map(changes);
      entries = BlockCache.mapEntries(entries, (p, a) => changes.mapPos(p, a));
      changes.iterChangedRanges((_fA, _tA, fB, tB) => dirty.push(lines(fB, tB)));
    }
    for (const r of value.stale) dirty.push(lines(changes.mapPos(r.from, 1), changes.mapPos(r.to, -1)));
    let next = entries;
    if (tr.docChanged) {
      // 从修改处上方可能受影响的块（rescanStart）起扫描，到边界重新一致为止
      let first = doc.length;
      let last = 0;
      changes.iterChangedRanges((_fA, _tA, fB, tB) => {
        first = Math.min(first, fB);
        last = Math.max(last, tB);
      });
      const start = rescanStart(state, tree, entries, first);
      const scanned = BlockCache.rescan(entries, start, doc.lineAt(last).to, (cb) =>
        scanBlocks(state, tree, start, (n) => cb(entryOf(doc, n))),
      );
      next = scanned.entries;
      for (const r of scanned.dirty) dirty.push(lines(r.from, r.to));
    } else if (treeChanged) {
      // 后台解析推进（不在输入路径上）：全篇对照
      next = [];
      eachBlock(state, tree, 0, doc.length, (n) => next.push(entryOf(doc, n)));
      for (const r of BlockCache.diffEntries(entries, next)) dirty.push(lines(r.from, r.to));
    }
    // 目录依赖全文标题
    if (tr.docChanged || treeChanged) for (const e of next) if (e.name === 'Toc') dirty.push(lines(e.from, e.to));
    if (tr.selection || tr.docChanged) {
      for (const r of tr.startState.selection.ranges) dirty.push(lines(changes.mapPos(r.from, -1), changes.mapPos(r.to, 1)));
      for (const r of state.selection.ranges) dirty.push(lines(r.from, r.to));
    }
    if (findChanged) {
      const before = Finder.ranges(tr.startState).map((m) => ({ ...m, from: changes.mapPos(m.from, 1), to: changes.mapPos(m.to, -1) }));
      for (const r of BlockCache.diffMatches(before, Finder.ranges(state))) dirty.push(lines(r.from, r.to));
    }
    const prevTyping = value.typing ? { from: changes.mapPos(value.typing.from, -1), to: changes.mapPos(value.typing.to, 1) } : null;
    let typing = prevTyping;
    if (tr.docChanged && (tr.isUserEvent('input.type') || tr.isUserEvent('delete'))) {
      const hit = visualBlockAt(state, tree, state.selection.main.head);
      if (hit) typing = hit;
    }
    if (typing && !touches(state.selection, typing.from, typing.to)) {
      dirty.push(lines(typing.from, typing.to));
      typing = null;
    } else if (typing && tr.docChanged) {
      // 块范围可能随输入扩展，同步最新边界
      const hit = visualBlockAt(state, tree, state.selection.main.head);
      typing = hit || null;
    }
    if (prevTyping && (!typing || prevTyping.from !== typing.from || prevTyping.to !== typing.to)) {
      dirty.push(lines(prevTyping.from, prevTyping.to));
    }
    if (typing && (!prevTyping || prevTyping.from !== typing.from || prevTyping.to !== typing.to)) {
      dirty.push(lines(typing.from, typing.to));
    }
    if (!dirty.length) return { deco, entries: next, stale: [], typing };

    const ranges = BlockCache.closeRanges(dirty, (r) => {
      const ext = [];
      eachBlock(state, tree, r.from, r.to, (n) => ext.push(lines(n.from, n.to)));
      deco.between(r.from, r.to, (f, t) => {
        ext.push(lines(f, t));
      });
      return ext;
    });
    const ctx = blockContext(state, tree, typing);
    const add = [];
    const seen = new Set();
    for (const r of ranges) {
      eachBlock(state, tree, r.from, r.to, (n) => {
        if (seen.has(n.from)) return;
        seen.add(n.from);
        blockDeco(n, ctx, add);
      });
      deco = deco.update({ filter: (f, t) => !(f <= r.to && t >= r.from), filterFrom: r.from, filterTo: r.to });
    }
    if (add.length) deco = deco.update({ add, sort: true });
    return { deco, entries: next, stale: [], typing };
  }

  // ---- 对拍（开发用，默认关闭）：控制台执行 LivePreview.verifyIncremental = true 后，每次增量更新再整篇重建并比较
  const verify = { enabled: false, checks: 0, mismatches: 0, last: null };

  function decoList(set) {
    const out = [];
    for (const it = set.iter(); it.value; it.next()) out.push({ from: it.from, to: it.to, value: it.value });
    return out;
  }

  function sameEntries(a, b) {
    const key = (list) => list.map((e) => `${e.name}@${e.from}-${e.to}`).join(' ');
    return key(a) === key(b) ? null : `块条目不同：增量 ${key(a).slice(0, 200)}，整篇 ${key(b).slice(0, 200)}`;
  }

  function sameDecorations(a, b) {
    const x = decoList(a);
    const y = decoList(b);
    if (x.length !== y.length) return `数量不同：增量 ${x.length}，整篇 ${y.length}`;
    for (let i = 0; i < x.length; i++) {
      const p = x[i];
      const q = y[i];
      const wp = p.value.spec.widget;
      const wq = q.value.spec.widget;
      const same =
        p.from === q.from &&
        p.to === q.to &&
        p.value.startSide === q.value.startSide &&
        p.value.endSide === q.value.endSide &&
        (wp ? !!wq && wp.constructor === wq.constructor && wp.eq(wq) && wq.eq(wp) : p.value === q.value);
      if (!same)
        return `第 ${i} 项不同：增量 ${p.from}-${p.to} ${wp?.constructor.name || p.value.spec.class}，整篇 ${q.from}-${q.to} ${wq?.constructor.name || q.value.spec.class}`;
    }
    return null;
  }

  const blocks = StateField.define({
    create: rebuildAll,
    update(value, tr) {
      if (tr.effects.some((e) => e.is(refresh))) {
        const typing = value.typing && touches(tr.state.selection, value.typing.from, value.typing.to) ? value.typing : null;
        return rebuildAll(tr.state, typing);
      }
      if (tr.isUserEvent('input.type.compose') || (dragging && !tr.docChanged)) return mapOnly(value, tr);
      const treeChanged = syntaxTree(tr.state) !== syntaxTree(tr.startState);
      const findBefore = Finder.ranges(tr.startState);
      const findAfter = Finder.ranges(tr.state);
      const findChanged = findBefore !== findAfter && (findBefore.length > 0 || findAfter.length > 0);
      if (!tr.docChanged && !tr.selection && !treeChanged && !findChanged && !value.stale.length) return value;
      const next = incremental(value, tr, treeChanged, findChanged);
      if (verify.enabled) {
        verify.checks++;
        const full = rebuildAll(tr.state, next.typing);
        const diff = sameEntries(next.entries, full.entries) || sameDecorations(next.deco, full.deco);
        if (diff) {
          verify.mismatches++;
          verify.last = diff;
          console.error(`[verifyIncremental] ${diff}`);
        }
      }
      return next;
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });

  // ---------------------------------------------------------------- 行内装饰（ViewPlugin）

  const HIDE = Decoration.replace({});
  const marks = new Map();
  const markOf = (cls) => {
    if (!marks.has(cls)) marks.set(cls, Decoration.mark({ class: cls }));
    return marks.get(cls);
  };
  const lines = new Map();
  const lineOf = (cls) => {
    if (!lines.has(cls)) lines.set(cls, Decoration.line({ class: cls }));
    return lines.get(cls);
  };

  const INLINE_STYLES = {
    Emphasis: 'im-em',
    StrongEmphasis: 'im-strong',
    Strikethrough: 'im-del',
    InlineCode: 'im-code-inline',
    Highlight: 'im-highlight',
  };
  const INLINE_TAGS = new Set(['u', 'sub', 'sup', 'kbd', 'mark']);

  const highlightCache = new Map();
  function codeRanges(lang, code) {
    const key = `${lang}\n${code}`;
    if (highlightCache.has(key)) return highlightCache.get(key);
    const html = Render.highlightHtml(code, lang);
    const ranges = html === null ? [] : Render.htmlToRanges(html);
    if (highlightCache.size > 200) highlightCache.clear();
    highlightCache.set(key, ranges);
    return ranges;
  }

  function buildInline(view, imageUrl) {
    const { state } = view;
    const { doc } = state;
    const { selection: sel } = state;
    const out = [];
    const hide = (from, to) => {
      if (from < to && doc.lineAt(from).number === doc.lineAt(to).number) out.push(HIDE.range(from, to));
    };
    const mark = (cls, from, to) => {
      if (from < to) out.push(markOf(cls).range(from, to));
    };
    const line = (cls, pos) => out.push(lineOf(cls).range(doc.lineAt(pos).from));
    const codeLines = (cls, from, to) => {
      for (let pos = from; pos <= to;) {
        const l = doc.lineAt(pos);
        line(cls, l.from);
        pos = l.to + 1;
      }
    };
    const replace = (widget, from, to) => {
      if (doc.lineAt(from).number === doc.lineAt(to).number) out.push(Decoration.replace({ widget }).range(from, to));
    };

    const alerts = []; // 提示块标记区间：其中的节点（被识别为链接的 [!TYPE]）不再装饰
    for (const { from, to } of view.visibleRanges) {
      syntaxTree(state).iterate({
        from,
        to,
        enter(n) {
          const { name } = n;
          if (name !== 'Paragraph' && alerts.some((a) => a.from <= n.from && n.to <= a.to)) return false;
          const active = touches(sel, n.from, n.to);
          const heading = /^ATXHeading(\d)$/.exec(name) || /^SetextHeading(\d)$/.exec(name);
          if (heading) {
            line(`im-h${heading[1]}`, n.from);
            const m = n.node.getChild('HeaderMark');
            if (m && name.startsWith('ATX') && !active) {
              const text = doc.sliceString(m.to, m.to + 1);
              hide(m.from, Math.min(m.to + (text === ' ' ? 1 : 0), n.to));
            } else if (m && !name.startsWith('ATX')) {
              mark('im-marker', m.from, m.to);
            }
          } else if (INLINE_STYLES[name]) {
            mark(INLINE_STYLES[name], n.from, n.to);
            for (let c = n.node.firstChild; c; c = c.nextSibling) {
              if (/Mark$/.test(c.name)) {
                if (active) mark('im-marker', c.from, c.to);
                else hide(c.from, c.to);
              }
            }
          } else if (name === 'Escape') {
            if (!active) hide(n.from, n.from + 1);
          } else if (name === 'Link') {
            return link(n, active);
          } else if (name === 'URL') {
            urlMark(n.from, n.to, doc.sliceString(n.from, n.to));
          } else if (name === 'Image') {
            const m = /^!\[([^\]]*)\]\(\s*<?([^\s)>]+)/.exec(doc.sliceString(n.from, n.to));
            if (m) {
              const widget = new ImageWidget(m[2], m[1], imageUrl, active);
              if (active) {
                mark('im-inline-source', n.from, n.to);
                out.push(Decoration.widget({ widget, side: 1 }).range(n.to));
              } else {
                replace(widget, n.from, n.to);
              }
            }
            return false;
          } else if (name === 'InlineMath') {
            const source = doc.sliceString(n.from + 1, n.to - 1);
            const widget = new MathWidget(source, active);
            if (active) {
              mark('im-inline-source', n.from, n.to);
              out.push(Decoration.widget({ widget, side: 1 }).range(n.to));
            } else {
              replace(widget, n.from, n.to);
            }
            return false;
          } else if (name === 'MathBlock') {
            if (touches(sel, doc.lineAt(n.from).from, doc.lineAt(n.to).to)) codeLines('im-code', n.from, n.to);
            return false;
          } else if (name === 'FrontMatter') {
            if (frontMatterOpen(state, n.to)) codeLines('im-code im-frontmatter', n.from, n.to);
            return false;
          } else if (name === 'FencedCode') {
            return fenced(n);
          } else if (name === 'CodeBlock') {
            codeLines('im-code', n.from, n.to);
            return false;
          } else if (name === 'Blockquote') {
            const alert = alertOf(doc, n.node);
            if (alert) {
              alerts.push(alert);
              codeLines(`im-alert im-alert-${alert.type}`, n.from, n.to);
              // 光标在块内显示原文标记，行为与普通引用块一致（US2-2）
              if (touches(sel, doc.lineAt(n.from).from, doc.lineAt(n.to).to)) mark('im-marker', alert.from, alert.to);
              else replace(new AlertTitleWidget(alert.type), alert.from, alert.to);
            }
          } else if (name === 'QuoteMark') {
            line('im-quote', n.from);
            if (!touches(sel, doc.lineAt(n.from).from, doc.lineAt(n.from).to)) {
              const space = doc.sliceString(n.to, n.to + 1) === ' ' ? 1 : 0;
              hide(n.from, n.to + space);
            } else mark('im-marker', n.from, n.to);
          } else if (name === 'ListMark') {
            const isTask = n.node.nextSibling?.name === 'Task';
            const text = doc.sliceString(n.from, n.to);
            if (touches(sel, doc.lineAt(n.from).from, doc.lineAt(n.from).to)) mark('im-marker', n.from, n.to);
            else if (isTask) hide(n.from, n.to + 1);
            else if (/[-*+]/.test(text)) replace(new TextWidget('im-bullet', '•'), n.from, n.to);
            else mark('im-ordered', n.from, n.to);
          } else if (name === 'TaskMarker') {
            if (!active) replace(new CheckboxWidget(doc.sliceString(n.from + 1, n.to - 1).toLowerCase() === 'x'), n.from, n.to);
            else mark('im-marker', n.from, n.to);
          } else if (name === 'HorizontalRule') {
            if (!active) {
              line('im-hr', n.from);
              hide(n.from, n.to);
            }
          } else if (name === 'HTMLTag') {
            htmlTag(n);
          } else if (name === 'LinkReference') {
            line('im-reference', n.from);
            return false;
          } else if (['Table', 'HTMLBlock', 'CommentBlock'].includes(name)) {
            return false;
          }
          return undefined;
        },
      });
    }

    function urlMark(from, to, url) {
      out.push(Decoration.mark({ class: 'im-link', attributes: { 'data-href': url } }).range(from, to));
    }

    function link(n, active) {
      const node = n.node;
      const text = doc.sliceString(n.from, n.to);
      if (/^\[\^[^\]]+\]$/.test(text)) {
        if (active) {
          mark('im-marker', n.from, n.to);
        } else {
          hide(n.from, n.from + 2);
          mark('im-footnote', n.from + 2, n.to - 1);
          hide(n.to - 1, n.to);
        }
        return false;
      }
      const m = node.getChildren('LinkMark');
      if (m.length < 2) return undefined;
      const close = m[1];
      const url = node.getChild('URL');
      if (url)
        out.push(
          Decoration.mark({ class: 'im-link', attributes: { 'data-href': doc.sliceString(url.from, url.to) } }).range(m[0].to, close.from),
        );
      else mark('im-link', m[0].to, close.from);
      if (active) {
        mark('im-marker', m[0].from, m[0].to);
        mark('im-marker', close.from, n.to);
      } else {
        hide(m[0].from, m[0].to);
        hide(close.from, n.to);
      }
      return false;
    }

    function fenced(n) {
      const node = n.node;
      const info = node.getChild('CodeInfo');
      const code = node.getChild('CodeText');
      const lang = info ? doc.sliceString(info.from, info.to).trim().toLowerCase() : '';
      const active = touches(sel, doc.lineAt(n.from).from, doc.lineAt(n.to).to);
      if (lang === 'mermaid' && code && !active) return false;
      codeLines('im-code', n.from, n.to);
      if (active) {
        mark('im-marker', doc.lineAt(n.from).from, doc.lineAt(n.from).to);
        const closing = node.lastChild;
        if (closing.name === 'CodeMark' && closing.from !== node.firstChild.from) mark('im-marker', closing.from, closing.to);
      }
      if (code && lang !== 'mermaid') {
        for (const r of codeRanges(lang, doc.sliceString(code.from, code.to))) mark(r.cls, code.from + r.from, code.from + r.to);
      }
      return false;
    }

    function htmlTag(n) {
      const text = doc.sliceString(n.from, n.to);
      if (/^<br\s*\/?>$/i.test(text)) {
        if (!touches(sel, n.from, n.to)) replace(new BreakWidget(), n.from, n.to);
        return;
      }
      const open = /^<([a-z]+)>$/i.exec(text);
      if (!open || !INLINE_TAGS.has(open[1].toLowerCase())) return;
      const closeText = `</${open[1]}>`.toLowerCase();
      for (let c = n.node.nextSibling; c; c = c.nextSibling) {
        if (c.name === 'HTMLTag' && doc.sliceString(c.from, c.to).toLowerCase() === closeText) {
          mark(`im-tag-${open[1].toLowerCase()}`, n.to, c.from);
          if (touches(sel, n.from, c.to)) {
            mark('im-marker', n.from, n.to);
            mark('im-marker', c.from, c.to);
          } else {
            hide(n.from, n.to);
            hide(c.from, c.to);
          }
          return;
        }
      }
    }

    return Decoration.set(out, true);
  }

  /** 上下方向键进入被整块替换的 Front Matter（图表/块级公式由分栏弹窗编辑，方向键平滑跨过，specs/031 FR-3101） */
  function moveIntoBlock(forward) {
    return (view) => {
      const range = view.state.selection.main;
      if (!range.empty) return false;
      const dest = view.moveVertically(range, forward).head;
      let target = null;
      view.state.field(blocks).deco.between(Math.min(range.head, dest), Math.max(range.head, dest), (from, to, deco) => {
        const widget = deco.spec.widget;
        if (from === to || !(widget instanceof FrontMatterWidget) || range.head === from || range.head === to) return;
        if (target === null || forward) target ??= forward ? from : to;
        if (!forward) target = to;
      });
      if (target === null) return false;
      view.dispatch({ selection: EditorSelection.cursor(target), scrollIntoView: true });
      return true;
    };
  }

  /** @param {{ imageUrl: (src: string) => Promise<string|null>, onEditBlock?: Function, onCopyBlock?: Function, onCopyBlockImage?: Function }} options */
  function extension({ imageUrl, onEditBlock = null, onCopyBlock = null, onCopyBlockImage = null }) {
    blockCallbacks = { onEditBlock, onCopyBlock, onCopyBlockImage };
    const inline = ViewPlugin.fromClass(
      class {
        constructor(view) {
          this.decorations = buildInline(view, imageUrl);
        }
        update(u) {
          const refreshed = u.transactions.some((t) => Finder.changed(t) || t.effects.some((e) => e.is(refresh) || e.is(thaw)));
          if (u.view.composing || (dragging && !u.docChanged && !refreshed)) {
            this.decorations = this.decorations.map(u.changes);
            return;
          }
          if (u.docChanged || u.selectionSet || u.viewportChanged || refreshed || syntaxTree(u.state) !== syntaxTree(u.startState)) {
            this.decorations = buildInline(u.view, imageUrl);
          }
        }
      },
      { decorations: (v) => v.decorations },
    );
    return [
      blocks,
      inline,
      Anchor.extension(),
      Prec.high(
        keymap.of([
          { key: 'ArrowDown', run: moveIntoBlock(true) },
          { key: 'ArrowUp', run: moveIntoBlock(false) },
        ]),
      ),
      EditorView.domEventHandlers({
        compositionend(_e, view) {
          setTimeout(() => view.dispatch({ effects: thaw.of(null) }));
          return false;
        },
      }),
    ];
  }

  /** 渲染后的可见文字及其与原文的位置映射（FR-610）；图形与单元格边界放 \0，避免跨界匹配 */
  function visibleText(state) {
    const { doc } = state;
    const tree = ensureSyntaxTree(state, doc.length, 2000) || syntaxTree(state);
    const hidden = [];
    const hide = (from, to, barrier = false) => {
      if (from < to) hidden.push({ from, to, barrier });
    };
    const hideLine = (pos) => {
      const l = doc.lineAt(pos);
      hide(l.from, Math.min(l.to + 1, doc.length));
    };
    const hideWithSpace = (from, to) => hide(from, doc.sliceString(to, to + 1) === ' ' ? to + 1 : to);
    const wholeLines = (from, to) => hide(doc.lineAt(from).from, doc.lineAt(to).to, true);

    tree.iterate({
      enter(n) {
        const { name } = n;
        if (name === 'HeaderMark') {
          hideWithSpace(n.from, n.to);
        } else if (['EmphasisMark', 'StrikethroughMark', 'HighlightMark'].includes(name)) {
          hide(n.from, n.to);
        } else if (name === 'InlineCode') {
          const first = n.node.firstChild;
          const last = n.node.lastChild;
          hide(first.from, first.to);
          if (last !== first) hide(last.from, last.to);
        } else if (name === 'Escape') {
          hide(n.from, n.from + 1);
        } else if (name === 'Link') {
          const text = doc.sliceString(n.from, n.to);
          if (/^\[\^[^\]]+\]$/.test(text)) {
            hide(n.from, n.from + 2);
            hide(n.to - 1, n.to);
            return false;
          }
          const m = n.node.getChildren('LinkMark');
          if (m.length >= 2) {
            hide(m[0].from, m[0].to);
            hide(m[1].from, n.to);
          }
        } else if (name === 'Image' || name === 'InlineMath') {
          hide(n.from, n.to, true);
          return false;
        } else if (name === 'MathBlock' || name === 'HorizontalRule') {
          wholeLines(n.from, n.to);
          return false;
        } else if (name === 'FencedCode') {
          const node = n.node;
          const info = node.getChild('CodeInfo');
          const lang = info ? doc.sliceString(info.from, info.to).trim().toLowerCase() : '';
          if (lang === 'mermaid' && node.getChild('CodeText')) {
            wholeLines(n.from, n.to);
          } else {
            hideLine(n.from);
            const closing = node.lastChild;
            if (closing.name === 'CodeMark' && closing.from !== node.firstChild.from) hideLine(closing.from);
          }
          return false;
        } else if (name === 'Blockquote') {
          const alert = alertOf(doc, n.node);
          if (alert) hide(alert.from, alert.to, true); // 标记显示为标题小部件，查找不匹配（FR-2303）
        } else if (name === 'QuoteMark') {
          hideWithSpace(n.from, n.to);
        } else if (name === 'ListMark') {
          const isTask = n.node.nextSibling?.name === 'Task';
          if (isTask || /[-*+]/.test(doc.sliceString(n.from, n.to))) hideWithSpace(n.from, n.to);
        } else if (name === 'TaskMarker') {
          hideWithSpace(n.from, n.to);
        } else if (name === 'HTMLTag') {
          const text = doc.sliceString(n.from, n.to);
          if (/^<br\s*\/?>$/i.test(text)) {
            hide(n.from, n.to, true);
          } else {
            const open = /^<([a-z]+)>$/i.exec(text);
            if (open && INLINE_TAGS.has(open[1].toLowerCase())) {
              const close = `</${open[1]}>`.toLowerCase();
              for (let c = n.node.nextSibling; c; c = c.nextSibling) {
                if (c.name === 'HTMLTag' && doc.sliceString(c.from, c.to).toLowerCase() === close) {
                  hide(n.from, n.to);
                  hide(c.from, c.to);
                  break;
                }
              }
            }
          }
        } else if (name === 'Paragraph' && /^\[toc\]$/i.test(doc.sliceString(n.from, n.to))) {
          hide(n.from, n.to, true);
          return false;
        } else if (name === 'Table') {
          // 只有单元格内容可见；竖线、分隔行、补齐空格都不算
          const end = doc.lineAt(n.to).to;
          let pos = doc.lineAt(n.from).from;
          for (const c of tableModel(state, n.node).rows.flat()) {
            if (c.from === undefined) continue;
            hide(pos, c.from, true);
            pos = c.to;
            for (const m of c.text.matchAll(/\\\|/g)) hide(c.from + m.index, c.from + m.index + 1);
          }
          hide(pos, end, true);
        }
        return undefined;
      },
    });

    hidden.sort((a, b) => a.from - b.from || a.to - b.to);
    const segments = [];
    let text = '';
    let pos = 0;
    let barrier = false;
    const flush = (to) => {
      if (to <= pos) return;
      segments.push({ from: pos, to, vis: text.length });
      text += doc.sliceString(pos, to);
    };
    for (const h of hidden) {
      if (h.from > pos) {
        flush(h.from);
        barrier = false;
      }
      if (h.barrier && !barrier) {
        text += '\0';
        barrier = true;
      }
      pos = Math.max(pos, h.to);
    }
    flush(doc.length);

    const segmentAt = (test) => {
      let lo = 0;
      let hi = segments.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (test(segments[mid])) hi = mid;
        else lo = mid + 1;
      }
      return segments[Math.min(lo, segments.length - 1)];
    };
    return {
      text,
      toSource(v) {
        const s = segmentAt((seg) => seg.vis + (seg.to - seg.from) > v);
        return s.from + (v - s.vis);
      },
      toVisible(p) {
        const s = segmentAt((seg) => seg.to > p);
        return s.vis + Math.max(p - s.from, 0);
      },
    };
  }

  /** pos 是否落在被替换显示的块上（含两端，看不到） */
  function isHidden(state, pos) {
    let hidden = false;
    state.field(blocks).deco.between(pos, pos, (from, to) => {
      if (from < to) hidden = true;
    });
    return hidden;
  }

  /** 若 [from, to] 落在即时渲染的表格单元格内，滚动并聚焦该单元格选中命中文字（specs/024 US2-4） */
  let tableRevealToken = 0;
  function revealInTable(view, from, to) {
    const tree = ensureSyntaxTree(view.state, Math.min(view.state.doc.length, to + 1024), 500) || syntaxTree(view.state);
    let tableNode = null;
    for (let n = tree.resolveInner(from, 1); n; n = n.parent) {
      if (n.name === 'Table') {
        tableNode = n;
        break;
      }
    }
    if (!tableNode) return false;
    const model = tableModel(view.state, tableNode);
    let target = null;
    for (let r = 0; r < model.rows.length && !target; r++) {
      for (let c = 0; c < model.rows[r].length; c++) {
        const cell = model.rows[r][c];
        if (cell.from !== undefined && cell.from <= from && from <= cell.to) {
          target = { r, c, start: from - cell.from, end: Math.max(from - cell.from, Math.min(to, cell.to) - cell.from) };
          break;
        }
      }
    }
    jumpTo(view, from);
    if (!target) return true;
    const mine = ++tableRevealToken;
    const docRef = view.state.doc;
    let tries = 0;
    const apply = () => {
      if (mine !== tableRevealToken || view.state.doc !== docRef) return;
      for (const dom of view.contentDOM.querySelectorAll('table.im-table')) {
        const cell = dom.widget?.model?.rows?.[target.r]?.[target.c];
        if (!cell || cell.from === undefined || from < cell.from || from > cell.to) continue;
        const td = dom.rows[target.r]?.cells[target.c];
        if (!td) continue;
        td.scrollIntoView({ block: 'center', inline: 'nearest' });
        if (!view.state.readOnly) {
          td._savedCaret = null;
          td.focus({ preventScroll: true });
          const node = td.firstChild;
          if (node) {
            const len = node.textContent.length;
            const range = document.createRange();
            range.setStart(node, Math.min(target.start, len));
            range.setEnd(node, Math.min(target.end, len));
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
        return;
      }
      if (++tries < 12) requestAnimationFrame(apply);
    };
    requestAnimationFrame(apply);
    return true;
  }

  root.LivePreview = {
    syntax,
    extension,
    refresh,
    thaw,
    visibleText,
    jumpTo,
    scrollToMatch,
    blockInfoAt,
    revealInTable,
    isHidden,
    clearJump: () => (jump = null),
    get verifyIncremental() {
      return verify.enabled;
    },
    set verifyIncremental(value) {
      verify.enabled = !!value;
    },
    verifyStats: () => ({ checks: verify.checks, mismatches: verify.mismatches, last: verify.last }),
    blocks, // 块级装饰的 StateField，供 test/live-preview-incremental.test.js 不经视图对拍
    isDragging: () => dragging,
    setDragging(value) {
      dragging = value;
    },
  };
})(this);
