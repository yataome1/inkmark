// 查找替换（FR-013、FR-610、specs/025 FR-2504–FR-2506）：区分大小写、全词、正则三个选项，长文档中不在屏幕上的部分同样能找到。
// 源代码模式在原文中查找；即时渲染模式在渲染后的可见文字中查找，不改变显示。
// 匹配一律由 SearchQuery.compile 构造（与工作区搜索共用）；用户正则在 Worker 中执行，超时即终止，不卡界面。
/* global CM, LivePreview, SearchQuery, FindUtils */
'use strict';

(function (root) {
  const { Decoration, EditorView, StateEffect, StateField, WidgetType, isolateHistory } = CM;

  const LIMIT = 10000; // 高亮上限（spec 边界情况）；全部替换不受限
  const TIMEOUT = 2000; // 正则执行超时（FR-2506）
  const FALLBACK_MAX = 200 * 1024; // Worker 不可用时，只在这么大以内的文档上于主线程执行正则
  const MSG_TIMEOUT = '正则表达式执行超时，已停止';
  const MSG_TOO_LARGE = '文档过大，无法在此环境使用正则查找';
  const MSG_CROSS_LINE = '即时渲染模式下不支持跨行匹配';

  const setMarks = StateEffect.define();
  const ALL = Decoration.mark({ class: 'im-find' });
  const CURRENT = Decoration.mark({ class: 'im-find-current' });

  /** 空匹配（如正则 ^）无法用 mark 显示，用零宽标记 */
  class EmptyMatch extends WidgetType {
    constructor(current) {
      super();
      this.current = current;
    }
    eq(o) {
      return o.current === this.current;
    }
    toDOM() {
      const el = document.createElement('span');
      el.className = this.current ? 'im-find-empty im-find-empty-current' : 'im-find-empty';
      return el;
    }
  }
  const EMPTY_ALL = Decoration.widget({ widget: new EmptyMatch(false), side: 1 });
  const EMPTY_CURRENT = Decoration.widget({ widget: new EmptyMatch(true), side: 1 });

  const NONE = { deco: Decoration.none, ranges: [], toVisible: null, anchor: null };

  // ranges 按位置排序；文档变化后位置失效，由 refresh 重新计算。anchor 为当前匹配的位置，随修改映射，
  // 供 refresh 在新文档中找回“当前项”
  const extension = StateField.define({
    create: () => NONE,
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setMarks)) return e.value;
      if (!tr.docChanged) return value;
      const anchor = value.anchor === null ? null : tr.changes.mapPos(value.anchor, -1);
      return { deco: value.deco.map(tr.changes), ranges: [], toVisible: null, anchor };
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });

  const ranges = (state) => state.field(extension).ranges;
  const toVisible = (state, pos) => state.field(extension).toVisible?.(pos) ?? 0;
  const changed = (tr) => tr.effects.some((e) => e.is(setMarks));

  let matches = [];
  let matchesDoc = null; // matches 所基于的文档：与当前文档不同时位置已过期，不能用来跳转或替换
  let active = -1;
  let overflow = false;
  let visibleMap = null;
  let seq = 0; // 查找请求编号：过期请求的结果丢弃
  let clears = 0; // clear 次数：全部替换只因 clear（关闭查找栏）而放弃
  let exclusive = Promise.resolve(); // 全部替换进行中时，其他查找排在它之后，不会取消它

  const result = (extra = {}) => ({ active: active + 1, total: matches.length, overflow, ...extra });
  const marks = () => ({
    deco: Decoration.set(
      matches.map((m, i) =>
        m.from === m.to ? (i === active ? EMPTY_CURRENT : EMPTY_ALL).range(m.from) : (i === active ? CURRENT : ALL).range(m.from, m.to),
      ),
      true,
    ),
    ranges: matches.map((m, i) => ({ ...m, current: i === active })),
    toVisible: visibleMap && visibleMap.toVisible,
    anchor: active >= 0 ? matches[active].from : null,
  });

  // ---------------------------------------------------------------- 执行

  let visibleCache = { doc: null, map: null };
  /** 渲染后的可见文字：文档未变时重复查找、切换选项都不重建 */
  function visible(state) {
    if (visibleCache.doc !== state.doc) visibleCache = { doc: state.doc, map: LivePreview.visibleText(state) };
    return visibleCache.map;
  }

  let worker = null;
  let workerBroken = typeof Worker !== 'function';
  let running = null; // 正在 Worker 中执行的请求：新请求到来时直接终止，不排队

  function stopWorker() {
    if (worker) worker.terminate();
    worker = null;
  }

  /** 用户正则在 Worker 中执行；超时终止并重建 Worker（FR-2506） */
  function runInWorker(query, text, limit, rendered) {
    if (running) running.cancel();
    if (!worker && !workerBroken) {
      try {
        worker = new Worker('worker.js');
      } catch {
        workerBroken = true;
      }
    }
    if (workerBroken) {
      if (text.length > FALLBACK_MAX) return Promise.resolve({ error: MSG_TOO_LARGE });
      const { re } = SearchQuery.compile(query);
      return Promise.resolve(FindUtils.collectMatches(text, re, { limit, rendered }));
    }
    return new Promise((resolve) => {
      const w = worker;
      const id = Math.random();
      const done = (value) => {
        clearTimeout(timer);
        running = null;
        w.onmessage = null;
        w.onerror = null;
        resolve(value);
      };
      const timer = setTimeout(() => {
        stopWorker();
        done({ timeout: true });
      }, TIMEOUT);
      running = {
        cancel() {
          stopWorker();
          done({ cancelled: true });
        },
      };
      w.onmessage = (e) => {
        if (e.data.id === id) done(e.data);
      };
      w.onerror = (e) => {
        e.preventDefault?.();
        stopWorker();
        workerBroken = true;
        running = null;
        clearTimeout(timer);
        resolve(runInWorker(query, text, limit, rendered));
      };
      w.postMessage({ id, type: 'find', query, text, limit, rendered });
    });
  }

  /**
   * 查找 query（{ text, caseSensitive, wholeWord, regex }），返回
   * { matches: [{ from, to, vFrom?, vTo?, crossesFormat, groups }], overflow, error?, timeout?, notice?, cancelled? }
   */
  async function findIn(state, query, rendered, limit = LIMIT) {
    const { re, error } = SearchQuery.compile(query);
    if (error) return { matches: [], overflow: false, error };
    if (!re) return { matches: [], overflow: false };
    const map = rendered ? visible(state) : null;
    const haystack = rendered ? map.text : state.doc.toString();
    const found = query.regex
      ? await runInWorker(query, haystack, limit, rendered)
      : FindUtils.collectMatches(haystack, re, { limit, rendered });
    if (found.cancelled || found.timeout || found.error) return { matches: [], overflow: false, ...found };
    const notice = found.crossLine ? MSG_CROSS_LINE : undefined;
    if (!rendered) {
      const list = found.matches.map((m) => ({ from: m.from, to: m.to, crossesFormat: false, groups: m.groups }));
      return { matches: list, overflow: found.overflow, notice };
    }
    const list = found.matches.map((m) => {
      const from = map.toSource(m.from);
      const to = m.to === m.from ? from : map.toSource(m.to - 1) + 1;
      return { from, to, vFrom: m.from, vTo: m.to, crossesFormat: to - from !== m.to - m.from, groups: m.groups };
    });
    return { matches: list, overflow: found.overflow, notice, map };
  }

  /**
   * 在当前文档上查找。查找（Worker 中的正则）期间文档变了就重找，返回时结果一定对应 view.state.doc，
   * 调用方须在同一同步段内使用。alive() 为假（请求已被取代）或请求被取消时返回 null
   */
  async function findCurrent(view, query, rendered, alive, limit) {
    for (;;) {
      const { doc } = view.state;
      const found = await findIn(view.state, query, rendered, limit);
      if (!alive() || found.cancelled) return null;
      if (view.state.doc === doc) return found;
    }
  }

  /** 渲染模式下不移动光标，否则光标进入元素会显示标记、改变版面 */
  function show(view, rendered) {
    const spec = { effects: [setMarks.of(marks())] };
    if (active >= 0) {
      const m = matches[active];
      if (!rendered) spec.selection = { anchor: m.from, head: m.to };
      spec.effects.push(EditorView.scrollIntoView(m.from, { y: 'center' }));
    }
    view.dispatch(spec);
    if (rendered && active >= 0) LivePreview.scrollToMatch?.(view, matches[active].from);
  }

  function clear(view) {
    seq++;
    clears++;
    if (running) running.cancel();
    matches = [];
    matchesDoc = null;
    active = -1;
    overflow = false;
    visibleMap = null;
    LivePreview.clearJump?.();
    view.dispatch({ effects: setMarks.of(NONE) });
  }

  /** 查找结果落定（found 对应当前文档，见 findCurrent）：出错、超时时不高亮任何结果 */
  function settle(view, found) {
    matches = found.matches;
    matchesDoc = view.state.doc;
    overflow = found.overflow;
    visibleMap = found.map || null;
    if (found.error || found.timeout) {
      matches = [];
      active = -1;
      visibleMap = null;
    }
    return { error: found.error, timeout: found.timeout ? MSG_TIMEOUT : undefined, notice: found.notice };
  }

  /** 新的查找请求：排在进行中的全部替换之后；返回的 alive() 在被更新的请求取代后为假 */
  async function begin() {
    const mySeq = ++seq;
    await exclusive;
    return () => mySeq === seq;
  }

  const current = (view) => matchesDoc === view.state.doc;

  /** 查找并定位到第一个匹配；返回 Promise<{ active, total, overflow, error?, timeout?, notice? } | null>，null 表示已被取代 */
  async function search(view, query, rendered) {
    const alive = await begin();
    const found = alive() && (await findCurrent(view, query, rendered, alive));
    if (!found) return null;
    const extra = settle(view, found);
    active = matches.length ? 0 : -1;
    show(view, rendered);
    return result(extra);
  }

  /** 文档或模式变化后重新计算，不滚动、不移动光标，当前项保持在原位置附近 */
  async function refresh(view, query, rendered) {
    const alive = await begin();
    const found = alive() && (await findCurrent(view, query, rendered, alive));
    if (!found) return null;
    const at = view.state.field(extension).anchor ?? 0;
    const extra = settle(view, found);
    const next = matches.findIndex((m) => m.from >= at);
    active = matches.length ? Math.max(next, 0) : -1;
    view.dispatch({ effects: setMarks.of(marks()) });
    return result(extra);
  }

  /** 保证 matches 对应当前文档；返回 false 表示期间有更新的请求或文档又变了（调用方放弃，不用过期位置） */
  async function ensureCurrent(view, query, rendered) {
    while (!current(view)) if (!(await refresh(view, query, rendered))) return false;
    return true;
  }

  /** 跳到下一个（forward）或上一个匹配；文档已修改时先重新查找。返回 Promise<结果 | null> */
  async function step(view, forward, query, rendered) {
    if (!(await ensureCurrent(view, query, rendered)) || !current(view)) return null;
    if (matches.length) {
      active = (active + (forward ? 1 : -1) + matches.length) % matches.length;
      show(view, rendered);
    }
    return result();
  }

  // ---------------------------------------------------------------- 替换（FR-2505）

  /** 能否替换：即时渲染下跨格式的匹配与空匹配跳过（spec US4-5、边界情况） */
  const replaceable = (m, rendered) => !m.crossesFormat && !(rendered && m.from === m.to);
  const insertFor = (state, m, query, replacement) =>
    query.regex ? FindUtils.expandReplacement(replacement, state.sliceDoc(m.from, m.to), m.groups || []) : replacement;

  /**
   * 替换当前这一处并跳到下一处，每次替换单独撤销（US4-2）。当前处不能替换时跳过并跳到下一处。
   * 返回 Promise<{ replaced, skipped, ...查找结果 } | null>
   */
  async function replaceOne(view, query, replacement, rendered) {
    if (!(await ensureCurrent(view, query, rendered)) || !current(view)) return null;
    // 从这里到 dispatch 之间没有 await：matches 对应当前文档
    if (active < 0 || !matches.length) return { replaced: 0, skipped: 0, ...result() };
    const m = matches[active];
    if (!replaceable(m, rendered)) {
      active = (active + 1) % matches.length;
      show(view, rendered);
      return { replaced: 0, skipped: 1, ...result() };
    }
    const insert = insertFor(view.state, m, query, replacement);
    const end = m.from + insert.length;
    view.dispatch({
      changes: { from: m.from, to: m.to, insert },
      selection: rendered ? undefined : { anchor: end },
      effects: setMarks.of({ ...NONE, anchor: end }),
      annotations: isolateHistory.of('full'),
      userEvent: 'input.replace',
    });
    matchesDoc = null;
    const alive = await begin();
    const found = alive() && (await findCurrent(view, query, rendered, alive));
    if (!found) return null;
    // 替换后到查找完成之间文档可能又被修改：end 随之映射（anchor）
    const pos = view.state.field(extension).anchor ?? end;
    const extra = settle(view, found);
    // 空匹配替换后从下一个字符起找，避免在同一处反复插入
    const next = matches.findIndex((x) => (m.from === m.to ? x.from > pos : x.from >= pos));
    active = matches.length ? (next === -1 ? 0 : next) : -1;
    show(view, rendered);
    return { replaced: 1, skipped: 0, ...result(extra) };
  }

  /** 全部替换为一个事务，一次撤销；不受高亮上限限制；不能替换的匹配跳过。返回 Promise<{ replaced, skipped, error?, timeout? }> */
  // 进行中不会被其后的查找、刷新取消（它们排在后面，完成后因 clear 而作废），只因 clear（关闭查找栏）而放弃
  async function replaceAll(view, query, replacement, rendered) {
    const before = exclusive;
    let release;
    exclusive = new Promise((r) => (release = r));
    const myClears = clears;
    const alive = () => clears === myClears;
    try {
      await before;
      const found = await findCurrent(view, query, rendered, alive, Infinity);
      if (!found) return null;
      if (found.error || found.timeout) {
        clear(view);
        return { replaced: 0, skipped: 0, error: found.error, timeout: found.timeout ? MSG_TIMEOUT : undefined };
      }
      // found 对应 view.state.doc（findCurrent），到 dispatch 之间没有 await
      const targets = found.matches.filter((m) => replaceable(m, rendered));
      if (targets.length) {
        const { state } = view;
        view.dispatch({
          changes: targets.map((m) => ({ from: m.from, to: m.to, insert: insertFor(state, m, query, replacement) })),
          annotations: isolateHistory.of('full'),
          userEvent: 'input.replace',
        });
      }
      clear(view);
      return { replaced: targets.length, skipped: found.matches.length - targets.length };
    } finally {
      release();
    }
  }

  root.Finder = { extension, ranges, toVisible, changed, search, refresh, step, clear, replaceOne, replaceAll, isCurrent: current, LIMIT };
})(this);
