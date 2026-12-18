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

export const JOB51_EDU_OPTIONS = ['不限', '大专及以上', '本科及以上', '硕士及以上', '博士'];
export const JOB51_EXP_OPTIONS = ['不限', '无经验', '1-3年', '3-5年', '5-10年', '10年及以上'];
export const JOB51_AGE_OPTIONS = ['不限', '22岁及以下', '22-25岁', '25-30岁', '30-35岁', '35-45岁', '45岁及以上'];
export const JOB51_ACTIVE_OPTIONS = ['1天内', '3天内', '1周内', '近1周', '近2周', '近1个月', '近2个月', '近6个月', '近1年', '1年及以上', '不限'];

const compactFilter = (v) => String(v ?? '').trim().replace(/\s+/g, '');
const dropResult = (warning) => ({ dropped: true, value: '', warning });

function normalizeJob51Edu(raw) {
  const compact = compactFilter(raw)
    .replace(/[（(].*?[）)]$/g, '')
    .replace(/^统招/, '')
    .replace(/^全日制/, '');
  if (!compact) throw new Error('51job --edu 不能为空');
  const alias = {
    '不限': '不限',
    '大专': '大专及以上', '大专以上': '大专及以上', '大专及以上': '大专及以上',
    '本科': '本科及以上', '本科以上': '本科及以上', '本科及以上': '本科及以上',
    '硕士': '硕士及以上', '硕士以上': '硕士及以上', '硕士及以上': '硕士及以上', '硕士研究生': '硕士及以上',
    '博士': '博士', '博士研究生': '博士',
  };
  if (alias[compact]) return alias[compact];
  throw new Error(`51job --edu 取值无效：“${raw}”。可选：${JOB51_EDU_OPTIONS.join('|')}（也接受 大专/本科/硕士）`);
}

function normalizeJob51Exp(raw) {
  const compact = compactFilter(raw).replace(/[～~]/g, '-');
  if (!compact) throw new Error('51job --exp 不能为空');
  if (compact === '不限') return { value: '不限' };
  const alias = {
    '无经验': '无经验', '应届': '无经验', '应届生': '无经验', '在校/应届': '无经验', '在校应届': '无经验',
    '1-3': '1-3年', '1-3年': '1-3年',
    '3-5': '3-5年', '3-5年': '3-5年',
    '5-10': '5-10年', '5-10年': '5-10年',
    '10年及以上': '10年及以上', '10年以上': '10年及以上', '10年或以上': '10年及以上', '10+': '10年及以上',
  };
  if (alias[compact]) return { value: alias[compact] };

  const atLeast = compact.match(/^(\d{1,2})年?(?:及以上|或以上|以上|\+)$/);
  if (atLeast) {
    const n = Number(atLeast[1]);
    if (n === 10) return { value: '10年及以上' };
    if (n >= 0 && n <= 60) {
      return dropResult(`工作经验「${raw}」无 51job 可精确表达档位（平台仅支持固定档），未传给平台，请用本地硬筛（可用：${JOB51_EXP_OPTIONS.join('|')}）`);
    }
  }
  const range = compact.match(/^(\d{1,2})年?[-至到](\d{1,2})年?$/);
  if (range) {
    const low = Number(range[1]);
    const high = Number(range[2]);
    const key = `${low}-${high}`;
    const preset = { '1-3': '1-3年', '3-5': '3-5年', '5-10': '5-10年' };
    if (preset[key]) return { value: preset[key] };
    if (Number.isInteger(low) && Number.isInteger(high) && low <= high) {
      return dropResult(`工作经验区间「${raw}」无 51job 精确档位，未传给平台，请用本地硬筛（可用：${JOB51_EXP_OPTIONS.join('|')}）`);
    }
  }
  const atMost = compact.match(/^(\d{1,2})年?(?:及以下|以下|以内)$/);
  if (atMost) {
    return dropResult(`工作经验「${raw}」无 51job 可精确表达档位，未传给平台，请用本地硬筛（可用：${JOB51_EXP_OPTIONS.join('|')}）`);
  }
  throw new Error(`51job --exp 取值无效：“${raw}”。可选：${JOB51_EXP_OPTIONS.join('|')}，或区间写法（如 3年及以上、3-8年；无精确档位时自动跳过并提示本地筛）`);
}

