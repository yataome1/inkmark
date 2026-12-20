// 导出用的 Markdown → HTML（FR-609）。依赖由调用方传入，便于在 Node 中测试。
(function (root) {
  const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /** 仅白名单放行 <br> / <br/> / <br />，用于表格单元格在 html:false 下安全换行（specs/020 FR-2005） */
  function brInlineRule(state, silent) {
    const m = /^<br\s*\/?>/i.exec(state.src.slice(state.pos, state.posMax));
    if (!m) return false;
    if (!silent) state.push('hardbreak', 'br', 0);
    state.pos += m[0].length;
    return true;
  }

  /** 仅白名单放行成对且无属性的 <u>...</u>，用于表格单元格下划线安全渲染（specs/021 FR-2105） */
  function uInlineRule(state, silent) {
    const rest = state.src.slice(state.pos, state.posMax);
    if (!/^<u>/i.test(rest)) return false;
    const closeIdx = rest.slice(3).search(/<\/u>/i);
    if (closeIdx === -1) return false;
    if (!silent) {
      const start = state.pos;
      const max = state.posMax;
      state.push('u_open', 'u', 1);
      state.pos = start + 3;
      state.posMax = start + 3 + closeIdx;
      state.md.inline.tokenize(state);
      state.pos = start;
      state.posMax = max;
      state.push('u_close', 'u', -1);
    }
    state.pos += 3 + closeIdx + 4;
    return true;
  }

  /** 与编辑器相同的行内公式规则：$ 后不能是空白或数字，闭合 $ 前不能是空白 */
  function mathInlineRule(state, silent) {
    const { src, pos, posMax } = state;
    if (src[pos] !== '$' || /[\s\d$]/.test(src[pos + 1] || ' ')) return false;
    for (let i = pos + 1; i < posMax; i++) {
      if (src[i] === '\\') i++;
      else if (src[i] === '$') {
        if (/\s/.test(src[i - 1])) return false;
        if (!silent) state.push('math_inline', 'math', 0).content = src.slice(pos + 1, i);
        state.pos = i + 1;
        return true;
      }
    }
    return false;
  }

  function mathBlockRule(state, startLine, endLine, silent) {
    const lineText = (n) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
    const first = lineText(startLine);
    if (!first.startsWith('$$')) return false;
    if (silent) return true;
    let content;
    let next = startLine + 1;
    const single = first.slice(2).indexOf('$$');
    if (single !== -1) {
      content = first.slice(2, single + 2);
    } else {
      const body = [first.slice(2)];
      while (next < endLine && lineText(next).trimEnd() !== '$$') body.push(lineText(next++));
      next++;
      content = body.join('\n').trim();
    }
    state.line = next;
    state.push('math_block', 'math', 0).content = content;
    return true;
  }

  // ---------------------------------------------------------------- 标题锚点（specs/023 FR-2305）
  // 与 GitHub 网页相同（SC-003 实测）：转小写，删去字母、组合符号、十进制与字母数字（Nd、Nl）、连接符标点、空格和 - 以外的字符，空格逐个换成 -。
  // ²、½、① 等其他数字（No）GitHub 会删去，与 github-slugger 不同。

  const SLUG_STRIP = /[^\p{L}\p{M}\p{Nd}\p{Nl}\p{Pc} -]/gu;
  const slugify = (text) => text.toLowerCase().replace(SLUG_STRIP, '').replace(/ /g, '-');

  /** 按文档顺序生成锚点：重复时依次加 -1、-2…（与 github-slugger 的计数方式一致） */
  function createSlugger() {
    const seen = new Map();
    return (text) => {
      const base = slugify(text);
      let slug = base;
      while (seen.has(slug)) {
        const n = seen.get(base) + 1;
        seen.set(base, n);
        slug = `${base}-${n}`;
      }
      seen.set(slug, 0);
      return slug;
    };
  }

  /** 标题的纯文本，同 GitHub 网页的 textContent：保留行内代码与链接文字，公式取源码，图片与 HTML 标签不计 */
  const TEXT_TOKENS = new Set(['text', 'text_special', 'code_inline', 'math_inline']);
  const headingText = (inline) => (inline.children || []).map((c) => (TEXT_TOKENS.has(c.type) ? c.content : '')).join('');

  /** 文档中的标题：[{ level, text, slug, line, token }]，line 为 0 起始行号 */
  function headingsOf(tokens) {
    const slug = createSlugger();
    const out = [];
    tokens.forEach((t, i) => {
      if (t.type !== 'heading_open') return;
      const text = headingText(tokens[i + 1]);
      out.push({ level: Number(t.tag.slice(1)), text, slug: slug(text), line: t.map ? t.map[0] : -1, token: t });
    });
    return out;
  }

  /** 标题 id 为锚点；[TOC] 目录链接指向同一锚点（FR-2305） */
  function tocRule(state) {
    const { tokens } = state;
    const headings = headingsOf(tokens);
    for (const h of headings) h.token.attrSet('id', h.slug);
    state.env.headings = headings;
    tokens.forEach((t, i) => {
      if (t.type !== 'inline' || !/^\[toc\]$/i.test(t.content) || tokens[i - 1]?.type !== 'paragraph_open') return;
      const items = headings.map(
        (h) => `<li style="margin-left:${(h.level - 1) * 20}px"><a href="#${escapeHtml(h.slug)}">${escapeHtml(h.text)}</a></li>`,
      );
      const html = new state.Token('html_block', '', 0);
      html.content = `<ul class="toc">${items.join('')}</ul>`;
      tokens.splice(i - 1, 3, html);
    });
  }

  // ---------------------------------------------------------------- Front Matter（FR-2301）：导出时不输出

  /** frontMatter 为 TextUtils.frontMatter，与编辑区共用同一判定 */
  const frontMatterRule = (frontMatter) => (state, startLine, _endLine, silent) => {
    if (startLine !== 0 || state.blkIndent !== 0 || state.parentType !== 'root') return false;
    const fm = frontMatter(state.src);
    if (!fm) return false;
    if (silent) return true;
    state.push('front_matter', '', 0).content = fm.body;
    state.line = fm.endLine + 1;
    return true;
  };

  // ---------------------------------------------------------------- GitHub 风格提示块（FR-2303）

  // 图标为自绘几何图形（不使用 GitHub Octicons），线条颜色随标题颜色
  const icon = (paths) =>
    `<svg class="markdown-alert-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  const ALERTS = {
    note: { title: '注意', icon: icon('<circle cx="8" cy="8" r="6.25"/><path d="M8 7.5v3.75M8 4.9v.01"/>') },
    tip: {
      title: '提示',
      icon: icon('<path d="M5.75 11.5C4.4 10.6 3.75 9.3 3.75 8a4.25 4.25 0 0 1 8.5 0c0 1.3-.65 2.6-2 3.5zM6.25 14h3.5"/>'),
    },
    important: { title: '重要', icon: icon('<path d="M2.25 3.25h11.5v8H7.5L4.5 14v-2.75H2.25z"/><path d="M8 5.25v3M8 9.9v.01"/>') },
    warning: { title: '警告', icon: icon('<path d="M8 2 14.5 13.5h-13z"/><path d="M8 6.5v3.25M8 11.6v.01"/>') },
    caution: {
      title: '当心',
      icon: icon('<path d="M5.4 1.75h5.2l3.65 3.65v5.2l-3.65 3.65H5.4L1.75 10.6V5.4z"/><path d="M8 5v3.5M8 10.9v.01"/>'),
    },
  };
  const ALERT_MARK = /^\[!(note|tip|important|warning|caution)\]\s*$/i;

  /** 提示块类型：引用块第一行恰好为 [!TYPE] 时返回小写类型，否则为 null */
  const alertType = (firstLine) => ALERT_MARK.exec(firstLine.trim())?.[1].toLowerCase() || null;

  /** 引用块第一段的第一行为 [!TYPE]：加 class、去掉标记行、插入标题（嵌套在列表与引用中的也识别） */
  function alertRule(state) {
    const { tokens } = state;
    for (let i = tokens.length - 3; i >= 0; i--) {
      const [open, para, inline] = [tokens[i], tokens[i + 1], tokens[i + 2]];
      if (open.type !== 'blockquote_open' || para.type !== 'paragraph_open' || inline.type !== 'inline') continue;
      const nl = inline.content.indexOf('\n');
      const type = alertType(nl === -1 ? inline.content : inline.content.slice(0, nl));
      if (!type) continue;
      open.attrJoin('class', `markdown-alert markdown-alert-${type}`);
      const title = new state.Token('html_block', '', 0);
      title.content = `<p class="markdown-alert-title">${ALERTS[type].icon}${ALERTS[type].title}</p>\n`;
      if (nl === -1) {
        tokens.splice(i + 1, 3, title); // 只有标记行：连同空段落一起去掉
      } else {
        inline.content = inline.content.slice(nl + 1);
        if (inline.map) inline.map = [inline.map[0] + 1, inline.map[1]];
        tokens.splice(i + 1, 0, title);
      }
    }
  }

  /** deps: { MarkdownIt, footnote, mark, taskLists, renderMath(source, display), highlight(code, lang) } */
  /** 允许本地 file: 图片与链接；仍拒绝 javascript:、vbscript: 与非图片的 data: */
  function validateLink(url) {
    const u = url.trim().toLowerCase();
    if (/^(javascript|vbscript):/.test(u)) return false;
    return !u.startsWith('data:') || /^data:image\/(gif|png|jpeg|webp);/.test(u);
  }

  /** frontMatter 可选：(text) => { endLine, body } | null（TextUtils.frontMatter） */
  function create({ MarkdownIt, footnote, mark, taskLists, renderMath, highlight, frontMatter }) {
    const md = new MarkdownIt({
      html: true,
      linkify: true,
      breaks: true, // 与编辑区一致：源码换行即显示换行
      highlight(code, lang) {
        const html = highlight(code, lang);
        return html === null ? '' : `<pre class="hljs"><code>${html}</code></pre>`;
      },
    })
      .use(footnote)
      .use(mark)
      .use(taskLists);
    md.validateLink = validateLink;
    md.inline.ruler.after('escape', 'math_inline', mathInlineRule);
    md.block.ruler.before('fence', 'math_block', mathBlockRule, { alt: ['paragraph', 'blockquote', 'list'] });
    if (frontMatter) {
      md.block.ruler.before('table', 'front_matter', frontMatterRule(frontMatter));
      md.renderer.rules.front_matter = () => '';
    }
    md.core.ruler.after('block', 'alert', alertRule);
    md.core.ruler.push('toc', tocRule);
    md.renderer.rules.math_inline = (tokens, i) => renderMath(tokens[i].content, false);
    md.renderer.rules.math_block = (tokens, i) => `<div class="math-block">${renderMath(tokens[i].content, true)}</div>`;
    const fence = md.renderer.rules.fence;
    md.renderer.rules.fence = (tokens, i, ...rest) =>
      tokens[i].info.trim().toLowerCase() === 'mermaid'
        ? `<div class="language-mermaid">${escapeHtml(tokens[i].content)}</div>`
        : fence(tokens, i, ...rest);
    const render = (markdown) => md.render(markdown);
    /** 与导出相同解析得到的标题与锚点（FR-2305、FR-2306）：[{ level, text, slug, line }] */
    render.headings = (markdown) => {
      const env = {};
      md.parse(markdown, env);
      return env.headings.map(({ level, text, slug, line }) => ({ level, text, slug, line }));
    };
    return render;
  }

  const api = { create, slugify, createSlugger, alertType, ALERTS, mathInlineRule, brInlineRule, uInlineRule, validateLink };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MarkdownHtml = api;
})(this);
