// 纯函数：字数统计、大纲解析、缩放与路径。浏览器中挂到 window.TextUtils，Node 中供测试 require。
(function (root) {
  const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
  const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/g;
  const WORD = /[A-Za-z0-9À-ɏ]+(?:['’-][A-Za-z0-9À-ɏ]+)*/g;

  function stripInline(s) {
    return (
      s
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/<[^>]+>/g, '')
        .replace(/[*~`]/g, '')
        // 单词中间的 _ 不是强调符号（CommonMark），如 snake_case
        .replace(/(^|[^\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}])/gu, '$1')
        .trim()
    );
  }

  const FRONT_MATTER_LIMIT = 65536;
  /** 标量值：成对引号内的原文；不带引号时去掉行尾的 ` #` 注释（YAML 与 TOML 相同） */
  function scalar(v) {
    const quoted = /^(["'])(.*?)\1(\s+#.*)?$/.exec(v);
    return quoted ? quoted[2] : v.replace(/\s+#.*$/, '').trim();
  }

  /**
   * 文档开头的 YAML（`---` … `---` / `...`）或 TOML（`+++` … `+++`）Front Matter（specs/023 FR-2301）。
   * 只看前 64KB；没有结束行时返回 null。end 为结束行末尾的位置（不含换行），endLine 为结束行的 0 起始行号。
   * keys 为第 0 列的 `key:` / `key =` 行数；title 只取第一个 title 行的值并去掉成对引号，不做完整解析。
   */
  function frontMatter(text) {
    const head = text.slice(0, FRONT_MATTER_LIMIT);
    const nl = head.indexOf('\n');
    if (nl === -1) return null;
    const open = head.slice(0, nl).trimEnd();
    if (open !== '---' && open !== '+++') return null;
    const lang = open === '---' ? 'yaml' : 'toml';
    let pos = nl + 1;
    for (let line = 1; pos <= head.length; line++) {
      let next = head.indexOf('\n', pos);
      if (next === -1) {
        if (head.length < text.length) return null; // 结束行可能被 64KB 截断
        next = head.length;
      }
      const t = head.slice(pos, next).trimEnd();
      if (lang === 'yaml' ? t === '---' || t === '...' : t === '+++') {
        const body = head.slice(nl + 1, Math.max(nl + 1, pos - 1));
        const rows = pos > nl + 1 ? body.split('\n') : [];
        const keyRe = lang === 'yaml' ? /^[^\s#:-][^:]*:(\s|$)/ : /^[^\s#=[][^=]*=/;
        const titleRe = lang === 'yaml' ? /^title\s*:\s*(.*)$/ : /^title\s*=\s*(.*)$/;
        const titleRow = rows.map((r) => titleRe.exec(r.trimEnd())).find(Boolean);
        return {
          lang,
          end: next,
          endLine: line,
          body,
          keys: rows.filter((r) => keyRe.test(r)).length,
          title: titleRow ? scalar(titleRow[1].trim()) || null : null,
        };
      }
      pos = next + 1;
    }
    return null;
  }

  /** 去掉 Front Matter 后的正文 */
  const withoutFrontMatter = (markdown) => {
    const fm = frontMatter(markdown);
    return fm ? markdown.slice(fm.end) : markdown;
  };

  /** 字数：中日韩按字计，其他按词计；字符：去掉 Markdown 标记后的非空白字符；不计 Front Matter（FR-2301） */
  function countWords(markdown) {
    const text = withoutFrontMatter(markdown)
      .split('\n')
      .filter((l) => !FENCE.test(l))
      .map((l) => stripInline(l.replace(/^\s*(#{1,6}\s|>\s?|[-*+]\s(\[[ xX]\]\s)?|\d+[.)]\s|\|)/, '')))
      .join('\n')
      .replace(/\|/g, ' ');
    const cjk = (text.match(CJK) || []).length;
    const words = (text.replace(CJK, ' ').match(WORD) || []).length;
    return { words: cjk + words, chars: text.replace(/\s/g, '').length };
  }

  /** 解析 ATX 与 Setext 标题，跳过代码围栏与 Front Matter（FR-2301）；line 为全文的 0 起始行号 */
  function parseHeadings(markdown) {
    const lines = markdown.split('\n');
    const out = [];
    let fence = null;
    const fm = frontMatter(markdown);
    for (let i = fm ? fm.endLine + 1 : 0; i < lines.length; i++) {
      const line = lines[i];
      const f = line.match(FENCE);
      if (f) {
        if (!fence) fence = f[1][0];
        else if (f[1][0] === fence) fence = null;
        continue;
      }
      if (fence) continue;
      const atx = line.match(/^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/);
      if (atx) {
        out.push({ level: atx[1].length, text: stripInline(atx[2]), line: i });
        continue;
      }
      const next = lines[i + 1];
      if (next !== undefined && line.trim() && !/^\s{0,3}([-*+>|]|\d+[.)])/.test(line)) {
        if (/^\s{0,3}=+\s*$/.test(next)) out.push({ level: 1, text: stripInline(line), line: i++ });
        else if (/^\s{0,3}-+\s*$/.test(next)) out.push({ level: 2, text: stripInline(line), line: i++ });
      }
    }
    return out;
  }

  /**
   * 大纲项 item（parseHeadings 的结果之一）对应的导出规则标题（rendered 为 MarkdownHtml headings() 的结果，specs/023 FR-2307）。
   * 先按行号；对不上时，同文字的标题在两边数目相同才按序号对应，否则返回 null，避免复制错误的锚点。
   */
  function matchHeading(outline, rendered, item) {
    const byLine = rendered.find((x) => x.line === item.line);
    if (byLine) return byLine;
    const same = rendered.filter((x) => x.text.trim() === item.text);
    const mine = outline.filter((x) => x.text === item.text);
    return same.length === mine.length ? same[mine.indexOf(item)] || null : null;
  }

  const ZOOM_MIN = 0.5;
  const ZOOM_MAX = 3;

  /** 缩放比例：保留一位小数并限制在 50%–300%；无效值为 1（FR-1108） */
  function normalizeZoom(value) {
    const z = Number(value);
    if (!Number.isFinite(z) || z <= 0) return 1;
    return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 10) / 10));
  }

  /** 放大（direction = 1）或缩小（-1）一档 10%（FR-1107） */
  const stepZoom = (zoom, direction) => normalizeZoom(zoom + direction * 0.1);

  /** 按位置替换文本，edits 互不重叠：[{ from, to, insert }] */
  function applyEdits(text, edits) {
    let out = text;
    for (const e of [...edits].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
    return out;
  }

  // ---------------------------------------------------------------- 路径（specs/015 plan 设计要点 4）
  // os 为 'windows'（`\`，兼容 `/`）或 'macos'（只有 `/`）；浏览器中由 PlatformKeys.currentOs() 取得。

  const SEP = { windows: /[\\/]/, macos: /\// };
  const sepOf = (os) => (os === 'macos' ? '/' : '\\');

  const basename = (p, os) => p.split(SEP[os] || SEP.windows).pop();

  function dirname(p, os) {
    const parts = p.split(SEP[os] || SEP.windows);
    parts.pop();
    const dir = parts.join(sepOf(os));
    return os === 'macos' && dir === '' && p.startsWith('/') ? '/' : dir;
  }

  /** Windows：盘符或 UNC；macOS：`/` 开头 */
  const isAbsolutePath = (p, os) => (os === 'macos' ? p.startsWith('/') : /^([A-Za-z]:[\\/]|[\\/]{2})/.test(p));

  const joinPath = (dir, name, os) => (dir.endsWith(sepOf(os)) ? dir + name : dir + sepOf(os) + name);

  /** 相对路径按 base 目录解析（文档中的链接一律用 `/` 或 `\`），绝对路径原样返回 */
  function resolvePath(base, rel, os) {
    if (isAbsolutePath(rel, os)) return rel;
    const split = (x) => (os === 'macos' ? x.split('/') : x.replace(/\\/g, '/').split('/'));
    const out = split(base);
    for (const seg of split(rel.replace(/\\/g, '/'))) {
      if (seg === '..') {
        if (out.length > 1) out.pop();
      } else if (seg && seg !== '.') out.push(seg);
    }
    return out.join(sepOf(os));
  }

  /** 本地路径 → file 地址：`file:///C:/a%20b`、`file:///Users/a%20b` */
  function fileUrl(p, os) {
    const s = os === 'macos' ? p : p.replace(/\\/g, '/');
    const abs = s.startsWith('/') ? s : '/' + s;
    return (
      'file://' +
      abs
        .split('/')
        .map((seg, i) => (i === 1 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
        .join('/')
    );
  }

  /**
   * 富文本粘贴等待图片保存期间，插入范围随文档修改映射（specs/026 审查 M2）。changes 为 CodeMirror 的 ChangeSet。
   * 空范围与选区边缘的输入留在范围外；修改落在选区内部时（如输入替换了选区），范围收缩为修改之后的空点，
   * 用户输入的文字都不会被随后插入的内容替换。
   */
  function mapPasteRange(range, changes) {
    let inside = false;
    changes.iterChangedRanges((fromA, toA) => {
      if (fromA < range.to && toA > range.from) inside = true;
    });
    if (range.from === range.to || inside) {
      const at = changes.mapPos(range.to, 1);
      return { from: at, to: at };
    }
    return { from: changes.mapPos(range.from, 1), to: changes.mapPos(range.to, -1) };
  }

  /**
   * 把 a 改为 b 的最小替换：去掉相同的开头与结尾，不拆开代理对（specs/022 恢复此版本时光标留在不同之处）
   * @returns {{ from: number, to: number, insert: string }} 替换 a 中 [from, to) 为 insert
   */
  function diffRange(a, b) {
    const max = Math.min(a.length, b.length);
    let start = 0;
    while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
    if (start > 0 && start < max && /[\uD800-\uDBFF]/.test(a[start - 1])) start--;
    let end = 0;
    while (end < max - start && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
    if (end > 0 && end < max - start && /[\uDC00-\uDFFF]/.test(a[a.length - end])) end--;
    return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
  }

  const api = {
    diffRange,
    mapPasteRange,
    frontMatter,
    matchHeading,
    countWords,
    parseHeadings,
    stripInline,
    normalizeZoom,
    stepZoom,
    applyEdits,
    basename,
    dirname,
    isAbsolutePath,
    joinPath,
    resolvePath,
    fileUrl,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TextUtils = api;
})(this);
