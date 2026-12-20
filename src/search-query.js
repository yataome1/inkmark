// 查找条件 → RegExp（specs/025 FR-2504，与 specs/024 工作区搜索共用，两边匹配语义一致）。纯函数，Node 可测。
//
// compile({ text, caseSensitive, wholeWord, regex }) -> { re } | { error }
//   - re 带 g、m、u 标志，不区分大小写时含 i；正则关闭时 text 按字面匹配。text 为空时返回 { re: null }。
//   - error 为提示文字“正则表达式有误”。
//   - 全词匹配：匹配一端的字符是 CJK（汉字、假名、谚文）时这一端不加限制；否则相邻字符不能是单词字符
//     （字母、数字、下划线，CJK 视为边界）。因此 test 不匹配 testing、匹配“中test文”；纯中文查找词不受限制。
//
// macOS 12 的 WebKit 不支持后行断言，全词匹配因此不写进正则本身：re 是 RegExp 的子类 WordRegExp，
// 其 exec 在每个匹配后检查两端边界，不满足时从下一个字符重试。exec、test、String#matchAll / replace / search
// 都经过它（规范中的 RegExpExec），用法与普通 RegExp 相同。
// 注意：postMessage 结构化克隆会丢掉子类，跨 Worker 请传 compile 的参数在对方重新 compile。
// 正则模式下边界在匹配之后检查（不参与回溯），可变长的正则在边界不满足时不会退而求其次改用更短的匹配。
'use strict';

(function (root) {
  const ERROR = '正则表达式有误';
  const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
  const WORD = /[\p{L}\p{N}_]/u;

  const isCjk = (ch) => !!ch && CJK.test(ch);
  /** 单词字符：字母、数字、下划线，CJK 除外（CJK 视为边界） */
  const isWordChar = (ch) => !!ch && WORD.test(ch) && !CJK.test(ch);

  /** s 中 i 处开始的码点（字符串） */
  function charAt(s, i) {
    if (i < 0 || i >= s.length) return '';
    return String.fromCodePoint(s.codePointAt(i));
  }
  /** s 中 i 之前的一个码点 */
  function charBefore(s, i) {
    if (i <= 0) return '';
    const low = s.charCodeAt(i - 1);
    if (i >= 2 && low >= 0xdc00 && low <= 0xdfff) {
      const high = s.charCodeAt(i - 2);
      if (high >= 0xd800 && high <= 0xdbff) return s.slice(i - 2, i);
    }
    return s[i - 1];
  }

  /** s 中 [from, to) 是否满足全词匹配的边界规则 */
  function isWholeWord(s, from, to) {
    const left = from === to ? '' : charAt(s, from);
    const right = from === to ? '' : charBefore(s, to);
    const leftOk = isCjk(left) || !isWordChar(charBefore(s, from));
    const rightOk = isCjk(right) || !isWordChar(charAt(s, to));
    return leftOk && rightOk;
  }

  class WordRegExp extends RegExp {
    constructor(source, flags = '') {
      // 必须带 g 或 y：不满足边界时要从 lastIndex 处继续找
      super(source, /[gy]/.test(flags) ? flags : `${flags}g`);
    }
    exec(s) {
      s = String(s);
      for (;;) {
        const m = super.exec(s);
        if (!m || isWholeWord(s, m.index, m.index + m[0].length)) return m;
        if (this.sticky) {
          this.lastIndex = 0;
          return null;
        }
        const next = m.index + (charAt(s, m.index).length || 1);
        if (next > s.length) {
          this.lastIndex = 0;
          return null;
        }
        this.lastIndex = next;
      }
    }
  }

  const escape = (text) => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

  /**
   * @param {{ text: string, caseSensitive?: boolean, wholeWord?: boolean, regex?: boolean }} q
   * @returns {{ re: RegExp|null } | { error: string }}
   */
  function compile({ text, caseSensitive = false, wholeWord = false, regex = false }) {
    if (!text) return { re: null };
    const source = regex ? text : escape(text);
    const flags = `gmu${caseSensitive ? '' : 'i'}`;
    try {
      return { re: wholeWord ? new WordRegExp(source, flags) : new RegExp(source, flags) };
    } catch {
      return { error: ERROR };
    }
  }

  const api = { compile, escape, isWholeWord, isWordChar, ERROR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SearchQuery = api;
})(this);
