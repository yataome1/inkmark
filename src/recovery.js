// 纯函数：恢复快照的写入调度与启动时的标签合并（specs/022 FR-2201、FR-2203）。
// 浏览器中挂到 window.Recovery，Node 中供测试 require。
(function (root) {
  /**
   * 每个标签独立计时：距最后一次修改 debounce 毫秒、或距第一次未写入的修改 maxWait 毫秒时调用 flush(tab)。
   * 计时函数可注入，便于用假时钟测试。
   */
  function createScheduler({ flush, debounce = 2000, maxWait = 5000, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
    const pending = new Map(); // tab -> { first, timer }

    function fire(tab) {
      pending.delete(tab);
      flush(tab);
    }

    return {
      schedule(tab) {
        const t = now();
        const p = pending.get(tab);
        const first = p ? p.first : t;
        if (p) clearTimer(p.timer);
        const delay = Math.max(0, Math.min(debounce, first + maxWait - t));
        pending.set(tab, { first, timer: setTimer(() => fire(tab), delay) });
      },
      cancel(tab) {
        const p = pending.get(tab);
        if (!p) return;
        clearTimer(p.timer);
        pending.delete(tab);
      },
      cancelAll() {
        for (const tab of [...pending.keys()]) this.cancel(tab);
      },
      has: (tab) => pending.has(tab),
    };
  }

  /**
   * 计时到期时对一个标签做什么：'write' 写入快照、'remove' 删除快照、'skip' 不动。
   * 内置文档从不写快照；变干净（保存或撤销回原样）时删除已写入的快照；内容未变时不重复写入。
   */
  function snapshotAction({ eligible, dirty, hasSnapshot, revision, lastRevision }) {
    if (!eligible) return 'skip';
    if (!dirty) return hasSnapshot ? 'remove' : 'skip';
    return revision === lastRevision ? 'skip' : 'write';
  }

  /**
   * 合并 FR-811 恢复的会话标签与残留快照（FR-2203）。
   * 活动标签：会话的活动标签（每次切换标签都会写入）优先；会话中没有（未开启、或上次活动的是未命名文档，active 为 -1）时，
   * 取标为活动且写入最晚的快照——较早的快照不会随切换标签改写，其中的 active 可能已过时。
   * @param {{ paths: string[], active: number }} session 会话标签（未开启“启动时恢复上次的标签”时 paths 为空）
   * @param {Array<{ path?: string|null, order: number, active: boolean, savedAt?: number }>} recovered 按 order 排序的快照
   * @param {(p: string) => string} pathKey
   * @returns {{ tabs: Array<{ path: string|null, recovered: object|null }>, active: number }}
   */
  function mergeTabs(session, recovered, pathKey) {
    const tabs = session.paths.map((path) => ({ path, recovered: null }));
    const sessionActive = tabs[session.active] || null;
    const rest = [];
    for (const rec of recovered) {
      const hit = rec.path && tabs.find((t) => !t.recovered && pathKey(t.path) === pathKey(rec.path));
      if (hit) hit.recovered = rec;
      else rest.push(rec);
    }
    for (const rec of [...rest].sort((a, b) => a.order - b.order)) {
      tabs.splice(Math.min(rec.order, tabs.length), 0, { path: rec.path || null, recovered: rec });
    }
    const latest = recovered.filter((r) => r.active).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))[0];
    const activeTab = sessionActive || tabs.find((t) => latest && t.recovered === latest) || null;
    return { tabs, active: Math.max(0, tabs.indexOf(activeTab)) };
  }

  const api = { createScheduler, snapshotAction, mergeTabs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Recovery = api;
})(this);
