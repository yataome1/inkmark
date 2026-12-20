// 生成长文档性能基准文档（specs/025 NFR-2502）：固定随机种子，每次生成的内容完全相同。
// 用法：node scripts/bench-docs.mjs [--out <目录>]，默认输出到 <系统临时目录>/inkmark-bench/
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const outArg = process.argv.indexOf('--out');
const outDir = outArg > 0 ? process.argv[outArg + 1] : join(tmpdir(), 'inkmark-bench');

// mulberry32：小而确定的伪随机数
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EN = 'the quick brown fox jumps over lazy dog editor markdown render table formula chart outline search replace token'.split(' ');
const ZH = '即时渲染 长文档 性能 表格 公式 图表 大纲 查找 替换 编辑器 光标 输入 段落 列表 代码 标题 字数 文件 保存 离线'.split(' ');
const LANGS = ['js', 'python', 'rust', 'go', 'bash', 'json'];

function make(random) {
  const pick = (arr) => arr[Math.floor(random() * arr.length)];
  const int = (lo, hi) => lo + Math.floor(random() * (hi - lo + 1));

  function sentence() {
    const words = [];
    for (let i = int(6, 14); i > 0; i--) words.push(random() < 0.5 ? pick(EN) : pick(ZH));
    let s = words.join(' ');
    const r = random();
    if (r < 0.15) s = s.replace(/^(\S+ \S+)/, '**$1**');
    else if (r < 0.25) s = s.replace(/(\S+)$/, '`$1`');
    else if (r < 0.32) s = s.replace(/^(\S+)/, '[$1](https://example.com/$1)');
    return `${s}。`;
  }
  const paragraph = () => Array.from({ length: int(1, 3) }, sentence).join(' ');

  function table(n) {
    const rows = [`| 列 A${n} | 列 B | 列 C | 列 D | 列 E |`, '| --- | :---: | ---: | --- | --- |'];
    for (let r = 0; r < 5; r++)
      rows.push(`| ${pick(ZH)} ${r} | ${pick(EN)} | ${int(1, 9999)} | **${pick(EN)}** | ${pick(ZH)}${pick(EN)} |`);
    return rows.join('\n');
  }
  function code(n) {
    const lang = LANGS[n % LANGS.length];
    const lines = [];
    for (let i = int(5, 15); i > 0; i--)
      lines.push(`${'  '.repeat(int(0, 2))}let v${i} = compute("${pick(EN)}", ${int(1, 99)}); // ${pick(EN)}`);
    return `\`\`\`${lang}\n${lines.join('\n')}\n\`\`\``;
  }
  const mathBlock = (n) => `$$\n\\sum_{i=1}^{${n + 2}} x_i^2 = \\frac{a_${n}}{b}\n$$`;
  const inlineMath = (n) => `由 $E_${n} = mc^2$ 可知 ${pick(ZH)}。`;
  function mermaid(n) {
    if (n % 2) return `\`\`\`mermaid\nsequenceDiagram\n  A->>B: 请求 ${n}\n  B-->>A: 响应 ${n}\n\`\`\``;
    return `\`\`\`mermaid\nflowchart LR\n  A${n}[开始] --> B${n}{判断}\n  B${n} -->|是| C${n}[结束]\n  B${n} -->|否| A${n}\n\`\`\``;
  }
  const list = () => Array.from({ length: int(2, 5) }, () => `- ${sentence()}`).join('\n');
  return { paragraph, table, code, mathBlock, inlineMath, mermaid, list, int };
}

/** 1MB / 约 2 万行：600 节，每节一个标题；块按固定间隔分布 */
function bench1mb() {
  const g = make(rng(2501));
  const out = [];
  let tables = 0;
  let codes = 0;
  let maths = 0;
  let inline = 0;
  let mermaids = 0;
  for (let s = 0; s < 600; s++) {
    out.push(`${'#'.repeat(1 + (s % 3))} 第 ${s + 1} 节 ${s % 2 ? 'Section' : '章节'}`);
    for (let p = 0; p < 4; p++) out.push(g.paragraph());
    out.push(g.list());
    if (s % 3 === 0 && tables < 200) out.push(g.table(tables++));
    if (s % 2 === 0 && codes < 300) out.push(g.code(codes++));
    if (s % 2 === 1 && codes < 300) out.push(g.code(codes++));
    if (s % 4 === 0 && maths < 150) out.push(g.mathBlock(maths++));
    if (s % 4 === 2 && inline < 150) out.push(g.inlineMath(inline++));
    if (s % 4 === 1 && maths < 150) out.push(g.mathBlock(maths++));
    if (s % 4 === 3 && inline < 150) out.push(g.inlineMath(inline++));
    if (s % 30 === 15 && mermaids < 20) out.push(g.mermaid(mermaids++));
    for (let p = 0; p < 4; p++) out.push(g.paragraph());
  }
  return { text: `${out.join('\n\n')}\n`, counts: { tables, codes, maths, inline, mermaids, headings: 600 } };
}

/** 20MB：段落与代码块为主 */
function bench20mb() {
  const g = make(rng(2502));
  const out = [];
  let size = 0;
  for (let s = 0; size < 20 * 1024 * 1024; s++) {
    const part = [`## 第 ${s + 1} 节`, g.paragraph(), g.paragraph(), g.code(s), g.list(), g.paragraph()].join('\n\n');
    out.push(part);
    size += Buffer.byteLength(part) + 2;
  }
  return { text: `${out.join('\n\n')}\n` };
}

mkdirSync(outDir, { recursive: true });
for (const [name, { text, counts }] of [
  ['bench-1mb.md', bench1mb()],
  ['bench-20mb.md', bench20mb()],
]) {
  const file = join(outDir, name);
  writeFileSync(file, text);
  const lines = text.split('\n').length;
  console.log(
    `${file}  ${(Buffer.byteLength(text) / 1024 / 1024).toFixed(2)} MB  ${lines} 行${counts ? `  ${JSON.stringify(counts)}` : ''}`,
  );
}
