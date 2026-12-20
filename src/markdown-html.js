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
  // 与 GitHub（github-slugger）相同：转小写，删去字母、组合符号、数字、连接符标点、空格和 - 以外的字符，空格逐个换成 -

  const SLUG_STRIP = /[^\p{L}\p{M}\p{N}\p{Pc} -]/gu;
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

  function tocRule(state) {
    const { tokens } = state;
    const headings = [];
    tokens.forEach((t, i) => {
      if (t.type !== 'heading_open') return;
      const id = `h-${headings.length + 1}`;
      t.attrSet('id', id);
      headings.push({ id, level: Number(t.tag.slice(1)), text: tokens[i + 1].children.map((c) => c.content).join('') });
    });
    tokens.forEach((t, i) => {
      if (t.type !== 'inline' || !/^\[toc\]$/i.test(t.content) || tokens[i - 1]?.type !== 'paragraph_open') return;
      const items = headings.map(
        (h) => `<li style="margin-left:${(h.level - 1) * 20}px"><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`,
      );
      const html = new state.Token('html_block', '', 0);
      html.content = `<ul class="toc">${items.join('')}</ul>`;
      tokens.splice(i - 1, 3, html);
    });
  }

  /** deps: { MarkdownIt, footnote, mark, taskLists, renderMath(source, display), highlight(code, lang) } */
  /** 允许本地 file: 图片与链接；仍拒绝 javascript:、vbscript: 与非图片的 data: */
  function validateLink(url) {
    const u = url.trim().toLowerCase();
    if (/^(javascript|vbscript):/.test(u)) return false;
    return !u.startsWith('data:') || /^data:image\/(gif|png|jpeg|webp);/.test(u);
  }

  function create({ MarkdownIt, footnote, mark, taskLists, renderMath, highlight }) {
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
    md.core.ruler.push('toc', tocRule);
    md.renderer.rules.math_inline = (tokens, i) => renderMath(tokens[i].content, false);
    md.renderer.rules.math_block = (tokens, i) => `<div class="math-block">${renderMath(tokens[i].content, true)}</div>`;
    const fence = md.renderer.rules.fence;
    md.renderer.rules.fence = (tokens, i, ...rest) =>
      tokens[i].info.trim().toLowerCase() === 'mermaid'
        ? `<div class="language-mermaid">${escapeHtml(tokens[i].content)}</div>`
        : fence(tokens, i, ...rest);
    return (markdown) => md.render(markdown);
  }

  const api = { create, slugify, createSlugger, mathInlineRule, brInlineRule, uInlineRule, validateLink };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MarkdownHtml = api;
})(this);
