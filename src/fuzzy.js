// 纯函数：模糊匹配与打分（specs/024 FR-2401、FR-2403）。查询的字符须按顺序作为子序列出现，不区分大小写；
// 连续命中、单词或路径段开头加分，文本越短越好。命令名另按拼音首字母匹配（PinyinInitials）。
'use strict';

(function (root) {
  const CONSECUTIVE = 6;
  const SEGMENT_START = 8; // 路径段开头（/ \ 之后）
  const WORD_START = 5; // 空格、- _ . 之后，或小写到大写
  const FIRST = 3; // 文本第一个字符
  const GAP = 0.2; // 每跳过一个字符的扣分（只计首个命中之后的跳过）

  const lower = (c) => c.toLowerCase();

  function boundary(text, j) {
    if (j === 0) return FIRST + SEGMENT_START;
    const prev = text[j - 1];
    if (prev === '/' || prev === '\\') return SEGMENT_START;
    if (' -_.·（(【['.includes(prev)) return WORD_START;
    const c = text[j];
    if (prev === lower(prev) && c !== lower(c)) return WORD_START;
    return 0;
  }

  /** 相邻的命中位置合并为区间 [from, to) */
  function toRanges(positions) {
    const out = [];
    for (const p of positions) {
      const last = out[out.length - 1];
      if (last && last[1] === p) last[1] = p + 1;
      else out.push([p, p + 1]);
    }
    return out;
  }

  /**
   * @param {string} query
   * @param {string} text
   * @returns {{ score: number, ranges: number[][] } | null} ranges 为命中字符的区间（UTF-16 下标）
   */
  function match(query, text) {
    const q = [...query.replace(/\s+/g, '')].map(lower);
    if (!q.length) return { score: 0, ranges: [] };
    const n = text.length;
    if (q.length > n) return null;
    const t = text; // 下标按 UTF-16，与 DOM 区间一致
    const tl = Array.from({ length: n }, (_, j) => lower(t[j]));
    // best[i][j]：查询前 i+1 个字符、第 i 个落在 j 的最高分；from[i][j]：上一个字符的位置
    let prev = null;
    const from = [];
    for (let i = 0; i < q.length; i++) {
      const cur = new Array(n).fill(-Infinity);
      const back = new Array(n).fill(-1);
      let runBest = -Infinity; // max(prev[k] + GAP*k) for k < j-1，跳过的字符越多越扣分
      let runAt = -1;
      for (let j = 0; j < n; j++) {
        if (i > 0 && j >= 2 && prev[j - 2] + GAP * (j - 2) > runBest) {
          runBest = prev[j - 2] + GAP * (j - 2);
          runAt = j - 2;
        }
        if (tl[j] !== q[i]) continue;
        const bonus = 1 + boundary(t, j);
        if (i === 0) {
          cur[j] = bonus - GAP * 0.5 * j;
          continue;
        }
        const viaGap = runBest - GAP * (j - 1);
        const viaNext = j >= 1 ? prev[j - 1] + CONSECUTIVE : -Infinity;
        if (viaNext >= viaGap && viaNext > -Infinity) {
          cur[j] = bonus + viaNext;
          back[j] = j - 1;
        } else if (viaGap > -Infinity) {
          cur[j] = bonus + viaGap;
          back[j] = runAt;
        }
      }
      from.push(back);
      prev = cur;
    }
    let end = -1;
    for (let j = 0; j < n; j++) if (prev[j] > -Infinity && (end < 0 || prev[j] > prev[end])) end = j;
    if (end < 0) return null;
    const positions = [];
    for (let i = q.length - 1, j = end; i >= 0; i--) {
      positions.unshift(j);
      j = from[i][j];
    }
    return { score: prev[end] - n * 0.05, ranges: toRanges(positions) };
  }

  /**
   * 命令名：按原文与拼音首字母（如“打字机模式”→ dzjms）各匹配一次，取较高分（FR-2403）；
   * 首字母串中的命中映射回原文的汉字位置
   */
  function matchLabel(query, label, initials) {
    const direct = match(query, label);
    const table = initials || root.PinyinInitials || globalThis.PinyinInitials || {};
    let abbr = '';
    const index = [];
    for (let j = 0; j < label.length; j++) {
      const c = label[j];
      const py = table[c];
      if (py) {
        abbr += py;
        index.push(j);
      } else if (/[A-Za-z0-9]/.test(c)) {
        abbr += c;
        index.push(j);
      }
    }
    const viaPinyin = abbr && abbr !== label ? match(query, abbr) : null;
    if (viaPinyin) {
      const positions = viaPinyin.ranges.flatMap(([a, b]) => Array.from({ length: b - a }, (_, k) => index[a + k]));
      viaPinyin.ranges = toRanges(positions);
    }
    if (!direct) return viaPinyin;
    if (!viaPinyin) return direct;
    return viaPinyin.score > direct.score ? viaPinyin : direct;
  }

  const api = { match, matchLabel, toRanges };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Fuzzy = api;
})(this);
