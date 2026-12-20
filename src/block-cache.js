// 即时渲染块级装饰的增量更新（specs/025 FR-2501）：脏区间的收集、合并与扩展。纯函数，Node 可测。
// 区间一律为闭区间 { from, to }（两端都算），与 live-preview.js 中 touches() 的判定一致。
'use strict';

(function (root) {
  /** 按起点排序并合并相交或相邻（差 1，即相邻两行）的区间 */
  function mergeRanges(ranges) {
    const sorted = ranges.filter((r) => r && r.to >= r.from).sort((a, b) => a.from - b.from || a.to - b.to);
    const out = [];
    for (const r of sorted) {
      const last = out[out.length - 1];
      if (last && r.from <= last.to + 1) last.to = Math.max(last.to, r.to);
      else out.push({ from: r.from, to: r.to });
    }
    return out;
  }

  const overlaps = (a, from, to) => a.from <= to && a.to >= from;

  /** 条目（{ from, to, name }）按修改映射到新文档；mapPos(pos, assoc) 同 ChangeSet.mapPos */
  function mapEntries(entries, mapPos) {
    return entries.map((e) => {
      const from = mapPos(e.from, 1);
      return { from, to: Math.max(from, mapPos(e.to, -1)), name: e.name };
    });
  }

  const sameEntry = (a, b) => a.from === b.from && a.to === b.to && a.name === b.name;

  /** 映射后的旧条目与新树中的条目逐一对照，返回不一致者的区间（两边都算，按位置排序） */
  function diffEntries(before, after) {
    const out = [];
    let i = 0;
    let j = 0;
    while (i < before.length || j < after.length) {
      const a = before[i];
      const b = after[j];
      if (a && b && sameEntry(a, b)) {
        i++;
        j++;
      } else if (b && (!a || b.from < a.from || (b.from === a.from && b.to < a.to))) {
        out.push({ from: b.from, to: b.to });
        j++;
      } else {
        out.push({ from: a.from, to: a.to });
        i++;
      }
    }
    return out;
  }

  /**
   * 修改后从 start 起重新扫描块边界，直到修改区间之后（from > last）出现一个与旧条目完全相同的块为止（重新一致）；
   * 其后的旧条目原样保留。iterate(cb) 按位置依次把 start 之后的新块交给 cb，cb 返回 false 时停止。
   * 返回新条目全表与不一致的区间（新旧两边都算）。
   */
  function rescan(before, start, last, iterate) {
    const entries = [];
    const dirty = [];
    let i = 0;
    while (i < before.length && before[i].to < start) entries.push(before[i++]);
    let synced = false;
    iterate((b) => {
      while (i < before.length && (before[i].from < b.from || (before[i].from === b.from && before[i].to < b.to))) dirty.push(before[i++]);
      entries.push(b);
      if (i < before.length && sameEntry(before[i], b)) {
        i++;
        if (b.from > last) {
          synced = true;
          return false;
        }
        return true;
      }
      dirty.push({ from: b.from, to: b.to });
      return true;
    });
    while (i < before.length) (synced ? entries : dirty).push(before[i++]);
    return { entries, dirty };
  }

  /**
   * 查找匹配在新旧两次之间的变化（位置、当前项、可见文字偏移），返回变化了的匹配所在区间。
   * before 已映射到新文档。
   */
  function diffMatches(before, after) {
    const key = (m) => `${m.from}:${m.to}:${m.current ? 1 : 0}:${m.vFrom ?? ''}:${m.vTo ?? ''}`;
    const set = new Set(after.map(key));
    const old = new Set(before.map(key));
    const out = [];
    for (const m of before) if (!set.has(key(m))) out.push({ from: m.from, to: m.to });
    for (const m of after) if (!old.has(key(m))) out.push({ from: m.from, to: m.to });
    return out;
  }

  /**
   * 扩展脏区间直到闭合：extentsIn(range) 返回与之相交的块的整行范围与已有装饰的范围，
   * 它们要么整体重算、要么整体保留，不能被区间切开。
   */
  function closeRanges(ranges, extentsIn) {
    let current = mergeRanges(ranges);
    for (let guard = 0; guard < 100; guard++) {
      let grew = false;
      const next = [];
      for (const r of current) {
        const g = { from: r.from, to: r.to };
        for (const e of extentsIn(r)) {
          if (e.from < g.from) {
            g.from = e.from;
            grew = true;
          }
          if (e.to > g.to) {
            g.to = e.to;
            grew = true;
          }
        }
        next.push(g);
      }
      current = mergeRanges(next);
      if (!grew) return current;
    }
    return current;
  }

  const api = { mergeRanges, overlaps, mapEntries, diffEntries, rescan, diffMatches, closeRanges };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BlockCache = api;
})(this);
