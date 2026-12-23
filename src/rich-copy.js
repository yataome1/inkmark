// 复制为富文本（specs/026 FR-2606、FR-2607）：渲染 → 公式与图表转为 PNG → 本地图片内嵌 → 样式内联。
// 写入剪贴板由调用方交给 Rust（clipboard_write_rich）。纯函数部分在 Node 中供测试 require。
/* global Render, ExportHtml */
'use strict';

(function (root) {
  const IMAGE_MAX = 10 * 1024 * 1024; // 单张本地图片
  const TOO_LARGE = Symbol('too-large');
  const IMAGES_TOTAL = 30 * 1024 * 1024; // 全部本地图片合计
  const SCALE = 2; // 公式、图表的清晰度不低于屏幕显示（US2-3）
  const CONCURRENCY = 4;
  const MAX_WIDTH = 860; // 与导出 HTML 的正文宽度一致

  // 设计系统浅色主题的值：不读取运行时 CSS，深色主题下同样按浅色复制（US2-7）
  const C = {
    fg: '#333333',
    border: '#e3e5e8',
    accent: '#4a7dff',
    codeBg: '#f3f4f6',
    markBg: '#fff3a3',
    muted: '#8a8f98',
    head: '#f6f7f9',
  };
  const ALERT = { note: '#3a6cf0', tip: '#18834a', important: '#8250df', warning: '#9a6516', caution: '#d1453b' };
  const FONT = "-apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";
  const MONO = "Consolas, Menlo, Monaco, 'Microsoft YaHei', monospace";
  const BODY = `font-family:${FONT};font-size:16px;line-height:1.75;color:${C.fg};background:#ffffff`;
  const H = (size, extra = '') => `margin:1.2em 0 .6em;font-size:${size};font-weight:600;line-height:1.4${extra}`;

  const TAG = {
    h1: H('2em'),
    h2: H('1.5em'),
    h3: H('1.25em'),
    h4: H('1em'),
    h5: H('.875em'),
    h6: H('.85em', `;color:${C.muted}`),
    p: 'margin:0 0 1em',
    ul: 'margin:0 0 1em;padding-left:2em',
    ol: 'margin:0 0 1em;padding-left:2em',
    li: 'margin:.25em 0',
    blockquote: `margin:0 0 1em;padding:0 0 0 14px;border-left:3px solid ${C.border};color:${C.muted}`,
    pre: `margin:0 0 1em;padding:12px 14px;border-radius:4px;background:${C.codeBg};overflow:auto;white-space:pre;font-family:${MONO};font-size:14px;line-height:1.5;color:#24292e`,
    code: `padding:1px 4px;border-radius:3px;background:${C.codeBg};font-family:${MONO};font-size:.9em`,
    table: 'margin:0 0 1em;border-collapse:collapse',
    th: `padding:4px 12px;border:1px solid ${C.border};background:${C.head};font-weight:600`,
    td: `padding:4px 12px;border:1px solid ${C.border}`,
    a: `color:${C.accent};text-decoration:none`,
    hr: `margin:1.5em 0;border:0;border-top:1px solid ${C.border}`,
    img: 'max-width:100%',
    mark: `background:${C.markBg};color:inherit`,
  };

  // highlight.js 的 GitHub 浅色主题（vendor/highlight/github.min.css）转写为内联颜色
  const HLJS = {};
  for (const [names, style] of [
    ['keyword doctag template-tag template-variable type', 'color:#d73a49'],
    ['title', 'color:#6f42c1'],
    ['attr attribute literal meta number operator selector-attr selector-class selector-id variable', 'color:#005cc5'],
    ['string regexp', 'color:#032f62'],
    ['built_in symbol', 'color:#e36209'],
    ['comment code formula', 'color:#6a737d'],
    ['name quote selector-pseudo selector-tag', 'color:#22863a'],
    ['subst', 'color:#24292e'],
    ['section', 'color:#005cc5;font-weight:700'],
    ['bullet', 'color:#735c0f'],
    ['emphasis', 'font-style:italic'],
    ['strong', 'font-weight:700'],
    ['addition', 'color:#22863a;background-color:#f0fff4'],
    ['deletion', 'color:#b31d28;background-color:#ffeef0'],
  ]) {
    for (const n of names.split(' ')) HLJS[n] = style;
  }

  /** 元素的内联样式（纯函数）：tag 为小写标签名，classes 为 class 列表，inPre 是否在代码块内，alert 为所在提示块类型 */
  function styleFor({ tag, classes = [], inPre = false, alert = null }) {
    const has = (c) => classes.includes(c);
    if (tag === 'span' && classes.some((c) => c.startsWith('hljs-'))) {
      // `.hljs-variable.language_` 等组合与关键字同色
      if (has('language_')) return HLJS.keyword;
      const name = classes.find((c) => c.startsWith('hljs-') && HLJS[c.slice(5)]);
      return name ? HLJS[name.slice(5)] : '';
    }
    if (tag === 'code' && inPre) return `font-family:${MONO}`;
    if (tag === 'li' && has('task-list-item')) return `${TAG.li};list-style:none`;
    if (tag === 'div' && has('markdown-alert') && alert) return `margin:0 0 1em;padding:0 0 0 14px;border-left:3px solid ${ALERT[alert]}`;
    if (tag === 'p' && has('markdown-alert-title') && alert) return `margin:0 0 .25em;font-weight:600;color:${ALERT[alert]}`;
    if (tag === 'div' && (has('math-block') || has('language-mermaid'))) return 'margin:0 0 1em;text-align:center';
    return TAG[tag] || '';
  }

  /** 本地图片按出现顺序决定是否内嵌：单张 ≤ 10MB 且累计 ≤ 30MB（纯函数，边界情况） */
  function planImages(sizes) {
    let total = 0;
    return sizes.map((size) => {
      if (size > IMAGE_MAX || total + size > IMAGES_TOTAL) return false;
      total += size;
      return true;
    });
  }

  // ---------------------------------------------------------------- 浏览器部分

  const MIME = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    bmp: 'image/bmp',
    svg: 'image/svg+xml',
  };

  function toBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  /** SVG 画到白底画布导出 PNG。必须用 data: 地址：blob: 地址中含 foreignObject 时画布被污染（research R1） */
  function rasterize(svgText, width, height) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.ceil(width * SCALE));
          canvas.height = Math.max(1, Math.ceil(height * SCALE));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/png'));
        } catch (e) {
          reject(e);
        }
      };
      img.onerror = () => reject(new Error('无法生成图片'));
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
    });
  }

  async function pool(items, run) {
    let next = 0;
    const worker = async () => {
      while (next < items.length) {
        const i = next++;
        await run(items[i], i);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  }

  const texOf = (el) => el.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim() || el.textContent.trim();

  /** 一个 KaTeX 公式 → { src, width, height, depth }；在页面中测量（不折行），放进 foreignObject 栅格化 */
  async function formulaImage(katexEl, css, host) {
    const box = document.createElement('span');
    box.style.cssText = 'display:inline-block;white-space:nowrap';
    const marker = document.createElement('span'); // 零高度行内块的顶边即基线
    marker.style.cssText = 'display:inline-block;width:0;height:0';
    const line = document.createElement('div');
    line.append(marker, box);
    box.append(document.importNode(katexEl, true));
    host.append(line);
    try {
      const r = box.getBoundingClientRect();
      const width = Math.ceil(r.width) + 2;
      const height = Math.ceil(r.height) + 2;
      const depth = Math.max(0, r.bottom - marker.getBoundingClientRect().top);
      const xhtml = new XMLSerializer().serializeToString(box);
      const svg =
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">` +
        `<div xmlns="http://www.w3.org/1999/xhtml" style="font-size:16px;color:${C.fg};padding:1px;white-space:nowrap"><style>${css}</style>${xhtml}</div>` +
        '</foreignObject></svg>';
      return { src: await rasterize(svg, width, height), width, height, depth };
    } finally {
      line.remove();
    }
  }

  async function mermaidImage(svgEl) {
    const vb = (svgEl.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (vb.length !== 4 || !(vb[2] > 0 && vb[3] > 0)) throw new Error('无法确定图表尺寸');
    const clone = svgEl.cloneNode(true);
    clone.setAttribute('width', vb[2]);
    clone.setAttribute('height', vb[3]);
    clone.removeAttribute('style');
    if (!clone.getAttribute('xmlns')) clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const src = await rasterize(new XMLSerializer().serializeToString(clone), vb[2], vb[3]);
    const width = Math.min(vb[2], MAX_WIDTH);
    return { src, width: Math.round(width), height: Math.round((vb[3] * width) / vb[2]) };
  }

  function img(doc, { src, width, height, alt, style = '' }) {
    const el = doc.createElement('img');
    el.setAttribute('src', src);
    if (width) el.setAttribute('width', String(Math.round(width)));
    if (height) el.setAttribute('height', String(Math.round(height)));
    el.setAttribute('alt', alt || '');
    if (style) el.setAttribute('style', style);
    return el;
  }

  function codeFallback(doc, text, block) {
    const code = doc.createElement('code');
    code.textContent = text;
    if (!block) return code;
    const pre = doc.createElement('pre');
    pre.append(code);
    return pre;
  }

  /** 先记下每个元素的样式（提示块类型要从祖先的 class 取），再统一写入并删去 class、id */
  function inlineStyles(container) {
    const all = [...container.querySelectorAll('*')];
    const styles = all.map((el) => {
      const alertEl = el.closest('.markdown-alert');
      const alert = alertEl ? /markdown-alert-(\w+)/.exec(alertEl.className)?.[1] : null;
      return styleFor({ tag: el.tagName.toLowerCase(), classes: [...el.classList], inPre: !!el.closest('pre'), alert });
    });
    all.forEach((el, i) => {
      const own = el.getAttribute('style');
      const style = [styles[i], own].filter(Boolean).join(';');
      if (style) el.setAttribute('style', style);
      el.removeAttribute('class');
      el.removeAttribute('id');
    });
  }

  /**
   * @param {string} markdown 选区或整篇（不含 Front Matter）
   * @param {{ docDir: string|null, readImage: (path: string) => Promise<ArrayBuffer>, os?: string }} deps
   * @returns {Promise<{ html: string, oversized: number }>}
   */
  async function build(markdown, { docDir, readImage, os }) {
    const mermaidSources = []; // 图表渲染后 div 中只剩 SVG，失败回退时要用源码（审查 L3）
    const doc = new DOMParser().parseFromString(await Render.renderDocument(markdown, mermaidSources), 'text/html'); // 惰性解析，图片不加载
    const body = doc.body;

    // 公式：失败时保留源码，不中断（边界情况）
    const formulas = [...body.querySelectorAll('.katex')].filter((el) => !el.parentElement.closest('.katex'));
    if (formulas.length) {
      const css = await ExportHtml.katexCss();
      const host = document.createElement('div');
      host.style.cssText = `position:fixed;left:-100000px;top:0;font-size:16px;color:${C.fg};pointer-events:none`;
      document.body.append(host);
      try {
        // 逐个生成：并发时 WebKit 偶有内嵌字体未就绪即绘制，分子分母等字形缺失（research R1）
        for (const el of formulas) {
          const display = el.parentElement.closest('.katex-display');
          const tex = texOf(el);
          let node;
          try {
            const f = await formulaImage(el, css, host);
            node = img(doc, { ...f, alt: tex, style: display ? '' : `vertical-align:-${f.depth.toFixed(1)}px` });
          } catch {
            node = codeFallback(doc, tex, !!display);
          }
          (display || el).replaceWith(node);
        }
      } finally {
        host.remove();
      }
    }

    // Mermaid 图表（导出流程已渲染为浅色 SVG）；语法错误时 div 中只有源码
    await pool([...body.querySelectorAll('.language-mermaid')], async (el, i) => {
      const source = mermaidSources[i] ?? el.textContent;
      const svg = el.querySelector('svg');
      if (!svg) return el.replaceWith(codeFallback(doc, source, true));
      try {
        el.replaceChildren(img(doc, { ...(await mermaidImage(svg)), alt: '图表' }));
      } catch {
        el.replaceWith(codeFallback(doc, source, true));
      }
    });

    // 本地图片内嵌；网络图片保留地址（FR-2607）
    const locals = [];
    for (const el of body.querySelectorAll('img')) {
      const src = el.getAttribute('src') || '';
      if (/^(https?:|data:)/i.test(src)) continue;
      const r = Render.resolveImage(src, docDir, os);
      if (r?.path) locals.push({ el, path: r.path });
    }
    const loaded = await Promise.all(
      locals.map(({ path }) =>
        // 超过单张上限时 Rust 不读取，报“图片过大”（审查 M4）
        readImage(path, IMAGE_MAX).then(
          (b) => new Uint8Array(b),
          (e) => (/图片过大/.test(String(e)) ? TOO_LARGE : null),
        ),
      ),
    );
    const plan = planImages(loaded.map((b) => (b === TOO_LARGE ? Infinity : b ? b.length : 0)));
    let oversized = 0;
    await pool(locals, async ({ el, path }, i) => {
      const bytes = loaded[i];
      if (!bytes) return;
      if (!plan[i]) {
        oversized++;
        el.setAttribute('src', `file:///${path.replace(/\\/g, '/').replace(/^\/+/, '')}`);
        return;
      }
      const ext = path.split('.').pop().toLowerCase();
      if (ext === 'svg') {
        // 邮件、公众号多不支持 SVG 图片：按显示尺寸转为 PNG
        const text = new TextDecoder().decode(bytes);
        const probe = await new Promise((resolve) => {
          const im = new Image();
          im.onload = () => resolve(im);
          im.onerror = () => resolve(null);
          im.src = `data:image/svg+xml;base64,${toBase64(bytes)}`;
        });
        if (probe?.naturalWidth) {
          el.setAttribute('src', await rasterize(text, probe.naturalWidth, probe.naturalHeight).catch(() => probe.src));
          return;
        }
      }
      el.setAttribute('src', `data:${MIME[ext] || 'image/png'};base64,${toBase64(bytes)}`);
    });

    // 任务列表的勾选框、提示块图标：目标程序多会丢弃表单控件与内嵌 SVG，改为文字
    for (const box of body.querySelectorAll('input[type=checkbox]'))
      box.replaceWith(doc.createTextNode(box.hasAttribute('checked') ? '☑ ' : '☐ '));
    for (const icon of body.querySelectorAll('svg.markdown-alert-icon')) icon.remove();

    inlineStyles(body);
    // data-inkmark：粘贴回 Inkmark 时识别为自己生成的内容，改用纯文本（Markdown 源码，审查 L1）
    return { html: `<div data-inkmark="1" style="${BODY}">${body.innerHTML}</div>`, oversized };
  }

  /** 单个 KaTeX 公式元素转为白底高清 PNG Blob（specs/031 块级公式复制为图片） */
  async function formulaToPngBlob(katexEl) {
    if (!katexEl) throw new Error('无可复制的公式');
    const css = await ExportHtml.katexCss();
    const host = document.createElement('div');
    host.style.cssText = `position:fixed;left:-100000px;top:0;font-size:16px;color:${C.fg};pointer-events:none`;
    document.body.append(host);
    try {
      const { src } = await formulaImage(katexEl, css, host);
      const bytes = Uint8Array.from(atob(src.slice(src.indexOf(',') + 1)), (c) => c.charCodeAt(0));
      return new Blob([bytes], { type: 'image/png' });
    } finally {
      host.remove();
    }
  }

  const api = { IMAGE_MAX, IMAGES_TOTAL, styleFor, planImages, build, formulaToPngBlob };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RichCopy = api;
})(this);
