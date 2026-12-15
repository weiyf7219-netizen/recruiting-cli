#!/usr/bin/env node
/**
 * 零浏览器 smoke：只验证入口、版本、help 和静态 capabilities。
 * 不登录、不启动 Chrome、不访问平台。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failed = 0;

function run(label, script, args, check) {
  const r = spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
  });
  if (r.status !== 0) {
    failed++;
    console.error(`✖ ${label}: exit ${r.status}\n${r.stderr || ''}`);
    return;
  }
  try {
    check(r.stdout);
    console.log(`✓ ${label}`);
  } catch (e) {
    failed++;
    console.error(`✖ ${label}: ${e.message}\n${r.stdout}`);
  }
}

function has(text, needle) {
  if (!text.includes(needle)) throw new Error(`输出缺少 ${JSON.stringify(needle)}`);
}

function capabilities(text, name) {
  const data = JSON.parse(text);
  if (data.schemaVersion !== 1) throw new Error(`schemaVersion=${data.schemaVersion}`);
  if (data.name !== name) throw new Error(`name=${data.name}`);
  if (!data.commands || !data.exitCodes || !data.browser) throw new Error('缺少 commands/exitCodes/browser');
}

run('job51 --help', 'job51/bin/job51.mjs', ['--help'], (out) => {
  has(out, 'inbox list');
  has(out, 'inbox next');
  has(out, 'capabilities');
});
run('job51 version', 'job51/bin/job51.mjs', ['version'], (out) => has(out, 'job51 0.1.0'));
run('job51 capabilities', 'job51/bin/job51.mjs', ['capabilities'], (out) => capabilities(out, 'job51'));

run('zhaopin --help', 'zhaopin/bin/zhaopin.mjs', ['--help'], (out) => {
  has(out, 'im next');
  has(out, '--envelope');
  has(out, 'capabilities');
});
run('zhaopin version', 'zhaopin/bin/zhaopin.mjs', ['version'], (out) => has(out, '0.1.0'));
run('zhaopin capabilities', 'zhaopin/bin/zhaopin.mjs', ['capabilities'], (out) => capabilities(out, 'zhaopin'));

run('beisen --help', 'beisen/bin/beisen.mjs', ['--help'], (out) => {
  has(out, '--confirm');
  has(out, 'capabilities');
});
run('beisen version', 'beisen/bin/beisen.mjs', ['version'], (out) => has(out, 'beisen 0.1.0'));
run('beisen capabilities', 'beisen/bin/beisen.mjs', ['capabilities'], (out) => capabilities(out, 'beisen'));

run('channel --help', 'channel/bin/channel.mjs', ['--help'], (out) => {
  has(out, '51job inbox');
  has(out, 'zhaopin inbox');
});
run('channel capabilities', 'channel/bin/channel.mjs', ['capabilities'], (out) => {
  const data = JSON.parse(out);
  if (data.schemaVersion !== 1) throw new Error(`schemaVersion=${data.schemaVersion}`);
  if (data.name !== 'channel') throw new Error(`name=${data.name}`);
  if (!data.actions?.['51job']?.inbox) throw new Error('缺少 51job inbox');
  if (!data.actions?.zhaopin?.inbox) throw new Error('缺少 zhaopin inbox');
  if (!data.exitCodes) throw new Error('缺少 exitCodes');
});

if (failed) {
  console.error(`\n${failed} 项 smoke 失败`);
  process.exit(1);
}
console.log('\nsmoke 全过');
