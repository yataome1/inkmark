// 写出命令与快捷键的前端快照 test/fixtures/command-snapshot.json（specs/027 NFR-2701）：node scripts/command-snapshot.mjs
// 固件在重构前生成；之后只在有意修改菜单命令或快捷键时重新生成，并在 PR 中说明差异。
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { snapshot } = createRequire(import.meta.url)('../test/helpers/command-snapshot.js');
const out = path.join(root, 'test', 'fixtures', 'command-snapshot.json');
fs.writeFileSync(out, `${JSON.stringify(snapshot(), null, 2)}\n`);
console.log(`→ ${path.relative(root, out)}`);
