/**
 * 51job 人才搜索页适配层（CDP）。
 *
 * 不自己启动浏览器：连接官方 51job-cli 已打开的 Chrome（共享登录态）。
 * 直接操作搜索页 Vue 组件状态，不依赖页面文案/弹层点击顺序：
 *   1) 重置 formData 全部筛选 + clearSelectJob() 切回不限职位
 *   2) 写入本次筛选（城市/行业/职能按页面字典解析）
 *   3) 调用搜索组件自身 searchClick() 触发搜索
 *   4) 等待请求完成（requestTime/requestId 变化 + loading 结束）
 *   5) 从 Vue itemsForShow 读取完整一页（50 条），page>1 用页面自身的 listToBottom 翻页
 *
 * 页面改版时只改这个文件。
 */
import { listTargets, connect, browserSend } from '../core/cdp.mjs';

export const SEARCH_URL = 'https://ehire.51job.com/Revision/talent/search';

// 每次搜索前必须清空的筛选标量字段；新增筛选字段时同步补这里，避免跨次搜索残留。
export const SEARCH_FORM_SCALAR_DEFAULTS = Object.freeze({
  keyword: '', checkSearch: '', jobId: '', jobName: '', lastSearchJobid: '', lastSearchJobName: '',
  lastSearchFuntypeKeyword: '', companyName: '', graduateSchool: '', degreeFrom: '', degreeTo: '',
  workYearFrom: '', workYearTo: '',
  isLastCompany: false, isOverseasWork: false, onlyCurJobName: false, onlyCurWorkFunc: false,
  onlyCurIndustry: false, englishLevel: '', jpLevel: '', forLang: '', forLangAbility: '', coType: '',
  jobStatus: '', jobSeekingStatus: '', sex: '', jobTerm: '', chkLessJobHopping: '', chkUpgrading: '',
  chkUnreadResume: '', chkHiChat: '', chkCtmidHiDeliver: '', chkSelectDssm: '0', chkSelectOpen: '',
  chkHasPic: '', selectedTalentNew: '', resumeActiveDate: '',
});

