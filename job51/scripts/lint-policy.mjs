#!/usr/bin/env node
/**
 * lint-policy —— 禁止业务政策渗进 CLI
 *
 * 规则：CLI 只做动作。岗位名单、台账、历史决策编号、配额概念、工作区路径，
 * 一律留在 skills/ 或工作区配置，不得出现在 bin/ 与 src/。
 *
 * 用法：npm run lint:policy      命中即 exit 1
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCAN_DIRS = ['bin', 'src'];

const RULES = [
  { re: /S\d{1,2}[①②③]/, name: '历史决策编号（已废止）' },
  { re: /台账|ledger/i, name: '台账耦合' },
  { re: /ROLE_MAP|NOT_ON_PLATFORM|OUT_OF_SCOPE|MANUAL_HANDOFF|S16_CUTOFF/, name: '岗位硬编码' },
  { re: /配额|坑位/, name: '废弃概念（配额/坑位）' },
  { re: /电装|微组装|调测|NPI射频|SMT外协|FPGA|硬件开发|硬件测试|QC质检/, name: '具体岗位名' },
  { re: /CONTEXT\.md|01-jd|_internal/, name: '工作区路径' },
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
      if (r.re.test(line)) hits.push({ file: path.relative(ROOT, file), line: i + 1, rule: r.name, text: line.trim().slice(0, 100) });
    }
  });
}

if (!hits.length) {
  console.log(`lint:policy OK — ${files.length} 个文件，0 命中`);
  process.exit(0);
}

console.error(`lint:policy FAIL — ${hits.length} 处业务政策渗入：\n`);
for (const h of hits) console.error(`  ${h.file}:${h.line}  [${h.rule}]\n    ${h.text}`);
console.error('\n修法：业务留在 skills/ 或参数传入，CLI 里不写岗位名、台账、决策编号。');
process.exit(1);
