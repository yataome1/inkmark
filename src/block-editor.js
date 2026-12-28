// Mermaid 图表与块级公式（$$...$$）分栏模态编辑对话框（specs/031 FR-3103–FR-3109）。
// 纯原生实现：复用随包 Render.renderMermaid / Render.renderMath，零新增依赖；同时导出纯函数供单元测试。
/* global Icons, Render, PlatformKeys */
'use strict';

(function (root) {
  const DEFAULTS = {
    mermaid: 'flowchart TD\n  A[开始] --> B[结束]',
    math: 'E = mc^2',
  };

  const DEFAULT_SPLIT = 0.44;
  const MIN_LEFT_PX = 240;
  const MIN_RIGHT_PX = 280;
  const MIN_LEFT_RATIO = 0.2;
  const MIN_RIGHT_RATIO = 0.25;

  /** 计算合法的左侧分栏比例（0..1），同时满足像素与百分比最小宽度约束（specs/031 FR-3110） */
  function clampSplitRatio(ratio, totalWidth) {
    if (!Number.isFinite(totalWidth) || totalWidth <= 0) return DEFAULT_SPLIT;
    const minLeft = Math.max(MIN_LEFT_RATIO, MIN_LEFT_PX / totalWidth);
    const maxLeft = Math.min(1 - MIN_RIGHT_RATIO, 1 - MIN_RIGHT_PX / totalWidth);
    if (minLeft >= maxLeft) return DEFAULT_SPLIT;
    return Math.max(minLeft, Math.min(maxLeft, ratio));
  }

  /**
   * 滚轮缩放倍率：普通滚轮每格（≥ 40px）12%，触控板按滚动量连续缩放；纯横向滚动不缩放（FR-3104）。
   * 双指捏合表现为带 ctrlKey 的滚轮事件，每放大 1% 为 -1px，按手势比例缩放。
   */
  function wheelZoomFactor({ deltaY, deltaMode, ctrlKey }) {
    const px = deltaY * (deltaMode === 0 ? 1 : 40);
    if (ctrlKey) return Math.exp(-Math.max(-25, Math.min(25, px)) / 100);
    return 1.12 ** -Math.max(-1, Math.min(1, px / 40));
  }

  /**
   * 计算提交弹窗后对文档的替换范围与文本（FR-3105）。
   * - 编辑已有块且源码为空白：返回删除整块的变更（清理紧随的一个换行避免多余空行）
   * - 新建插入且源码为空白：返回 null（不写入）
   */
  function buildBlockReplacement({ kind, source, isNew, docText, from, to }) {
    const normalized = String(source ?? '').replace(/\r\n?/g, '\n');
    const trimmed = normalized.trim();
    if (!trimmed) {
      if (isNew) return null;
      let delFrom = from;
      let delTo = to;
      if (delTo < docText.length && docText[delTo] === '\n') delTo += 1;
      else if (delFrom > 0 && docText[delFrom - 1] === '\n') delFrom -= 1;
      return { from: delFrom, to: delTo, insert: '' };
    }
    const body = normalized.replace(/^\n+|\n+$/g, '');
    const maxTicks = Math.max(0, ...(body.match(/`+/g) || []).map((s) => s.length));
    const fence = '`'.repeat(Math.max(3, maxTicks + 1));
    const fenced = kind === 'mermaid' ? `${fence}mermaid\n${body}\n${fence}` : `$$\n${body}\n$$`;
    return { from, to, insert: fenced };
  }

  function mermaidTheme() {
    return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default';
  }

  /**
   * 弹窗关闭/确认交互状态机（specs/031 US2-6、US3-2、FR-3106）。
   * 返回下一步动作：'close' | 'confirm' | 'stay' | 'commit' | 'noop'。
   */
  function resolveDialogAction({ dirty, confirming }, action) {
    if (action === 'commit') return 'commit';
    if (action === 'discard') return 'close';
    if (action === 'stay') return 'stay';
    if (action === 'input') return confirming ? 'stay' : 'noop';
    if (action === 'escape') {
      if (confirming) return 'stay';
      return dirty ? 'confirm' : 'close';
    }
    if (action === 'close-request') return dirty ? 'confirm' : 'close';
    return 'noop';
  }

  function create({ dialog, onApply }) {
    const isMac = typeof PlatformKeys !== 'undefined' && PlatformKeys.currentOs() === 'macos';
    const modHint = isMac ? '⌘Enter' : 'Ctrl+Enter';

    dialog.setAttribute('aria-labelledby', 'block-editor-title');
    dialog.innerHTML = `
      <div class="block-editor-frame">
        <header class="about-header">
          <h2 class="about-heading" id="block-editor-title"></h2>
          <div class="block-editor-header-actions">
            <button type="button" class="dialog-icon-btn block-editor-expand" aria-label="展开" title="展开"></button>
            <button type="button" class="dialog-close" aria-label="关闭" title="关闭 (Esc)">${Icons.svg('close')}</button>
          </div>
        </header>
        <div class="block-editor-split">
          <div class="block-editor-pane block-editor-source-pane">
            <div class="block-editor-pane-bar">
              <span class="block-editor-source-label">源码</span>
              <div class="block-editor-source-tools">
                <span class="block-editor-kind-tag"></span>
                <button type="button" class="block-editor-wrap-toggle" aria-pressed="true" title="自动换行">
                  ${Icons.svg('wordWrap')}<span>换行</span>
                </button>
              </div>
            </div>
            <textarea class="block-editor-textarea" spellcheck="false"></textarea>
          </div>
          <div class="block-editor-splitter" role="separator" aria-orientation="vertical" title="拖动调整宽度，双击恢复默认"></div>
          <div class="block-editor-pane block-editor-preview-pane">
            <div class="block-editor-pane-bar">
              <span>实时预览</span>
              <span class="block-editor-status"></span>
            </div>
            <div class="block-editor-error-banner" hidden></div>
            <div class="block-editor-preview-scroll">
              <div class="block-editor-preview-content"></div>
            </div>
            <div class="block-editor-zoom" hidden>
              <button type="button" class="zoom-out" aria-label="缩小" title="缩小">${Icons.svg('minus')}</button>
              <span class="block-editor-zoom-label">100%</span>
              <button type="button" class="zoom-in" aria-label="放大" title="放大">${Icons.svg('plus')}</button>
              <button type="button" class="zoom-fit" title="适应窗口（双击或中键单击画布）">适应</button>
            </div>
          </div>
        </div>
        <div class="dialog-footer">
          <span class="dialog-footer-note" role="status"></span>
          <div class="dialog-footer-actions">
            <button type="button" class="about-button danger confirm-discard" hidden>放弃修改</button>
            <button type="button" class="about-button confirm-stay" title="继续编辑 (Esc)" hidden>继续编辑</button>
            <button type="button" class="about-button block-editor-cancel" title="取消 (Esc)">取消</button>
            <button type="button" class="about-button primary block-editor-save" title="完成 (${modHint})">完成</button>
          </div>
        </div>
      </div>
    `;

    const titleEl = dialog.querySelector('#block-editor-title');
    const kindTagEl = dialog.querySelector('.block-editor-kind-tag');
    const expandBtn = dialog.querySelector('.block-editor-expand');
    const closeBtn = dialog.querySelector('.dialog-close');
    const splitEl = dialog.querySelector('.block-editor-split');
    const splitter = dialog.querySelector('.block-editor-splitter');
    const wrapBtn = dialog.querySelector('.block-editor-wrap-toggle');
    const textarea = dialog.querySelector('.block-editor-textarea');
    const statusEl = dialog.querySelector('.block-editor-status');
    const errorBanner = dialog.querySelector('.block-editor-error-banner');
    const previewScroll = dialog.querySelector('.block-editor-preview-scroll');
    const previewContent = dialog.querySelector('.block-editor-preview-content');
    const zoomBar = dialog.querySelector('.block-editor-zoom');
    const zoomLabel = dialog.querySelector('.block-editor-zoom-label');
    const footerNote = dialog.querySelector('.dialog-footer-note');
    const discardBtn = dialog.querySelector('.confirm-discard');
    const stayBtn = dialog.querySelector('.confirm-stay');
    const cancelBtn = dialog.querySelector('.block-editor-cancel');

    let session = null;
    let confirming = false;
    let expanded = false;
    let wordWrap = true;
    let splitRatio = DEFAULT_SPLIT;

    function syncWordWrap() {
      wrapBtn.setAttribute('aria-pressed', String(wordWrap));
      textarea.wrap = wordWrap ? 'soft' : 'off';
      textarea.classList.toggle('nowrap', !wordWrap);
    }
    let zoom = 1;
    let panX = 0;
    let panY = 0;
    let baseSize = null; // 当前 Mermaid SVG 的 viewBox 固有尺寸 { width, height }
    let renderTimer = null;
    let renderSeq = 0;

    function applySplit(ratio) {
      const total = splitEl.getBoundingClientRect().width;
      splitRatio = total > 0 ? clampSplitRatio(ratio, total) : ratio;
      splitEl.style.setProperty('--split-left', `${(splitRatio * 100).toFixed(2)}%`);
    }

    function autoFitIfUntouched() {
      if (!session || session.userZoomed || !baseSize) return;
      requestAnimationFrame(() => {
        const cw = previewScroll.clientWidth - 40;
        const ch = previewScroll.clientHeight - 40;
        if (cw > 0 && ch > 0) applyZoom(Math.max(0.4, Math.min(1, cw / baseSize.width, ch / baseSize.height)));
      });
    }

    function syncExpandButton() {
      dialog.classList.toggle('expanded', expanded);
      expandBtn.innerHTML = Icons.svg(expanded ? 'restore' : 'maximize');
      const label = expanded ? '恢复默认大小' : '展开';
      expandBtn.setAttribute('aria-label', label);
      expandBtn.title = label;
    }

    function readSvgBaseSize(svg) {
      const vb = svg.viewBox?.baseVal;
      if (vb && vb.width > 0 && vb.height > 0) return { width: vb.width, height: vb.height };
      const w = parseFloat(svg.getAttribute('width')) || svg.getBoundingClientRect().width;
      const h = parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
      return w > 0 && h > 0 ? { width: w, height: h } : null;
    }

    function applyPan() {
      if (!session) {
        previewContent.style.transform = '';
        return;
      }
      previewContent.style.transform =
        session.kind === 'mermaid'
          ? `translate(${Math.round(panX)}px, ${Math.round(panY)}px)`
          : `translate(${Math.round(panX)}px, ${Math.round(panY)}px) scale(${zoom})`;
    }

    function applyZoom(next) {
      zoom = Math.max(0.25, Math.min(3, next)); // 不取整：触控板单次变化可能小于 1%
      const svg = session?.kind === 'mermaid' ? previewContent.querySelector('svg') : null;
      if (svg && baseSize) {
        svg.style.maxWidth = 'none';
        svg.style.width = `${Math.round(baseSize.width * zoom)}px`;
        svg.style.height = `${Math.round(baseSize.height * zoom)}px`;
        svg.style.display = 'block';
      }
      applyPan();
      zoomLabel.textContent = `${Math.round(zoom * 100)}%`;
    }

    function fitPreview() {
      panX = 0;
      panY = 0;
      if (!baseSize) return applyZoom(1);
      const cw = previewScroll.clientWidth - 40;
      const ch = previewScroll.clientHeight - 40;
      if (cw > 0 && ch > 0) {
        // 适应预览区并居中回正：大图/长公式完整显示，小图/短公式保持清晰舒适视野
        const cap = session?.kind === 'mermaid' ? 1.25 : 1.5;
        applyZoom(Math.min(cap, cw / baseSize.width, ch / baseSize.height));
      } else {
        applyZoom(1);
      }
    }

    function setStatus(text, isError = false) {
      statusEl.textContent = text;
      statusEl.classList.toggle('error', isError);
    }

    function hideErrorBanner() {
      errorBanner.hidden = true;
      errorBanner.innerHTML = '';
    }

    function showErrorBanner(title, detail) {
      errorBanner.innerHTML = '';
      const details = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = title;
      details.append(summary);
      if (detail && detail !== title) {
        const pre = document.createElement('pre');
        pre.textContent = detail;
        details.append(pre);
      }
      errorBanner.append(details);
      errorBanner.hidden = false;
    }

    function firstLineOf(msg) {
      return (
        String(msg || '')
          .split('\n')
          .map((s) => s.trim())
          .find(Boolean) || '语法有误'
      );
    }

    function renderPreview() {
      if (!session) return;
      const seq = ++renderSeq;
      const source = textarea.value;
      const trimmed = source.trim();
      previewContent.classList.toggle('math-preview', session.kind === 'math');

      if (!trimmed) {
        session.hasValidPreview = false;
        baseSize = null;
        previewContent.classList.remove('stale');
        hideErrorBanner();
        previewContent.innerHTML = '';
        const hint = document.createElement('div');
        hint.className = 'block-editor-empty-hint';
        hint.textContent = session.isNew ? '请输入内容，右侧将实时预览' : '内容为空，点击「完成」将删除该块';
        previewContent.append(hint);
        setStatus('');
        return;
      }

      function applyInitialFit() {
        if (!session.userZoomed && baseSize) {
          const cw = previewScroll.clientWidth - 40;
          const ch = previewScroll.clientHeight - 40;
          const initial = cw > 0 && ch > 0 ? Math.min(1, cw / baseSize.width, ch / baseSize.height) : 1;
          applyZoom(Math.max(0.4, initial));
        } else {
          applyZoom(zoom);
        }
        setStatus('渲染正常', false);
      }

      function showStaleError(prefix, raw) {
        previewContent.classList.add('stale');
        showErrorBanner(`${prefix}：${firstLineOf(raw)}`, raw);
        setStatus('语法有误（已保留上一版预览）', true);
      }

      if (session.kind === 'math') {
        const probe = document.createElement('div');
        Render.renderMath(probe, trimmed, true);
        const errNode = probe.querySelector('.katex-error, .im-error');
        if (!errNode) {
          previewContent.innerHTML = probe.innerHTML;
          previewContent.classList.remove('stale');
          hideErrorBanner();
          session.hasValidPreview = true;
          // 按 100% 原始排版测量公式固有宽高
          previewContent.style.transform = '';
          const katexNode = previewContent.querySelector('.katex') || previewContent;
          const r = katexNode.getBoundingClientRect();
          baseSize = r.width > 0 && r.height > 0 ? { width: r.width, height: r.height } : null;
          applyInitialFit();
        } else if (session.hasValidPreview) {
          showStaleError('公式语法未完成', errNode.getAttribute('title') || errNode.textContent || '公式语法有误');
        } else {
          hideErrorBanner();
          previewContent.classList.remove('stale');
          previewContent.innerHTML = probe.innerHTML;
          setStatus('语法有误', true);
        }
        return;
      }

      setStatus(session.hasValidPreview ? '更新中…' : '渲染中…');
      Render.renderMermaid(trimmed, mermaidTheme()).then(
        (svg) => {
          if (seq !== renderSeq || !session) return;
          previewContent.innerHTML = svg;
          previewContent.classList.remove('stale');
          hideErrorBanner();
          session.hasValidPreview = true;
          const svgEl = previewContent.querySelector('svg');
          baseSize = svgEl ? readSvgBaseSize(svgEl) : null;
          applyInitialFit();
        },
        (err) => {
          if (seq !== renderSeq || !session) return;
          const raw = err?.message || String(err || '语法有误');
          if (session.hasValidPreview) return showStaleError('图表语法未完成', raw);
          baseSize = null;
          hideErrorBanner();
          previewContent.classList.remove('stale');
          previewContent.innerHTML = '';
          const box = document.createElement('div');
          box.className = 'block-editor-error-box';
          box.textContent = `图表语法错误：\n${raw}`;
          previewContent.append(box);
          setStatus('语法有误', true);
        },
      );
    }

    function scheduleRender() {
      clearTimeout(renderTimer);
      renderTimer = setTimeout(renderPreview, 450);
    }

    function isDirty() {
      return !!session && textarea.value !== session.initialSource;
    }

    /** 有未写回的修改时询问：底部栏原地替换，“继续编辑”占用“取消”的位置，连点不会丢内容（FR-3106） */
    function setConfirming(on) {
      confirming = on;
      footerNote.textContent = on ? '修改还没有写回文档' : '';
      discardBtn.hidden = stayBtn.hidden = !on;
      cancelBtn.hidden = on;
    }

    function closeNow() {
      clearTimeout(renderTimer);
      renderSeq++;
      const viewToFocus = session?.view;
      session = null;
      setConfirming(false);
      if (dialog.open) dialog.close();
      viewToFocus?.focus();
    }

    function dispatchAction(action) {
      const next = resolveDialogAction({ dirty: isDirty(), confirming }, action);
      if (next === 'close') return closeNow();
      if (next === 'commit') return commit();
      if (next === 'confirm') {
        setConfirming(true);
        textarea.focus({ preventScroll: true }); // 直接接着输入即回到编辑
        return;
      }
      if (next === 'stay') {
        setConfirming(false);
        textarea.focus({ preventScroll: true });
      }
    }

    function requestClose() {
      if (!session) return closeNow();
      dispatchAction('close-request');
    }

    function commit() {
      if (!session) return;
      const current = session;
      const source = textarea.value;
      closeNow();
      onApply?.({ ...current, source });
    }

    expandBtn.addEventListener('click', () => {
      expanded = !expanded;
      syncExpandButton();
      requestAnimationFrame(() => applySplit(splitRatio));
      autoFitIfUntouched();
    });
    wrapBtn.addEventListener('click', () => {
      wordWrap = !wordWrap;
      syncWordWrap();
      textarea.scrollLeft = 0;
      textarea.focus({ preventScroll: true });
    });

    splitter.addEventListener('dblclick', () => {
      applySplit(DEFAULT_SPLIT);
      autoFitIfUntouched();
    });
    splitter.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      splitter.setPointerCapture(e.pointerId);
      splitter.classList.add('dragging');
      const onMove = (ev) => {
        const rect = splitEl.getBoundingClientRect();
        if (rect.width > 0) applySplit((ev.clientX - rect.left) / rect.width);
      };
      const onUp = () => {
        splitter.classList.remove('dragging');
        splitter.removeEventListener('pointermove', onMove);
        splitter.removeEventListener('pointerup', onUp);
        splitter.removeEventListener('pointercancel', onUp);
        autoFitIfUntouched();
      };
      splitter.addEventListener('pointermove', onMove);
      splitter.addEventListener('pointerup', onUp);
      splitter.addEventListener('pointercancel', onUp);
    });
    closeBtn.addEventListener('click', requestClose);
    cancelBtn.addEventListener('click', requestClose);
    dialog.querySelector('.block-editor-save').addEventListener('click', () => dispatchAction('commit'));
    stayBtn.addEventListener('click', () => dispatchAction('stay'));
    discardBtn.addEventListener('click', () => dispatchAction('discard'));

    dialog.querySelector('.zoom-out').addEventListener('click', () => {
      if (session) session.userZoomed = true;
      applyZoom(zoom - 0.15);
    });
    dialog.querySelector('.zoom-in').addEventListener('click', () => {
      if (session) session.userZoomed = true;
      applyZoom(zoom + 0.15);
    });
    dialog.querySelector('.zoom-fit').addEventListener('click', () => {
      if (session) session.userZoomed = true;
      fitPreview();
    });

    // 右侧预览画布交互（Mermaid 与块级公式统一）：左键手型平移、中键/双击一键回正、滚轮以指针为中心缩放（specs/031 FR-3104）
    previewScroll.addEventListener('pointerdown', (e) => {
      if (!session || !baseSize) return;
      if (e.button === 1) {
        // 阻止 Windows 中键默认自动滚屏圆圈，单击中键一键居中回正
        e.preventDefault();
        session.userZoomed = true;
        fitPreview();
        return;
      }
      if (e.button !== 0) return;
      e.preventDefault();
      previewScroll.setPointerCapture(e.pointerId);
      previewScroll.classList.add('panning');
      let lastX = e.clientX;
      let lastY = e.clientY;
      const onMove = (ev) => {
        panX += ev.clientX - lastX;
        panY += ev.clientY - lastY;
        lastX = ev.clientX;
        lastY = ev.clientY;
        applyPan();
      };
      const onUp = () => {
        previewScroll.classList.remove('panning');
        previewScroll.removeEventListener('pointermove', onMove);
        previewScroll.removeEventListener('pointerup', onUp);
        previewScroll.removeEventListener('pointercancel', onUp);
      };
      previewScroll.addEventListener('pointermove', onMove);
      previewScroll.addEventListener('pointerup', onUp);
      previewScroll.addEventListener('pointercancel', onUp);
    });
    previewScroll.addEventListener('dblclick', (e) => {
      if (!session || !baseSize) return;
      e.preventDefault();
      session.userZoomed = true;
      fitPreview();
    });
    previewScroll.addEventListener(
      'wheel',
      (e) => {
        if (!session || !baseSize || e.defaultPrevented) return;
        e.preventDefault();
        session.userZoomed = true;
        const oldZoom = zoom;
        const nextZoom = Math.max(0.25, Math.min(3, oldZoom * wheelZoomFactor(e)));
        if (nextZoom === oldZoom) return;
        // 围绕鼠标指针相对画布中心的位置缩放，指针指向的内容保持不动
        const rect = previewScroll.getBoundingClientRect();
        const cx = e.clientX - (rect.left + rect.width / 2);
        const cy = e.clientY - (rect.top + rect.height / 2);
        const ratio = nextZoom / oldZoom;
        panX = cx - (cx - panX) * ratio;
        panY = cy - (cy - panY) * ratio;
        applyZoom(nextZoom);
      },
      { passive: false },
    );

    textarea.addEventListener('input', () => {
      dispatchAction('input');
      scheduleRender();
    });

    // 焦点不在源码框时（点过按钮或预览区）同样有效（FR-3105）；
    // 在 keydown 直接拦截 Escape，避免 Chromium CloseWatcher 在连续按 Esc 时忽略 cancel.preventDefault 强制关闭弹窗（US3-2）
    document.addEventListener('keydown', (e) => {
      if (!session || !dialog.open) return;
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        dispatchAction('commit');
        return;
      }
      if (e.key === 'Escape' && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        dispatchAction('escape');
      }
    });

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;
        textarea.value = `${textarea.value.slice(0, start)}  ${textarea.value.slice(end)}`;
        textarea.selectionStart = textarea.selectionEnd = start + 2;
        dispatchAction('input');
        scheduleRender();
      }
    });

    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      dispatchAction('escape');
    });

    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) requestClose();
    });

    return {
      open({ kind, source, isNew = false, from, to, view }) {
        const initSource = source !== undefined ? source : DEFAULTS[kind] || '';
        session = { kind, initialSource: isNew ? '' : initSource, isNew, from, to, view, userZoomed: false, hasValidPreview: false };
        baseSize = null;
        expanded = false;
        previewContent.classList.remove('stale');
        hideErrorBanner();
        syncExpandButton();
        syncWordWrap();
        setConfirming(false);
        const name = kind === 'mermaid' ? ' Mermaid 图表' : '块级公式';
        titleEl.textContent = `${isNew ? '插入' : '编辑'}${name}`;
        kindTagEl.textContent = kind === 'mermaid' ? 'mermaid' : 'LaTeX';
        zoomBar.hidden = false;
        previewScroll.classList.add('mermaid-canvas');
        panX = 0;
        panY = 0;
        zoom = 1;
        applyZoom(1);
        textarea.value = initSource;
        if (!dialog.open) dialog.showModal();
        applySplit(splitRatio);
        renderPreview();
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(0, 0);
        textarea.scrollTop = 0;
        textarea.scrollLeft = 0;
      },
      /** 与 Esc 相同：有未写回的修改时先询问 */
      requestClose,
      close: closeNow,
    };
  }

  const api = { create, buildBlockReplacement, clampSplitRatio, wheelZoomFactor, resolveDialogAction, DEFAULTS };
  if (typeof module === 'object') module.exports = api;
  else root.BlockEditor = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