export const SEARCH_FORM_ARRAY_DEFAULTS = Object.freeze({
  expectJobArea: [], area: [], age: ['', ''], graduateType: [], expectSalary: ['', ''],
  graduate: ['', ''], recentWorkTime: ['', ''], changeWorkCount: ['', ''], avgWorkTime: ['', ''],
  expectFunc: [], expectIndustry: [], workFunc: [], industry: [], major: [],
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isSearchUrl(url) {
  return (url || '').includes('/Revision/talent/search') && !(url || '').includes('search-recommend');
}

async function ensureSearchTarget(port) {
  let pages = (await listTargets(port)).filter((t) => t.type === 'page');
  let target = pages.find((t) => isSearchUrl(t.url));
  if (target) return target;

  const candidate = pages.find((t) => (t.url || '').includes('ehire.51job.com') && !(t.url || '').includes('/Revision/chat'));
  if (candidate) {
    try {
      const ctx = await connect(candidate);
      await ctx.send('Page.navigate', { url: SEARCH_URL }, 20000);
      try { ctx.ws.close(); } catch {}
    } catch {}
  } else {
    try { await browserSend(port, 'Target.createTarget', { url: SEARCH_URL, background: true }); } catch {}
  }
  await sleep(1500);
  for (let i = 0; i < 40; i += 1) {
    pages = (await listTargets(port)).filter((t) => t.type === 'page');
    target = pages.find((t) => isSearchUrl(t.url));
    if (target) return target;
    await sleep(500);
  }
  return null;
}

function hasSearchVm() {
  const seen = new Set();
  const looks = (vm) => vm && typeof vm.updateList === 'function' && vm.form && Array.isArray(vm.itemsForShow);
  const find = (vm, d) => {
    if (!vm || seen.has(vm) || d > 30) return null;
    seen.add(vm);
    if (looks(vm)) return vm;
    for (const c of (vm.$children || [])) { const h = find(c, d + 1); if (h) return h; }
    return null;
  };
  const seeds = [
    document.querySelector('#app'),
    document.querySelector('.app_wrapper'),
    document.querySelector('.code_filter'),
    document.querySelector('.main_container'),
  ].filter(Boolean);
  for (const el of seeds) if (el.__vue__) { if (find(el.__vue__.$root || el.__vue__, 0)) return true; }
  for (const el of Array.from(document.querySelectorAll('*'))) {
    if (el.__vue__ && find(el.__vue__.$root || el.__vue__, 0)) return true;
  }
  return false;
}

async function runInPage(spec) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const seen = new Set();
  const looks = (vm) => vm && typeof vm.updateList === 'function' && vm.form && Array.isArray(vm.itemsForShow);
  const find = (vm, d) => {
    if (!vm || seen.has(vm) || d > 30) return null;
    seen.add(vm);
    if (looks(vm)) return vm;
    for (const c of (vm.$children || [])) { const h = find(c, d + 1); if (h) return h; }
    return null;
  };
  const seeds = [
    document.querySelector('#app'),
    document.querySelector('.app_wrapper'),
    document.querySelector('.code_filter'),
    document.querySelector('.main_container'),
    ...Array.from(document.querySelectorAll('[class*="talent_search"], .code_filter, .main_container')),
  ].filter(Boolean);
  let vm = null;
  for (const el of seeds) if (el.__vue__) { vm = find(el.__vue__.$root || el.__vue__, 0); if (vm) break; }
  if (!vm) {
    for (const el of Array.from(document.querySelectorAll('*'))) {
      if (el.__vue__) { vm = find(el.__vue__.$root || el.__vue__, 0); if (vm) break; }
    }
  }
  if (!vm) return JSON.stringify({ ok: false, code: 'SEARCH_VM_NOT_FOUND', message: '未找到搜索页 Vue 状态' });

  const jcf = vm.$refs && vm.$refs.EhJobCodeFilter;
  if (!jcf || !jcf.formData) return JSON.stringify({ ok: false, code: 'SEARCH_VM_NOT_FOUND', message: '未找到搜索筛选组件' });
  const fd = jcf.formData;

  let row = null;
  const findRow = (c, d) => {
    if (!c || d > 12 || row) return;
    if (c.$options && c.$options.name === 'EhOthersSearchRow') { row = c; return; }
    for (const ch of (c.$children || [])) findRow(ch, d + 1);
  };
  findRow(vm, 0);
  const dict = (row && row.$props && row.$props.dict) || {};

  const splitTokens = (raw) => String(raw == null ? '' : raw).split(/[,，、;；]/).map((s) => s.trim()).filter(Boolean);
  const flatten = (nodes, out = []) => {
    for (const n of (nodes || [])) {
      if (n && n.id != null && n.id !== '') out.push(n);
      if (n && n.sub) flatten(n.sub, out);
    }
    return out;
  };
  const dedupePrefAll = (arr) => {
    const map = new Map();
    for (const x of arr) {
      const key = String(x.id);
      const prev = map.get(key);
      const curAll = String(x.label || '').startsWith('全部 ');
      const prevAll = prev && String(prev.label || '').startsWith('全部 ');
      if (!prev || (!prevAll && curAll)) map.set(key, x);
    }
    return Array.from(map.values());
  };

  const resolveAreas = (tokens, flag) => {
    const flat = flatten(dict.jobarea || [], []);
    const out = [];
    for (const tok of tokens) {
      const hit = flat.find((x) => String(x.id) === tok || x.c === tok || x.l === tok)
        || flat.find((x) => String(x.l || '').startsWith(tok + '-'))
        || flat.find((x) => String(x.c || '').includes(tok));
      if (!hit) return { error: `51job --${flag} 未找到地区「${tok}」` };
      out.push({ id: String(hit.id), label: String(hit.l || hit.c || tok) });
    }
    return { picks: dedupePrefAll(out) };
  };

  const resolveIndustries = (tokens, flag) => {
    const flat = flatten(dict.indtype || [], []);
    const out = [];
    for (const tok of tokens) {
      const hit = flat.find((x) => String(x.id) === tok || x.c === tok || x.l === tok)
        || flat.find((x) => String(x.c || '').includes(tok) || String(x.l || '').includes(tok));
      if (!hit) return { error: `51job --${flag} 未找到行业「${tok}」` };
      out.push({ id: String(hit.id), label: String(hit.c || hit.l || tok) });
    }
    return { picks: dedupePrefAll(out) };
  };

  const resolveFuncs = (tokens, flag) => {
    const tops = Array.isArray(dict.funtype) ? dict.funtype : [];
    const flat = [];
    const walk = (nodes) => {
      for (const n of (nodes || [])) {
        if (n && n.id != null && n.id !== '') flat.push(n);
        if (n && n.sub) walk(n.sub);
      }
    };
    walk(tops);
    const out = [];
    for (const tok of tokens) {
      let hits = flat.filter((x) => String(x.id) === tok || x.l === tok || x.c === tok);
      if (!hits.length) hits = flat.filter((x) => String(x.l || '') === tok);
      if (hits.length) {
        for (const h of hits) out.push({ id: String(h.id), label: String(h.c || h.l || tok) });
        continue;
      }
      const top = tops.find((x) => x.c === tok);
      if (top && Array.isArray(top.sub) && top.sub.length) {
        for (const s of top.sub) {
          if (s.id != null && s.id !== '') out.push({ id: String(s.id), label: '全部 ' + String(s.c || s.l || '') });
        }
        continue;
      }
      return { error: `51job --${flag} 未找到职能「${tok}」` };
    }
    return { picks: dedupePrefAll(out) };
  };

  // 1) 重置筛选与职位范围
  if (typeof jcf.clearSelectJob === 'function') jcf.clearSelectJob();
  try { if ('searchInputTagData' in jcf) jcf.searchInputTagData = { type: '', content: '' }; } catch {}
  const scalarDefaults = spec.formDefaults || {};
  const arrayDefaults = spec.formArrayDefaults || {};
  for (const k of Object.keys(scalarDefaults)) fd[k] = scalarDefaults[k];
  for (const k of Object.keys(arrayDefaults)) fd[k] = arrayDefaults[k];
  fd.degreeCheck = {};

  // 1.5) 职位范围（--position <岗位名 | jobId>）
  // 页面自身的选择动作是 jcf.jobDrawerChange(job, {shouldSearch:false})：写 selectJob + formData.lastSearchJobid/Name；
  // 传 shouldSearch:false 避免与下面统一触发的 searchClick 重复。
  if (spec.position) {
    const want = String(spec.position).trim();
    let jobs = (jcf.topJobList || []).slice();
    if (typeof jcf.openSelectJobDropdown !== 'undefined') {
      try {
        jcf.openSelectJobDropdown = true;
        await sleep(600);
        let dd = null;
        const walkDd = (c) => {
          if (!c || dd) return;
          if (c.$options && c.$options.name === 'EhFilterSelectJobDropdown') { dd = c; return; }
          for (const ch of (c.$children || [])) walkDd(ch);
        };
        walkDd(vm);
        if (dd && dd.$data) {
          for (const k of ['matchJobList', 'myJobList', 'companyJobList']) {
            if (Array.isArray(dd.$data[k])) jobs.push(...dd.$data[k]);
          }
        }
        jcf.openSelectJobDropdown = false;
      } catch { try { jcf.openSelectJobDropdown = false; } catch {} }
    }
    const seenJ = new Set();
    const all = jobs.filter((j) => {
      const id = String((j && j.jobid) || '');
      if (!id || seenJ.has(id)) return false;
      seenJ.add(id);
      return true;
    });
    const hit = all.find((j) => String(j.jobid) === want)
      || all.find((j) => String(j.jobname || '') === want)
      || all.find((j) => String(j.jobname || '').includes(want));
    if (!hit) {
      return JSON.stringify({
        ok: false,
        code: 'POSITION_NOT_FOUND',
        message: `未找到职位范围「${want}」；可选：${all.map((j) => `${j.jobname}(${j.jobid})`).join('、')}`,
      });
    }
    if (typeof jcf.jobDrawerChange !== 'function') {
      return JSON.stringify({ ok: false, code: 'SEARCH_VM_NOT_FOUND', message: '搜索页缺少 jobDrawerChange，无法设置职位范围' });
    }
    jcf.jobDrawerChange({ ...hit }, { shouldSearch: false });
  }

  // 2) 写入本次筛选
  const f = spec.filters || {};
  fd.keyword = spec.keyword || '';
  if (f.edu) { fd.degreeFrom = f.edu.degreeFrom || ''; fd.degreeTo = f.edu.degreeTo || ''; }
  if (f.exp) { fd.workYearFrom = f.exp.workYearFrom || ''; fd.workYearTo = f.exp.workYearTo || ''; }
  if (f.age) { fd.age = [f.age.ageFrom || '', f.age.ageTo || '']; }
  if (f.active) { fd.resumeActiveDate = String(f.active); }
  if (Array.isArray(f.school) && f.school.length) fd.graduateType = f.school.map((x) => String(x));
  if (f.gender !== undefined) fd.sex = String(f.gender);
  if (f.status !== undefined) fd.jobSeekingStatus = String(f.status);

  if (Array.isArray(f.city) && f.city.length) {
    const r = resolveAreas(f.city, 'city');
    if (r.error) return JSON.stringify({ ok: false, code: 'FILTER_VALUE_INVALID', message: r.error });
    fd.expectJobArea = r.picks;
  }
  if (Array.isArray(f.residence) && f.residence.length) {
    const r = resolveAreas(f.residence, 'residence');
    if (r.error) return JSON.stringify({ ok: false, code: 'FILTER_VALUE_INVALID', message: r.error });
    fd.area = r.picks;
  }
  if (Array.isArray(f.industry) && f.industry.length) {
    const r = resolveIndustries(f.industry, 'industry');
    if (r.error) return JSON.stringify({ ok: false, code: 'FILTER_VALUE_INVALID', message: r.error });
    fd.expectIndustry = r.picks;
  }
  if (Array.isArray(f.workIndustry) && f.workIndustry.length) {
    const r = resolveIndustries(f.workIndustry, 'work-industry');
    if (r.error) return JSON.stringify({ ok: false, code: 'FILTER_VALUE_INVALID', message: r.error });
    fd.industry = r.picks;
  }
  if (Array.isArray(f.func) && f.func.length) {
    const r = resolveFuncs(f.func, 'func');
    if (r.error) return JSON.stringify({ ok: false, code: 'FILTER_VALUE_INVALID', message: r.error });
    fd.expectFunc = r.picks;
  }
  if (Array.isArray(f.workFunc) && f.workFunc.length) {
    const r = resolveFuncs(f.workFunc, 'work-func');
    if (r.error) return JSON.stringify({ ok: false, code: 'FILTER_VALUE_INVALID', message: r.error });
    fd.workFunc = r.picks;
  }

  // 3) 触发搜索（走页面自身的搜索点击逻辑）
  const beforeRequestTime = vm.requestTime;
  const beforeRequestId = vm.requestId;
  const beforeFormRequestId = vm.form && vm.form.requestId;
  try {
    jcf.searchClick({});
  } catch (e) {
    return JSON.stringify({ ok: false, code: 'SEARCH_CLICK_ERROR', message: String((e && e.message) || e) });
  }

  // 4) 等待本次搜索真正完成
  const started = Date.now();
  let done = false;
  while (Date.now() - started < 35000) {
    await sleep(250);
    const loading = Boolean(vm.firstLoading || vm.listLoading || vm.pageLoading || vm.fullLoading);
    const formRid = vm.form && vm.form.requestId;
    const fresh = vm.requestTime !== beforeRequestTime
      || (vm.requestId && vm.requestId !== beforeRequestId)
      || (formRid && formRid !== beforeFormRequestId);
    if (fresh && !loading) { done = true; break; }
  }
  if (!done) return JSON.stringify({ ok: false, code: 'SEARCH_TIMEOUT', message: '搜索请求超时或页面未刷新' });
  await sleep(150);

  // 5) 翻到目标页
  const pageNo = Number(spec.page) > 0 ? Number(spec.page) : 1;
  const pageSize = Number(vm.form && vm.form.page_size) || 50;
  const total = Number(vm.total) || 0;
  if (pageNo > 1) {
    if (total && (pageNo - 1) * pageSize >= total) {
      return JSON.stringify({ ok: true, empty: true, items: [], total, pageSize, page: pageNo });
    }
    try { vm.itemsForShow.splice(0, vm.itemsForShow.length); } catch {}
    vm.form.page_index = pageNo - 1;
    let moved;
    try { moved = vm.listToBottom(); } catch (e) {
      return JSON.stringify({ ok: false, code: 'PAGE_ERROR', message: String((e && e.message) || e) });
    }
    const pStart = Date.now();
    let pageDone = false;
    while (Date.now() - pStart < 35000) {
      await sleep(250);
      const cur = Number(vm.form.page_index) || 0;
      const loading = Boolean(vm.firstLoading || vm.listLoading || vm.pageLoading || vm.fullLoading);
      const count = Array.isArray(vm.itemsForShow) ? vm.itemsForShow.length : 0;
      if (cur === pageNo && !loading && count > 0) { pageDone = true; break; }
      if (moved === false && !loading && count === 0) break;
    }
    if (!pageDone) {
      return JSON.stringify({ ok: false, code: 'PAGE_LOAD_TIMEOUT', message: `第 ${pageNo} 页未在限定时间内加载完成`, page: pageNo, total: Number(vm.total) || 0 });
    }
  }

  const items = (Array.isArray(vm.itemsForShow) ? vm.itemsForShow : []).map((it) => ({
    userid: it && it.userid != null ? String(it.userid) : '',
    active_type: (it && it.active_type) || '',
    mark_has_transmit: (it && it.mark_has_transmit) || '',
    from_dssm: (it && it.from_dssm) || '',
    resumeSlicing: (it && it.resumeSlicing) || '',
    base_info: (it && it.base_info) || {},
    job_intention: (it && it.job_intention) || {},
    work_list: (it && it.work_list) || [],
    education_list: (it && it.education_list) || [],
    label_list: (it && it.label_list) || [],
  }));

  return JSON.stringify({
    ok: true,
    items,
    total: Number(vm.total) || total,
    pageSize: Number(vm.form && vm.form.page_size) || pageSize,
    page: pageNo,
    jobId: (jcf.selectJob && jcf.selectJob.jobid) || '',
    jobName: (jcf.selectJob && jcf.selectJob.jobname) || '',
  });
}

export async function runSearchPage(port, spec) {
  const target = await ensureSearchTarget(port);
  if (!target) return { ok: false, code: 'SEARCH_PAGE_NOT_FOUND', message: '未找到/打不开 51job 人才搜索页；先跑 51job login' };
  const ctx = await connect(target);
  await ctx.send('Runtime.enable');
  try {
    let ready = false;
    for (let i = 0; i < 60; i += 1) {
      try {
        const ok = await ctx.ev(`(${hasSearchVm.toString()})()`, 15000);
        if (ok) { ready = true; break; }
      } catch {}
      await sleep(500);
    }
    if (!ready) {
      return { ok: false, code: 'SEARCH_VM_NOT_FOUND', message: '51job 人才搜索页未就绪（可能登录态失效或页面改版）；先跑 51job login' };
    }
    const pageSpec = { ...spec, formDefaults: SEARCH_FORM_SCALAR_DEFAULTS, formArrayDefaults: SEARCH_FORM_ARRAY_DEFAULTS };
    const raw = await ctx.ev(`(${runInPage.toString()})(${JSON.stringify(pageSpec)})`, 100000);
    if (typeof raw === 'string') {
      try { return JSON.parse(raw); } catch { return { ok: false, code: 'SEARCH_ERROR', message: '页面返回无法解析' }; }
    }
    return raw || { ok: false, code: 'SEARCH_ERROR', message: '页面没有返回结果' };
  } catch (e) {
    return { ok: false, code: 'SEARCH_ERROR', message: e instanceof Error ? e.message : String(e) };
  } finally {
    try { ctx.ws.close(); } catch {}
  }
}
