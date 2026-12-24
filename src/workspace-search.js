// 侧边栏“搜索”页（specs/024 FR-2402）：Rust 推送候选文件内容，这里用与编辑区查找（specs/025）相同的
// SearchQuery.compile 得到正则逐个文件匹配，结果按文件分组、最多 2000 处、可取消；界面每约 8ms 让出主线程。
// 纯函数 matchContent / preview / createCollector 供测试。
/* global ContextMenu */
'use strict';

(function (root) {
  /** 最多显示的匹配数（US2-6） */
  const MAX_MATCHES = 2000;
  /** 单个文件匹配超过此时长时中止（plan 设计要点 4，与 025 相同的保护） */
  const FILE_TIMEOUT_MS = 1000;
  /** 结果行最多显示的字符数 */
  const PREVIEW = 160;

  /** SearchQuery.compile 的结果已带 g；全词匹配时为 RegExp 子类，不能重新构造（会丢掉边界检查） */
  function globalRe(re) {
    if (!re.global && !re.sticky) return new RegExp(re.source, `${re.flags}g`);
    re.lastIndex = 0;
    return re;
  }

  /**
   * 一个文件中的匹配：按行合并，ranges 为行内区间（UTF-16 下标），行号从 0 起；最多 limit 处。
   * 文件开头的 BOM 不计入列号，换行 \r\n 与 \n 等同（与编辑区的正文一致）
   * @returns {{ lines: Array<{ line: number, text: string, ranges: number[][] }>, count: number, timedOut: boolean }}
   */
  function matchContent(content, re, limit = Infinity, now = () => Date.now()) {
    const text = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
    const g = globalRe(re);
    const lines = [];
    let count = 0;
    let lineNo = 0;
    let lineStart = 0;
    let scanned = 0; // 已数过换行的位置
    const started = now();
    let timedOut = false;
    let m;
    while (count < limit && (m = g.exec(text))) {
      if (m[0] === '') {
        g.lastIndex++;
        continue;
      }
      for (let nl = text.indexOf('\n', scanned); nl !== -1 && nl < m.index; nl = text.indexOf('\n', nl + 1)) {
        lineNo++;
        lineStart = nl + 1;
        scanned = nl + 1;
      }
      scanned = Math.max(scanned, m.index);
      let lineEnd = text.indexOf('\n', m.index);
      if (lineEnd === -1) lineEnd = text.length;
      const visibleEnd = text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd;
      const from = m.index - lineStart;
      const to = Math.min(m.index + m[0].length, visibleEnd) - lineStart;
      const last = lines[lines.length - 1];
      if (last && last.line === lineNo) last.ranges.push([from, Math.max(to, from)]);
      else lines.push({ line: lineNo, text: text.slice(lineStart, visibleEnd), ranges: [[from, Math.max(to, from)]] });
      count++;
      if ((count & 63) === 0 && now() - started > FILE_TIMEOUT_MS) {
        timedOut = true;
        break;
      }
    }
    return { lines, count, timedOut };
  }

  /** 长行只显示第一处匹配附近的一段，区间随之平移 */
  function preview(text, ranges) {
    const trimmed = text.replace(/\s+$/, '');
    if (trimmed.length <= PREVIEW) return { text: trimmed, ranges };
    const start = Math.max(0, Math.min(ranges[0][0] - 30, trimmed.length - PREVIEW));
    const prefix = start > 0 ? '…' : '';
    const shift = start - prefix.length;
    const shown = prefix + trimmed.slice(start, start + PREVIEW) + (start + PREVIEW < trimmed.length ? '…' : '');
    return {
      text: shown,
      ranges: ranges
        .map(([a, b]) => [a - shift, Math.min(b - shift, prefix.length + PREVIEW)])
        .filter(([a, b]) => a >= prefix.length && b > a && a < shown.length),
    };
  }

  /** 逐个文件累计结果，总数达到上限后截断（US2-6）；同一文件只收一次（未保存标签的内容优先，US2-5） */
  function createCollector(re, key, limit = MAX_MATCHES) {
    const groups = [];
    const seen = new Set();
    let total = 0;
    let truncated = false;
    let timedOut = 0;
    return {
      add(path, content) {
        if (truncated || seen.has(key(path))) return null;
        seen.add(key(path));
        const r = matchContent(content, re, limit - total + 1);
        if (r.timedOut) timedOut++;
        if (!r.count) return null;
        let { lines, count } = r;
        if (total + count > limit) {
          truncated = true;
          let keep = limit - total;
          const kept = [];
          for (const l of lines) {
            if (keep <= 0) break;
            const ranges = l.ranges.slice(0, keep);
            keep -= ranges.length;
            kept.push({ ...l, ranges });
          }
          lines = kept;
          count = limit - total;
        }
        total += count;
        const group = { path, count, lines };
        groups.push(group);
        return group;
      },
      get groups() {
        return groups;
      },
      get total() {
        return total;
      },
      get truncated() {
        return truncated;
      },
      get timedOut() {
        return timedOut;
      },
    };
  }

  // ---------------------------------------------------------------- 界面

  function highlight(el, text, ranges) {
    let at = 0;
    for (const [a, b] of ranges) {
      if (a < at) continue;
      if (a > at) el.append(text.slice(at, a));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(a, b);
      el.append(mark);
      at = b;
    }
    if (at < text.length) el.append(text.slice(at));
  }

  /**
   * @param {object} o
   * @param {HTMLElement} o.pane #pane-search
   * @param {object} o.api workspaceSearch / workspaceSearchCancel
   * @param {() => string|null} o.root 工作区根目录
   * @param {() => Array<{ path: string, content: string }>} o.unsaved 已打开且有未保存修改的文件
   * @param {(p: string) => string} o.key 路径比较键
   * @param {(p: string) => string} o.basename
   * @param {(p: string) => string} o.relative
   * @param {(path: string, line: number, from: number, to: number) => void} o.reveal
   * @param {() => void} o.openFolder
   * @param {(path: string) => void} o.copy
   */
  function create(o) {
    const $ = (sel) => o.pane.querySelector(sel);
    const input = $('.search-input');
    const clearBtn = $('.search-clear');
    const error = $('.search-error');
    const status = $('.search-status');
    const results = $('.search-results');
    const noFolder = $('.search-no-folder');
    const body = $('.search-body');
    const options = { caseSensitive: false, wholeWord: false, regex: false };
    let run = 0; // 当前搜索的序号，旧搜索的事件忽略
    let active = null; // 进行中的搜索 { id }：id 在 workspaceSearch 返回后才有；完成或取消后为 null
    let searched = null; // 上次开始搜索的文字
    let shown = ''; // 不含输入提示的状态文字，提示消失后恢复
    let hinting = false;

    o.pane.querySelectorAll('.search-toggle').forEach((b) => {
      b.addEventListener('click', () => {
        options[b.dataset.opt] = !options[b.dataset.opt];
        b.classList.toggle('on', options[b.dataset.opt]);
        b.setAttribute('aria-pressed', String(options[b.dataset.opt]));
        if (input.value) start();
        else input.focus();
      });
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        start();
      } else if (e.key === 'Escape') {
        if (active) {
          e.preventDefault();
          cancel('已取消');
        } else if (input.value) {
          e.preventDefault();
          clearSearch(true);
        }
      }
    });
    input.addEventListener('input', hint);
    clearBtn?.addEventListener('click', () => clearSearch(true));
    $('.search-open-folder').addEventListener('click', () => o.openFolder());

    function syncClear() {
      if (clearBtn) clearBtn.hidden = !input.value;
    }

    /** 一键清空关键词与结果（点 ×、非搜索中按 Esc） */
    function clearSearch(focus = false) {
      run++;
      stopRust();
      input.value = '';
      searched = null;
      results.replaceChildren();
      error.hidden = true;
      setStatus('');
      syncClear();
      if (focus) input.focus();
    }

    /** 输入了文字但还没按 Enter 时提示；删空输入框时同步清空旧结果与状态 */
    function hint() {
      syncClear();
      if (!input.value) {
        if (active) {
          run++;
          stopRust();
        }
        searched = null;
        results.replaceChildren();
        error.hidden = true;
        setStatus('');
        return;
      }
      if (active) return;
      if (input.value !== searched) {
        status.replaceChildren('按 Enter 开始搜索');
        hinting = true;
      } else if (hinting) {
        hinting = false;
        status.replaceChildren(shown);
      }
    }

    function setStatus(text, cancellable = false) {
      hinting = false;
      shown = text;
      status.replaceChildren(text);
      if (cancellable) {
        const b = document.createElement('button');
        b.className = 'link-button';
        b.textContent = '取消';
        b.addEventListener('click', () => cancel('已取消'));
        status.append(b);
      }
    }

    function stopRust() {
      if (active && active.id !== null) o.api.workspaceSearchCancel(active.id).catch(() => {});
      active = null;
    }

    function cancel(text) {
      run++;
      stopRust();
      setStatus(text);
    }

    function renderGroup(group) {
      const li = document.createElement('li');
      li.className = 'search-file';
      const head = document.createElement('div');
      head.className = 'row search-file-row';
      head.title = group.path;
      const icon = document.createElement('span');
      icon.className = 'icon';
      icon.innerHTML = root.Icons?.svg('chevronDown') || '▾';
      const typeIcon = document.createElement('span');
      typeIcon.className = 'type-icon';
      typeIcon.innerHTML = root.Icons?.svg('fileText') || '';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = o.basename(group.path);
      const dir = document.createElement('span');
      dir.className = 'search-dir';
      dir.textContent = o
        .relative(group.path)
        .slice(0, -o.basename(group.path).length)
        .replace(/[\\/]$/, '');
      const count = document.createElement('span');
      count.className = 'search-count';
      count.textContent = group.count;
      head.append(icon, typeIcon, name, dir, count);
      const ul = document.createElement('ul');
      head.addEventListener('click', () => {
        ul.hidden = !ul.hidden;
        icon.innerHTML = root.Icons?.svg(ul.hidden ? 'chevronRight' : 'chevronDown') || (ul.hidden ? '▸' : '▾');
      });
      head.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        ContextMenu.show(e.clientX, e.clientY, [{ label: '复制路径', action: () => o.copy(group.path) }]);
      });
      for (const l of group.lines) {
        const row = document.createElement('li');
        row.className = 'row search-line';
        const shown = preview(l.text, l.ranges);
        const no = document.createElement('span');
        no.className = 'search-line-no';
        no.textContent = l.line + 1;
        const text = document.createElement('span');
        text.className = 'search-line-text';
        highlight(text, shown.text, shown.ranges);
        row.append(no, text);
        row.title = `${o.relative(group.path)}:${l.line + 1}`;
        row.addEventListener('click', () => o.reveal(group.path, l.line, l.ranges[0][0], l.ranges[0][1]));
        ul.append(row);
      }
      li.append(head, ul);
      results.append(li);
    }

    async function start() {
      const text = input.value;
      searched = text;
      run++;
      stopRust();
      results.replaceChildren();
      error.hidden = true;
      if (!text) return setStatus('');
      const compiled = (root.SearchQuery || globalThis.SearchQuery).compile({ text, ...options });
      if (compiled.error) {
        error.textContent = compiled.error;
        error.hidden = false;
        return setStatus('');
      }
      const mine = run;
      const self = { id: null };
      active = self;
      const collector = createCollector(compiled.re, o.key);
      const queue = [];
      let scanned = 0;
      let rustDone = false;
      let pumping = false;
      const summary = () => {
        const files = collector.groups.length;
        if (collector.truncated) return `结果过多，已截断，请缩小范围（显示前 ${MAX_MATCHES} 处）`;
        const base = files ? `${files} 个文件中有 ${collector.total} 处结果` : '无结果';
        return collector.timedOut ? `${base}；${collector.timedOut} 个文件匹配超时，已跳过其余部分` : base;
      };
      const finish = () => {
        if (mine !== run) return;
        if (active === self) active = null;
        setStatus(summary());
        hint(); // 搜索期间改了文字
      };
      // 分片处理，每约 8ms 让出主线程，界面不冻结（US2-2）
      const pump = () => {
        if (pumping || mine !== run) return;
        pumping = true;
        const step = () => {
          if (mine !== run) return;
          const t0 = performance.now();
          while (queue.length && performance.now() - t0 < 8) {
            const { path, content } = queue.shift();
            const group = collector.add(path, content);
            if (group) renderGroup(group);
            if (collector.truncated) {
              stopRust();
              queue.length = 0;
              return finish();
            }
          }
          if (queue.length) return setTimeout(step, 0);
          pumping = false;
          if (rustDone) finish();
          else setStatus(`正在搜索… 已扫描 ${scanned} 个文件`, true);
        };
        step();
      };
      setStatus('正在搜索…', true);
      const unsaved = o.unsaved();
      for (const f of unsaved) queue.push(f);
      pump();
      const skip = unsaved.map((f) => f.path);
      try {
        const id = await o.api.workspaceSearch({ text, ...options }, skip, (e) => {
          if (mine !== run) return;
          if (e.kind === 'file') {
            queue.push(e);
            pump();
          } else if (e.kind === 'progress') {
            scanned = e.scanned;
            if (!pumping) setStatus(`正在搜索… 已扫描 ${scanned} 个文件`, true);
          } else if (e.kind === 'done') {
            scanned = e.scanned;
            rustDone = true;
            if (!pumping && !queue.length) finish();
          }
        });
        // done 可能先于 id 到达：搜索已结束或已取消时不再记下 id，只通知 Rust 停止（对已结束的搜索无影响）
        if (active === self) self.id = id;
        else o.api.workspaceSearchCancel(id).catch(() => {});
      } catch (e) {
        if (active === self) active = null;
        if (mine === run) setStatus(`无法搜索：${e?.message || e}`);
      }
    }

    return {
      /** 切到搜索页时调用：无工作区时显示“先打开文件夹”；text 为编辑区选中的单行文字（US2-1） */
      show(text) {
        const has = !!o.root();
        noFolder.hidden = has;
        body.hidden = !has;
        if (!has) return;
        if (text) input.value = text;
        input.focus();
        input.select();
        hint();
      },
      /** 切到搜索页（点击页签、启动时）：只同步“先打开文件夹”的显示，不抢焦点 */
      sync() {
        const has = !!o.root();
        noFolder.hidden = has;
        body.hidden = !has;
      },
      /** 切换工作区：清空结果 */
      reset() {
        cancel('');
        searched = null;
        results.replaceChildren();
        error.hidden = true;
        syncClear();
        const has = !!o.root();
        noFolder.hidden = has;
        body.hidden = !has;
      },
      cancel: () => active !== null && cancel('已取消'),
    };
  }

  const api = { matchContent, preview, createCollector, create, MAX_MATCHES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WorkspaceSearch = api;
})(this);
