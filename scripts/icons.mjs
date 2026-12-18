// 由 scripts/icon/*.svg 生成 src-tauri/icons 中 Windows 与 macOS 所需的图标：node scripts/icons.mjs
// macOS 只需 icon.icns（specs/015 T1516），取 tauri icon 默认输出中的该文件。
// 48px 及以上用完整版，16–32px 用简化版；icon.ico 内含 16、24、32、48、64、256 六个尺寸（PNG 编码）。
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'src-tauri', 'icons');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inkmark-icons-'));

function render(svg, sizes) {
  const dir = path.join(tmp, path.basename(svg, '.svg'));
  execSync(`npx tauri icon "${path.join(root, 'scripts', 'icon', svg)}" -o "${dir}" -p ${sizes.join(',')}`, { cwd: root, stdio: 'ignore' });
  return Object.fromEntries(
    sizes.map((s) => {
      const file = fs.readdirSync(dir).find((f) => f.startsWith(`${s}x${s}`) && f.endsWith('.png'));
      if (!file) throw new Error(`未生成 ${s}px：${svg}`);
      return [s, fs.readFileSync(path.join(dir, file))];
    }),
  );
}

/** ICO 文件：图标目录 + 各尺寸 PNG 数据 */
function ico(images) {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(([size, png], i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, at);
    head.writeUInt8(size >= 256 ? 0 : size, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(png.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map(([, png]) => png)]);
}

const full = render('inkmark.svg', [48, 64, 128, 256, 512]);
const small = render('inkmark-small.svg', [16, 24, 32]);
fs.writeFileSync(path.join(out, '32x32.png'), small[32]);
fs.writeFileSync(path.join(out, '128x128.png'), full[128]);
fs.writeFileSync(path.join(out, '128x128@2x.png'), full[256]);
fs.writeFileSync(path.join(out, 'icon.png'), full[512]);
fs.writeFileSync(
  path.join(out, 'icon.ico'),
  ico([
    [16, small[16]],
    [24, small[24]],
    [32, small[32]],
    [48, full[48]],
    [64, full[64]],
    [256, full[256]],
  ]),
);
// macOS App 图标按 Apple HIG 规范：1024x1024 画布内主体占 824x824（四周各留 100px 安全边距）并带柔和底部投影，
// 避免在 Dock / 启动台中比其他 macOS 应用大一圈；Windows 图标继续使用铺满画布的原版 inkmark.svg。
const mac = path.join(tmp, 'mac');
const macSvg = path.join(tmp, 'inkmark-macos.svg');
const rawSvg = fs.readFileSync(path.join(root, 'scripts', 'icon', 'inkmark.svg'), 'utf8');
const innerSvg = rawSvg.replace(/^[\s\S]*?<svg[^>]*>/i, '').replace(/<\/svg>\s*$/i, '');
fs.writeFileSync(
  macSvg,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <defs>
    <filter id="mac-sh" x="-15%" y="-12%" width="130%" height="130%">
      <feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000000" flood-opacity="0.22"/>
    </filter>
  </defs>
  <g transform="translate(100, 100) scale(0.8046875)" filter="url(#mac-sh)">
${innerSvg}
  </g>
</svg>`,
);
execSync(`npx tauri icon "${macSvg}" -o "${mac}"`, { cwd: root, stdio: 'ignore' });
fs.copyFileSync(path.join(mac, 'icon.icns'), path.join(out, 'icon.icns'));

// 专属 Markdown 文档关联图标（specs/019 FR-1905）：16–32px 用简化版，48–256px 用完整版
const docFull = render('doc-md.svg', [48, 64, 256]);
const docSmall = render('doc-md-small.svg', [16, 24, 32]);
fs.writeFileSync(
  path.join(out, 'doc-md.ico'),
  ico([
    [16, docSmall[16]],
    [24, docSmall[24]],
    [32, docSmall[32]],
    [48, docFull[48]],
    [64, docFull[64]],
    [256, docFull[256]],
  ]),
);
const docMac = path.join(tmp, 'doc-mac');
execSync(`npx tauri icon "${path.join(root, 'scripts', 'icon', 'doc-md.svg')}" -o "${docMac}"`, { cwd: root, stdio: 'ignore' });
fs.copyFileSync(path.join(docMac, 'icon.icns'), path.join(out, 'doc-md.icns'));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`icons → ${path.relative(root, out)}`);