function normalizeJob51Age(raw) {
  const compact = compactFilter(raw).replace(/[～~]/g, '-').replace(/，/g, '-');
  if (!compact) throw new Error('51job --age 不能为空');
  if (compact === '不限') return { value: '不限' };
  const alias = {
    '22岁及以下': '22岁及以下', '22岁以下': '22岁及以下', '22及以下': '22岁及以下',
    '22-25': '22-25岁', '22-25岁': '22-25岁',
    '25-30': '25-30岁', '25-30岁': '25-30岁',
    '30-35': '30-35岁', '30-35岁': '30-35岁',
    '35-45': '35-45岁', '35-45岁': '35-45岁',
    '45岁及以上': '45岁及以上', '45岁以上': '45岁及以上', '45及以上': '45岁及以上',
  };
  if (alias[compact]) return { value: alias[compact] };

  const atMost = compact.match(/^(\d{1,2})岁?(?:及以下|以下|以内)$/);
  if (atMost) {
    if (Number(atMost[1]) === 22) return { value: '22岁及以下' };
    return dropResult(`年龄「${raw}」无 51job 精确档位，未传给平台，请用本地硬筛（可用：${JOB51_AGE_OPTIONS.join('|')}）`);
  }
  const atLeast = compact.match(/^(\d{1,2})岁?(?:及以上|或以上|以上|\+)$/);
  if (atLeast) {
    if (Number(atLeast[1]) === 45) return { value: '45岁及以上' };
    return dropResult(`年龄「${raw}」无 51job 精确档位，未传给平台，请用本地硬筛（可用：${JOB51_AGE_OPTIONS.join('|')}）`);
  }
  const range = compact.match(/^(\d{1,2})岁?[-至到](\d{1,2})岁?$/);
  if (range) {
    const key = `${Number(range[1])}-${Number(range[2])}`;
    const preset = { '22-25': '22-25岁', '25-30': '25-30岁', '30-35': '30-35岁', '35-45': '35-45岁' };
    if (preset[key]) return { value: preset[key] };
    return dropResult(`年龄「${raw}」无 51job 精确档位，未传给平台，请用本地硬筛（可用：${JOB51_AGE_OPTIONS.join('|')}）`);
  }
  throw new Error(`51job --age 取值无效：“${raw}”。可选：${JOB51_AGE_OPTIONS.join('|')}（如 25-30岁、45岁以上）`);
}

const JOB51_ACTIVE_ALIASES = {
  '不限': '不限',
  '1天内': '1天内', '1天内活跃': '1天内', '1天活跃': '1天内', '今日活跃': '1天内', '今天活跃': '1天内', '刚刚活跃': '1天内',
  '3天内': '3天内', '3天内活跃': '3天内', '3日内活跃': '3天内', '近3天活跃': '3天内', '近3日活跃': '3天内',
  '1周内': '1周内', '一周内活跃': '1周内', '7天内活跃': '1周内', '7日内活跃': '1周内',
  '近1周': '近1周', '近1周活跃': '近1周', '近一周活跃': '近1周', '近7天活跃': '近1周', '近7日活跃': '近1周', '本周活跃': '近1周',
  '近2周': '近2周', '近2周活跃': '近2周', '两周内活跃': '近2周', '14天内活跃': '近2周',
  '近1个月': '近1个月', '近1个月活跃': '近1个月', '近一个月活跃': '近1个月', '近30天活跃': '近1个月', '近30日活跃': '近1个月', '30天内活跃': '近1个月', '30日内活跃': '近1个月', '本月活跃': '近1个月', '1个月内活跃': '近1个月',
  '近2个月': '近2个月', '近2个月活跃': '近2个月', '两个月内活跃': '近2个月',
  '近6个月': '近6个月', '近6个月活跃': '近6个月', '半年内活跃': '近6个月',
  '近1年': '近1年', '近1年活跃': '近1年', '近一年活跃': '近1年', '一年内活跃': '近1年', '1年内活跃': '近1年',
  '1年及以上': '1年及以上', '1年以上': '1年及以上', '1年或以上': '1年及以上',
};

function normalizeJob51Active(raw) {
  const compact = compactFilter(raw);
  if (!compact) throw new Error('51job --active 不能为空');
  const mapped = JOB51_ACTIVE_ALIASES[compact];
  if (mapped) return mapped;
  throw new Error(`51job --active 取值无效：“${raw}”。可选：${JOB51_ACTIVE_OPTIONS.join('|')}（也接受 30天内活跃/今日活跃 等计划写法）`);
}

const JOB51_FILTER_NORMALIZERS = {
  edu: (raw) => ({ value: normalizeJob51Edu(raw) }),
  exp: normalizeJob51Exp,
  age: normalizeJob51Age,
  active: (raw) => ({ value: normalizeJob51Active(raw) }),
};

function readOptionValue(args, index, inline, flag) {
  if (inline !== undefined) {
    if (inline === '') throw new Error(`--${flag} 不能为空`);
    return { value: inline, nextIndex: index };
  }
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`--${flag} 缺少参数`);
  return { value, nextIndex: index + 1 };
}

/**
 * 把计划写法归一化为官方 51job search 可接受的参数；
 * 无法精确表达的经验/年龄区间会从参数中移除并在 warnings 中提示本地硬筛。
 */
export function normalizeJob51FilterArgs(rawArgs = []) {
  const out = [];
  const warnings = [];
  for (let i = 0; i < rawArgs.length; i += 1) {
    const a = rawArgs[i];
    if (typeof a !== 'string' || !a.startsWith('--')) { out.push(a); continue; }
    const eq = a.indexOf('=');
    const flag = eq >= 0 ? a.slice(2, eq) : a.slice(2);
    const normalizer = JOB51_FILTER_NORMALIZERS[flag];
    if (!normalizer) { out.push(a); continue; }
    const { value, nextIndex } = readOptionValue(rawArgs, i, eq >= 0 ? a.slice(eq + 1) : undefined, flag);
    i = nextIndex;
    const normalized = normalizer(value);
    if (normalized.dropped) {
      if (normalized.warning) warnings.push(normalized.warning);
      continue;
    }
    out.push(`--${flag}`, normalized.value);
  }
  return { args: out, warnings };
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
  const { page, args: pageArgs } = extractPageArgs(rawArgs);
  const pageNo = page;
  let args = pageArgs;
  try {
    const normalized = normalizeJob51FilterArgs(pageArgs);
    args = normalized.args;
    for (const warning of normalized.warnings) process.stderr.write(`提示：${warning}\n`);
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e), 2);
  }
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
