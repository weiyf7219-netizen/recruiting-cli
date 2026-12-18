/**
 * 前程搜索包装：把官方 51job-cli 的搜索能力补上页码参数。
 *
 * 官方 51job-cli@0.1.2 的 search 没有 --page，默认只读首屏（约 30 张卡），
 * --all 会慢滚全量。这里复用官方 CLI 完成导航、13 维筛选和页面登录态，
 * 然后通过搜索页的 Vue 状态翻到指定页；如果页面结构变化无法翻页，
 * 才退回到官方 --all 再按 pageSize=50 切片（慢，但结果正确）。
 *
 * 官方 CLI 仍然是唯一浏览器/登录态提供者；本模块不自己起浏览器、不改官方包。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { connect, listTargets } from '../core/cdp.mjs';
import { resolvePort } from '../core/state.mjs';
import { fail, print } from '../cli/output.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULT_PAGE_SIZE = 50;
const OFFICIAL_BIN = process.env.JOB51_51JOB_BIN || '51job';

function shellOption() {
  return process.platform === 'win32';
}

function findJson(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  try { return JSON.parse(s); } catch {}
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(s.slice(start, end + 1)); } catch {}
  }
  return null;
}

export function extractPageArgs(rawArgs = []) {
  let page = 1;
  const args = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const a = rawArgs[i];
    if (a === '--page') {
      const v = rawArgs[i + 1];
      if (v === undefined || v.startsWith('--')) fail('--page 需要正整数', 2);
      page = Number(v);
      i += 1;
      continue;
    }
    if (a.startsWith('--page=')) {
      page = Number(a.slice('--page='.length));
      continue;
    }
    args.push(a);
  }
  if (!Number.isInteger(page) || page < 1) fail('--page 必须是正整数', 2);
  return { page, args };
}

function runOfficial(args, { inherit = false } = {}) {
  const opts = {
    shell: shellOption(),
    encoding: 'utf8',
    timeout: 600_000,
    maxBuffer: 40 * 1024 * 1024,
  };
  if (inherit) {
    return spawnSync(OFFICIAL_BIN, ['search', ...args], { ...opts, stdio: 'inherit' });
  }
  return spawnSync(OFFICIAL_BIN, ['search', ...args], opts);
}

function ensureOfficialOk(r) {
  if (r.error) fail(`调用官方 51job 失败：${r.error.message}`, 2);
  if (r.status !== 0) {
    const detail = (r.stderr || '').trim().split(/\r?\n/).slice(-6).join('\n');
    fail(`官方 51job search 失败（exit ${r.status ?? 'unknown'}）${detail ? '：\n' + detail : ''}`, r.status === 2 ? 2 : 1);
  }
}

async function findSearchTarget(port) {
  for (let i = 0; i < 25; i += 1) {
    const targets = await listTargets(port);
    const pages = targets.filter((t) => t.type === 'page');
    const target = pages.find((t) => (t.url || '').includes('/Revision/talent/search')
      && !(t.url || '').includes('search-recommend'));
    if (target) return target;
    await sleep(500);
  }
  return null;
}

/** 在页面内找到人才搜索页的 Vue 组件（带 itemsForShow / form / updateList）。 */
function jumpToPageInBrowser(pageNo) {
  const seen = new Set();
  const looks = (vm) => vm && typeof vm.updateList === 'function' && vm.form && Array.isArray(vm.itemsForShow);
  const find = (vm, depth) => {
    if (!vm || seen.has(vm) || depth > 30) return null;
    seen.add(vm);
    if (looks(vm)) return vm;
    const kids = vm.$children || [];
    for (const c of kids) {
      const hit = find(c, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  const roots = [];
  const seedEls = [
    document.querySelector('#app'),
    document.querySelector('.app_wrapper'),
    document.querySelector('.code_filter'),
    document.querySelector('.main_container'),
    ...Array.from(document.querySelectorAll('[class*="talent_search"], .code_filter, .main_container')),
  ].filter(Boolean);
  for (const el of seedEls) if (el.__vue__) roots.push(el.__vue__);
  if (!roots.length) {
    for (const el of Array.from(document.querySelectorAll('*'))) {
      if (el.__vue__) roots.push(el.__vue__);
      if (roots.length >= 30) break;
    }
  }
  let vm = null;
  for (const r of roots) {
    const root = r.$root || r;
    vm = find(root, 0);
    if (vm) break;
  }
  if (!vm) {
    for (const r of roots) {
      vm = find(r, 0);
      if (vm) break;
    }
  }
  if (!vm) return { ok: false, reason: 'VUE_SEARCH_STATE_NOT_FOUND' };

  const size = Number(vm.form.page_size) || 50;
  const total = Number(vm.total) || 0;
  const current = Number(vm.form.page_index) || 1;
  if (total && (pageNo - 1) * size >= total) {
    return { ok: true, page: pageNo, empty: true, total, pageSize: size, current };
  }
  if (pageNo === current && vm.itemsForShow.length > 0) {
    return { ok: true, page: pageNo, total, pageSize: size, current, pageItems: vm.itemsForShow.length };
  }
  if (pageNo < 1) return { ok: false, reason: 'INVALID_PAGE' };
  if (typeof vm.listToBottom !== 'function') return { ok: false, reason: 'LIST_TO_BOTTOM_UNAVAILABLE' };

  try { vm.itemsForShow.splice(0, vm.itemsForShow.length); } catch {}
  vm.form.page_index = pageNo - 1;
  const started = Date.now();
  const moved = vm.listToBottom();
  if (moved === false) {
    return { ok: false, reason: 'NO_MORE_PAGES', total, pageSize: size, current };
  }
  return new Promise((resolve) => {
    const timer = setInterval(() => {
      const cur = Number(vm.form.page_index) || 0;
      const loading = Boolean(vm.listLoading || vm.pageLoading);
      const count = Array.isArray(vm.itemsForShow) ? vm.itemsForShow.length : 0;
      if (cur === pageNo && !loading && count > 0) {
        clearInterval(timer);
        try {
          for (const el of Array.from(document.querySelectorAll('div,section'))) {
            if (el.scrollHeight > el.clientHeight + 50 && el.clientHeight > 200) el.scrollTop = 0;
          }
          window.scrollTo(0, 0);
        } catch {}
        setTimeout(() => resolve({ ok: true, page: pageNo, total: Number(vm.total) || total, pageSize: Number(vm.form.page_size) || size, current: cur, pageItems: count }), 800);
        return;
      }
      if (Date.now() - started > 25_000) {
        clearInterval(timer);
        resolve({ ok: false, reason: 'PAGE_LOAD_TIMEOUT', current: cur, total: Number(vm.total) || total, pageSize: size, count });
      }
    }, 400);
  });
}

function readSearchCardsInBrowser() {
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const txt = (el, sel) => clean(el.querySelector(sel)?.textContent);
  const items = Array.from(document.querySelectorAll('.list-box .resume-card'));
  const hits = [];
  for (let i = 0; i < items.length; i += 1) {
    const el = items[i];
    const name = txt(el, '.userinfo .name');
    if (!name) continue;
    let expectRaw = txt(el, '.expect').replace(/^求职意向[:：]?\s*/, '');
    const flag = txt(el, '.expect_gray');
    if (flag) expectRaw = expectRaw.replace(flag, '');
    expectRaw = expectRaw.replace(/（距离[^）]*）/g, '').replace(/(已转发|来源于推荐|推荐|已聊)$/g, '').trim();
    const salaryMatch = expectRaw.match(/(\d+(?:\.\d+)?(?:千|万)?-\d+(?:\.\d+)?(?:千|万)?\/月|面议)/);
    const salary = salaryMatch ? salaryMatch[1] : '';
    const jobPart = salary ? expectRaw.replace(salary, '').trim() : expectRaw.trim();
    const job = jobPart.replace(/^[\u4e00-\u9fa5·,，、\s]+/, '').trim() || jobPart.trim();
    const userinfo = txt(el, '.userinfo');
    const age = (userinfo.match(/(\d{1,2})岁/) || [])[1];
    const exp = (userinfo.match(/(\d{1,2})年/) || [])[1];
    const edu = (userinfo.match(/(博士|硕士|本科|大专|中专|高中|初中)/) || [])[1];
    const address = txt(el, '.address');
    const active = txt(el, '.active');
    const meta = [
      address || '',
      age ? `${age}岁` : '',
      exp ? `${exp}年` : '',
      edu || '',
      active || '',
      flag || '',
      salary || '',
    ].filter(Boolean).join(' | ');
    hits.push({
      index: i + 1,
      name,
      job: job || undefined,
      company: txt(el, '.company_name') || undefined,
      meta,
      salary: salary || undefined,
      city: address || undefined,
      active: active || undefined,
      flag: flag || undefined,
      age,
      exp,
      edu,
    });
  }
  return hits;
}

async function readPageViaVue(page, port) {
  const target = await findSearchTarget(port);
  if (!target) return { ok: false, reason: 'SEARCH_PAGE_NOT_FOUND' };
  const ctx = await connect(target);
  await ctx.send('Runtime.enable');
  try { await ctx.send('Page.bringToFront'); } catch {}
  try {
    const jumped = await ctx.ev(`(${jumpToPageInBrowser.toString()})(${page})`, 40_000);
    if (!jumped || !jumped.ok) return jumped || { ok: false, reason: 'PAGE_JUMP_FAILED' };
    if (jumped.empty) return { ok: true, hits: [], page, pageSize: jumped.pageSize || DEFAULT_PAGE_SIZE, total: jumped.total || 0 };
    const hits = await ctx.ev(`(${readSearchCardsInBrowser.toString()})()`, 30_000);
    return {
      ok: true,
      hits: Array.isArray(hits) ? hits : [],
      page,
      pageSize: jumped.pageSize || DEFAULT_PAGE_SIZE,
      total: jumped.total || 0,
    };
  } finally {
    try { ctx.ws.close(); } catch {}
  }
}

function runAllFallback(args, page, pageSize, keyword) {
  const official = runOfficial([...args, '--all', '--json']);
  ensureOfficialOk(official);
  const parsed = findJson(official.stdout);
  if (!parsed || !Array.isArray(parsed.hits)) fail('官方 51job --all 输出无法解析', 1);
  const start = (page - 1) * pageSize;
  const hits = parsed.hits.slice(start, start + pageSize);
  process.stderr.write('⚠ 页面翻页状态不可用，已回退官方 --all 后切片；本次会慢滚全量，请留意风控。\n');
  return { keyword: keyword || parsed.keyword || '', count: hits.length, hits, page, pageSize, total: parsed.hits.length, fallback: 'official-all-slice' };
}

export function humanSearch(data) {
  const lines = [`前程搜索「${data.keyword}」第 ${data.page || 1} 页：${data.count} 条`];
  for (const h of data.hits || []) {
    lines.push(`#${h.index} ${h.name} ${h.job || ''} ${h.company || ''} ${h.meta || ''}`.trim());
  }
  return lines;
}

export async function search(rawArgs, { json = false } = {}) {
  const { page, args } = extractPageArgs(rawArgs);
  const pageNo = page;
  if (!Number.isInteger(pageNo) || pageNo < 1) fail('--page 必须是正整数', 2);

  // 第 1 页保持官方输出原样（不改变既有 51job search 行为）。
  if (pageNo === 1) {
    const r = runOfficial(args, { inherit: true });
    if (r.error) fail(`调用官方 51job 失败：${r.error.message}`, 2);
    return r.status || 0;
  }

  const keyword = args.find((a) => !a.startsWith('--')) || '';
  const officialArgs = args.includes('--json') ? args : [...args, '--json'];
  const official = runOfficial(officialArgs);
  ensureOfficialOk(official);
  const parsed = findJson(official.stdout) || {};
  const port = resolvePort(null);
  const viaVue = await readPageViaVue(pageNo, port);
  let data;
  if (viaVue.ok) {
    data = {
      keyword: parsed.keyword || keyword,
      count: viaVue.hits.length,
      hits: viaVue.hits,
      page: pageNo,
      pageSize: viaVue.pageSize || DEFAULT_PAGE_SIZE,
      total: viaVue.total || null,
      hasMore: viaVue.total ? pageNo * (viaVue.pageSize || DEFAULT_PAGE_SIZE) < viaVue.total : viaVue.hits.length > 0,
    };
  } else if (viaVue.reason === 'NO_MORE_PAGES') {
    data = { keyword: parsed.keyword || keyword, count: 0, hits: [], page: pageNo, pageSize: DEFAULT_PAGE_SIZE, total: viaVue.total || null, hasMore: false };
  } else {
    process.stderr.write(`提示：前程页面翻页不可用（${viaVue.reason}），改用官方 --all 切片。\n`);
    data = runAllFallback(args, pageNo, DEFAULT_PAGE_SIZE, parsed.keyword || keyword);
  }
  print(data, { json }, humanSearch);
  return 0;
}
