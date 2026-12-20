// 查找替换的纯函数（specs/025 FR-2502、FR-2505、FR-2506）：收集匹配、展开替换串、UTF-8 字节数。Node 可测，也在 Worker 中使用。
'use strict';

(function (root) {
  /** 字符串按 UTF-8 编码的字节数（判定超过 5MB 的文件，FR-2502） */
  function utf8Length(s) {
    let n = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) {
        n += 4;
        i++;
      } else n += 3;
    }
    return n;
  }

  /** s 的 UTF-8 字节数是否超过 limit：多数情况只看长度即可判定 */
  function exceedsBytes(s, limit) {
    if (s.length > limit) return true; // 每个 UTF-16 单元至少 1 字节
    if (s.length * 3 <= limit) return false; // 每个 UTF-16 单元至多 3 字节
    return utf8Length(s) > limit;
  }

  /**
   * 用 re（须带 g 标志）在 text 中收集匹配：[{ from, to, groups }]。
   * - 空匹配后前进一个码点，不会死循环；
   * - limit：最多收集的个数，再多则 overflow 为 true 并停止；
   * - rendered（即时渲染的可见文字）：跨越 \0 边界的匹配丢弃；含换行的匹配丢弃并置 crossLine。
   */
  function collectMatches(text, re, { limit = Infinity, rendered = false } = {}) {
    const matches = [];
    let overflow = false;
    let crossLine = false;
    re.lastIndex = 0;
    for (;;) {
      const m = re.exec(text);
      if (!m) break;
      const from = m.index;
      const to = from + m[0].length;
      if (from === to) {
        if (from >= text.length) re.lastIndex = text.length + 1;
        else re.lastIndex = from + (text.codePointAt(from) > 0xffff ? 2 : 1);
      }
      if (rendered && m[0].includes('\0')) continue;
      if (rendered && m[0].includes('\n')) {
        crossLine = true;
        continue;
      }
      if (matches.length >= limit) {
        overflow = true;
        break;
      }
      matches.push({ from, to, groups: m.length > 1 ? m.slice(1) : [] });
      if (re.lastIndex > text.length) break;
    }
    re.lastIndex = 0;
    return { matches, overflow, crossLine };
  }

  /** 正则替换串：$1…$9 为捕获组（未参与匹配的组为空），$& 为整个匹配，$$ 为 $；其他 $ 原样保留，$10 为 $1 加 0 */
  function expandReplacement(template, match, groups) {
    return template.replace(/\$([$&]|[1-9])/g, (all, c) => {
      if (c === '$') return '$';
      if (c === '&') return match;
      const n = Number(c);
      return n > groups.length ? all : (groups[n - 1] ?? '');
    });
  }

  const api = { utf8Length, exceedsBytes, collectMatches, expandReplacement };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FindUtils = api;
})(this);
