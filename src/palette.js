// 快速打开与命令面板（specs/024 FR-2401、FR-2403）：同一个非模态浮层，按输入前缀切换模式——
// 无前缀为文件，`#` 为当前文档标题，`>` 为命令。纯函数 parse / rankFiles / rankHeadings / rankCommands 供测试。
'use strict';

(function (root) {
  const F = () => root.Fuzzy || globalThis.Fuzzy;
  /** 最多显示的结果数（plan 设计要点 2） */
  const LIMIT = 50;

  /** @returns {{ mode: 'files'|'headings'|'commands', text: string }} */
  function parse(input) {
    if (input.startsWith('>')) return { mode: 'commands', text: input.slice(1).trim() };
    if (input.startsWith('#')) return { mode: 'headings', text: input.slice(1).trim() };
    return { mode: 'files', text: input.trim() };
  }

  const byScore = (a, b) => b.score - a.score || a.tiebreak - b.tiebreak;

  /**
   * 文件候选排序（US1-2）：文件名命中优先于路径命中；已打开的标签与最近文件加权。查询为空时只列最近文件与已打开的标签
   * @param {string} query
   * @param {Array<{ path: string, name: string, rel: string }>} files 已去重
   * @param {{ key: (p: string) => string, open: Set<string>, recent: string[] }} ctx 最近文件按新到旧
   */
  function rankFiles(query, files, ctx) {
    const recentRank = new Map(ctx.recent.map((p, i) => [ctx.key(p), i]));
    const boost = (f) => {
      const k = ctx.key(f.path);
      const r = recentRank.get(k);
      return (ctx.open.has(k) ? 8 : 0) + (r === undefined ? 0 : 12 - Math.min(r, 10));
    };
    if (!query) {
      return files
        .filter((f) => ctx.open.has(ctx.key(f.path)) || recentRank.has(ctx.key(f.path)))
        .map((f) => ({ item: f, score: boost(f), tiebreak: recentRank.get(ctx.key(f.path)) ?? 99, nameRanges: [], relRanges: [] }))
        .sort(byScore)
        .slice(0, LIMIT);
    }
    const out = [];
    for (const f of files) {
      const byName = F().match(query, f.name);
      if (byName) {
        out.push({ item: f, score: byName.score + 10 + boost(f), tiebreak: f.rel.length, nameRanges: byName.ranges, relRanges: [] });
        continue;
      }
      const byRel = F().match(query, f.rel);
      if (byRel) out.push({ item: f, score: byRel.score + boost(f), tiebreak: f.rel.length, nameRanges: [], relRanges: byRel.ranges });
    }
    return out.sort(byScore).slice(0, LIMIT);
  }

  /** 当前文档的标题（US1-6）：查询为空时按文档顺序列出 */
  function rankHeadings(query, headings) {
    const out = [];
    headings.forEach((h, i) => {
      const m = F().match(query, h.text);
      if (m) out.push({ item: h, score: query ? m.score : 0, tiebreak: i, nameRanges: m.ranges });
    });
    return out.sort(byScore).slice(0, LIMIT);
  }

  /**
   * 命令排序（US3-2、US3-3）：按名称与拼音首字母模糊匹配，最近用过的在前，不可用的排在后面
   * @param {Array<{ id: string, label: string, enabled: boolean }>} commands
   * @param {string[]} recent 最近使用的命令 id，新到旧
   */
  function rankCommands(query, commands, recent) {
    const recentRank = new Map(recent.map((id, i) => [id, i]));
    const out = [];
    commands.forEach((c, i) => {
      const m = query ? F().matchLabel(query, c.label) : { score: 0, ranges: [] };
      if (!m) return;
      const r = recentRank.get(c.id);
      const score = (c.enabled ? 1000 : 0) + m.score + (r === undefined ? 0 : 30 - Math.min(r, 20));
      out.push({ item: c, score, tiebreak: i, nameRanges: m.ranges });
    });
    return out.sort(byScore);
  }

  /** 新用过的命令放到最前，保留最近 20 个 */
  const pushRecent = (recent, id) => [id, ...recent.filter((r) => r !== id)].slice(0, 20);

  // ---------------------------------------------------------------- 界面

  /** 文字中 ranges 区间加 <mark> 高亮 */
  function highlight(el, text, ranges) {
    let at = 0;
    for (const [a, b] of ranges) {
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
   * @param {HTMLElement} o.el #palette
   * @param {(parsed: {mode, text}) => Array<{ title, titleRanges?, detail?, detailRanges?, hint?, keys?, disabled?, run }>} o.items
   * @param {(mode: string) => string} o.empty 无结果时的提示
   * @param {() => void} o.restoreFocus 不执行而关闭时，焦点回到原位置（US1-4）
   */
  function create(o) {
    o.el.hidden = true;
    o.el.innerHTML = '<input class="palette-input" type="text" spellcheck="false" /><ul class="palette-list" role="listbox"></ul>';
    const input = o.el.querySelector('input');
    const list = o.el.querySelector('ul');
    let items = [];
    let active = 0;

    const placeholder = { files: '输入文件名，# 跳到标题，> 执行命令', headings: '输入标题', commands: '输入命令名称或拼音首字母' };

    function render() {
      const parsed = parse(input.value);
      input.placeholder = placeholder[parsed.mode];
      items = o.items(parsed);
      active = Math.max(
        0,
        items.findIndex((it) => !it.disabled),
      );
      if (!items.length) {
        const li = document.createElement('li');
        li.className = 'palette-empty';
        li.textContent = o.empty(parsed);
        list.replaceChildren(li);
        return;
      }
      list.replaceChildren(
        ...items.map((it, i) => {
          const li = document.createElement('li');
          li.className = `palette-item${it.disabled ? ' disabled' : ''}`;
          li.setAttribute('role', 'option');
          if (it.disabled) li.setAttribute('aria-disabled', 'true');
          const line = document.createElement('div');
          line.className = 'palette-line';
          const title = document.createElement('span');
          title.className = 'palette-title';
          highlight(title, it.title, it.titleRanges || []);
          line.append(title);
          for (const [cls, text] of [
            ['palette-hint', it.hint],
            ['palette-keys', it.keys],
          ]) {
            if (!text) continue;
            const span = document.createElement('span');
            span.className = cls;
            span.textContent = text;
            line.append(span);
          }
          li.append(line);
          if (it.detail) {
            const detail = document.createElement('div');
            detail.className = 'palette-detail';
            highlight(detail, it.detail, it.detailRanges || []);
            li.append(detail);
          }
          li.addEventListener('pointerdown', (e) => e.preventDefault()); // 不让输入框失焦
          li.addEventListener('click', () => choose(i));
          li.addEventListener('pointermove', () => i !== active && setActive(i));
          return li;
        }),
      );
      setActive(active);
    }

    function setActive(i) {
      list.children[active]?.classList.remove('active');
      active = i;
      const li = list.children[active];
      li?.classList.add('active');
      li?.scrollIntoView({ block: 'nearest' });
    }

    function move(step) {
      if (!items.length) return;
      setActive((active + step + items.length) % items.length);
    }

    function close(restore = true) {
      if (o.el.hidden) return;
      o.el.hidden = true;
      document.removeEventListener('pointerdown', outside, true);
      if (restore) o.restoreFocus();
    }

    function choose(i) {
      const it = items[i];
      if (!it || it.disabled) return;
      close(false);
      it.run();
    }

    const outside = (e) => {
      if (!o.el.contains(e.target)) close();
    };

    input.addEventListener('input', render);
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown') move(1);
      else if (e.key === 'ArrowUp') move(-1);
      else if (e.key === 'Enter') choose(active);
      else if (e.key === 'Escape') close();
      else return;
      e.preventDefault();
      e.stopPropagation();
    });

    return {
      /** prefix：'' 为快速打开，'>' 为命令面板 */
      open(prefix = '') {
        o.el.hidden = false;
        input.value = prefix;
        render();
        input.focus();
        document.addEventListener('pointerdown', outside, true);
      },
      close,
      isOpen: () => !o.el.hidden,
      /** 后台重新遍历完成后刷新列表，保留输入（stale-while-revalidate） */
      refresh: () => !o.el.hidden && render(),
    };
  }

  const api = { parse, rankFiles, rankHeadings, rankCommands, pushRecent, create, LIMIT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Palette = api;
})(this);
