#!/usr/bin/env node
/**
 * lint:policy —— 保证 beisen CLI 不包含工作区内容/业务名单/凭据/内部 IP。
 * 扫描 bin/ 与 src/：命中即 exit 1。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['bin', 'src'];

const RULES = [
  { re: /S\d{1,2}[①②③]/, name: '历史决策编号' },
  { re: /台账|ledger/i, name: '工作区台账概念' },
  { re: /ROLE_MAP|NOT_ON_PLATFORM|OUT_OF_SCOPE|MANUAL_HANDOFF|S16_CUTOFF/, name: '岗位硬编码' },
  { re: /配额|坑位/, name: '内部业务概念' },
  { re: /CONTEXT\.md|01-jd|_internal/, name: '工作区路径/文件' },
  { re: /219\.133\.80\.90|113\.98\.57\.3/, name: '内部出口 IP' },
  { re: /sk-[A-Za-z0-9]{10,}/, name: '疑似凭据' },
];

function walk(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (e.isFile() && /\.(mjs|js)$/.test(e.name)) acc.push(p);
  }
  return acc;
}

const files = SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d)));
const hits = [];

for (const file of files) {
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const r of RULES) {
      if (r.re.test(line)) {
        hits.push({ file: path.relative(ROOT, file), line: i + 1, rule: r.name, text: line.trim().slice(0, 100) });
      }
    }
  });
}

if (!hits.length) {
  console.log(`lint:policy OK — ${files.length} 个文件，0 命中`);
  process.exit(0);
}

console.error(`lint:policy FAIL — ${hits.length} 处工作区/业务内容渗入：\n`);
for (const h of hits) console.error(`  ${h.file}:${h.line}  [${h.rule}]\n    ${h.text}`);
process.exit(1);
