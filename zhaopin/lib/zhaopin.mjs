#!/usr/bin/env node
/**
 * zhaopin.mjs —— 智联招聘招聘者端的最小浏览器桥（零依赖，Node >= 22）
 *
 * 设计原则：
 * 1. 只驱动本机真实 Chrome/Edge，默认有头；不做无头、不伪装 UA。
 * 2. 读动作（status/scan/text/shot）安全；写动作（click/greet）默认 dry-run，
 *    必须显式 --confirm，且一次只点一个人。
 * 3. 不猜业务接口，只读页面 DOM；平台改版时用 `doctor` / `scan` 的 diagnostics 定位。
 *
 * 用法：node zhaopin.mjs <command> [options]
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { enrichItems } from './card-parse.mjs';
import { resolveZhaopinSearchFilters } from './search-filters.mjs';
import {
  buildDefaultCondition,
  buildEducationState,
  buildSchoolNaturesState,
  buildExperienceState,
  buildAgeState,
  normalizeZhaopinSalaryState,
  normalizeZhaopinGenderState,
  normalizeZhaopinStatusState,
  normalizeZhaopinSortState,
  normalizeSelectorState,
  normalizeOtherChattedState,
  normalizeActiveState,
  resolveRegionTree,
  resolveJobTypeTree,
  resolveIndustryTree,
  resolveLanguageSkills,
  describeVueEchoMismatches,
  describeZhaopinStatusScope,
  zhaopinPageApplySearch,
  zhaopinPageGotoPage,
  zhaopinPageReadSearchInfo,
  zhaopinPageDismissNoviceGuide,
  zhaopinPageJsClickAtPoint,
  zhaopinPageExtractCascaderOptions,
  summarizeExpressionForError,
  isSearchTimeoutMessage,
} from './search-vue.mjs';
import {
  createImListAccumulator,
  dedupeImRows,
  mapImVirtualRows,
  matchImRows,
  mergeImVirtualWithDom,
  selectImListRows,
  sliceImListWindow,
  summarizeImItems,
  validateImListOptions,
} from './im-list.mjs';
import { paceAcquire } from './pacing.mjs';
import { parseDetailIndices, runDetailBatch } from './detail-batch.mjs';

const VERSION = '0.1.0';
const PORT = Number(process.env.ZHAOPIN_CDP_PORT || 9333);
const PROFILE =
  process.env.ZHAOPIN_PROFILE ||
  path.join(os.homedir(), '.zhaopin-cli', 'profile');

const PAGES = {
  home: 'https://rd6.zhaopin.com/',
  login: 'https://passport.zhaopin.com/org/login?bkurl=https%3A%2F%2Frd6.zhaopin.com%2F',
  recommend: 'https://rd6.zhaopin.com/talent/recommend',
  search: 'https://rd6.zhaopin.com/talent/search',
  im: 'https://rd6.zhaopin.com/im/',
  jobs: 'https://rd6.zhaopin.com/app/job',
  resume: 'https://rd6.zhaopin.com/resume/list',
};

const CHROME_CANDIDATES = [
  process.env.ZHAOPIN_CHROME,
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* CDP 连接超时（2026-11-27 修：原 versionInfo 用裸 fetch 无超时，30 秒上限形同虚设）*/
const HTTP_TIMEOUT = Number(process.env.ZHAOPIN_HTTP_TIMEOUT_MS || 3000); // 单次 HTTP 探活
const LIST_TIMEOUT = Number(process.env.ZHAOPIN_LIST_TIMEOUT_MS || 5000); // /json/list 略宽
const ENSURE_TIMEOUT = Number(process.env.ZHAOPIN_ENSURE_TIMEOUT_MS || 30000); // 冷启动总上限
const ATTACH_GRACE = Number(process.env.ZHAOPIN_ATTACH_GRACE_MS || 8000); // 已有实例还在起时给它多久
const PID_FILE = path.join(path.dirname(PROFILE), 'chrome.pid');
const DOWNLOADS = path.join(os.homedir(), 'Downloads');

/* ------------------------------------------------------------------ */
/* 参数                                                                */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') args.json = true;
    else if (a === '--envelope') args.envelope = true;
    else if (a === '--confirm') args.confirm = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--greet') args.greet = true;
    else if (a === '--save-resume') args.saveResume = true;
    else if (a === '--close') args.close = true;
    else if (a === '--all') args.all = true;
    else if (a === '--unread') args.unread = true;
    else if (a === '--exclude-weakening') args.excludeWeakening = true;
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--index') args.index = Number(argv[++i]);
    else if (a === '--indices') args.indices = argv[++i];
    else if (a === '--name') args.name = argv[++i];
    else if (a === '--candidate-id') args.candidateId = argv[++i];
    else if (a === '--url') args.url = argv[++i];
    else if (a === '--limit') {
      const raw = argv[++i];
      args.limit = raw === undefined || raw === '' ? NaN : Number(raw);
    }
    else if (a === '--offset') {
      const raw = argv[++i];
      args.offset = raw === undefined || raw === '' ? NaN : Number(raw);
    }
    else if (a === '--max-scrolls') {
      const raw = argv[++i];
      args.maxScrolls = raw === undefined || raw === '' ? NaN : Number(raw);
    }
    else if (a === '--expr') args.expr = argv[++i];
    else if (a === '--keyword') args.keyword = argv[++i];
    else if (a === '--city') args.city = argv[++i];
    else if (a === '--residence') args.residence = argv[++i];
    else if (a === '--hukou') args.hukou = argv[++i];
    else if (a === '--job') args.job = argv[++i];
    else if (a === '--job-type') args.jobType = argv[++i];
    else if (a === '--current-job-type') args.currentJobType = argv[++i];
    else if (a === '--industry') args.industry = argv[++i];
    else if (a === '--current-industry') args.currentIndustry = argv[++i];
    else if (a === '--active') args.active = argv[++i];
    else if (a === '--edu') args.edu = argv[++i];
    else if (a === '--edu-custom') args.eduCustom = argv[++i];
    else if (a === '--exp') args.exp = argv[++i];
    else if (a === '--age') args.age = argv[++i];
    else if (a === '--gender') args.gender = argv[++i];
    else if (a === '--status') args.status = argv[++i];
    else if (a === '--salary') args.salary = argv[++i];
    else if (a === '--sort') args.sortArg = argv[++i];
    else if (a === '--language') args.language = argv[++i];
    else if (a === '--resume-level') args.resumeLevel = argv[++i];
    else if (a === '--avatar') args.avatar = argv[++i];
    else if (a === '--resume-language') args.resumeLanguage = argv[++i];
    else if (a === '--job-hopping') args.jobHopping = argv[++i];
    else if (a === '--other-chatted') args.otherChatted = argv[++i];
    else if (a === '--job-kw') args.jobKw = argv[++i];
    else if (a === '--org-kw') args.orgKw = argv[++i];
    else if (a === '--school-kw') args.schoolKw = argv[++i];
    else if (a === '--major-kw') args.majorKw = argv[++i];
    else if (a === '--page') args.page = Number(argv[++i]);
    else if (a === '--page-size') args.pageSize = Number(argv[++i]);
    else if (a === '--pages') args.pages = Number(argv[++i]);
    else if (a === '--hide-communicated') args.hideCommunicated = true;
    else if (a === '--hide-viewed') args.hideViewed = true;
    else if (a === '--recent-work-related') args.recentWorkRelated = true;
    else if (a === '--no-phone') args.noPhone = true;
    else if (a === '--exp-custom') args.expCustom = argv[++i];
    else if (a === '--age-custom') args.ageCustom = argv[++i];
    else if (a === '--school') args.school = argv[++i];
    else if (a === '--max-chars') args.maxChars = Number(argv[++i]) || 2000;
    else if (a === '--timeout') args.timeout = Number(argv[++i]) || 30000;
    else if (a === '-h' || a === '--help') args.help = true;
    else if (a === '-v' || a === '--version') args.version = true;
    else args._.push(a);
  }
  return args;
}

function actionFromArgs(args) {
  const cmd = args._[0] || '';
  if (cmd === 'im') return `im ${args._[1] || ''}`.trim();
  return cmd;
}

function makeEnvelope(action, data, meta = {}, error = null) {
  return {
    schemaVersion: 1,
    ok: !error,
    channel: 'zhaopin',
    action,
    data,
    meta,
    error,
  };
}

function emitJson(args, action, data, meta = {}) {
  if (args.envelope) {
    console.log(JSON.stringify(makeEnvelope(action, data, { fetchedAt: new Date().toISOString(), ...meta }), null, 2));
  } else {
    console.log(JSON.stringify(data, null, 2));
  }
}

function exitCodeForError(message) {
  const text = String(message || '');
  if (/^(用法|未知命令)|用法:|必须提供|缺少|参数/.test(text)) return 2;
  if (/登录|passport|扫码|验证码登录/.test(text)) return 3;
  if (/风控|操作频繁|访问受限/.test(text)) return 4;
  if (/付费|点数|余额不足|额度/.test(text)) return 5;
  if (/未找到|没有找到|未识别|没有识别|选择器/.test(text)) return 6;
  if (/未确认/.test(text)) return 7;
  return 1;
}

/* ------------------------------------------------------------------ */
/* Chrome / CDP                                                        */
/* ------------------------------------------------------------------ */

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return null;
}

async function httpJson(url, method = 'GET', timeoutMs = HTTP_TIMEOUT) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, signal: ac.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(timer);
  }
}

async function versionInfo() {
  return httpJson(`http://127.0.0.1:${PORT}/json/version`, 'GET', HTTP_TIMEOUT);
}

async function listPages() {
  return httpJson(`http://127.0.0.1:${PORT}/json/list`, 'GET', LIST_TIMEOUT);
}

function readPidFile() {
  try {
    const pid = Number(String(fs.readFileSync(PID_FILE, 'utf8')).trim());
    return Number.isFinite(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function pidAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 杀进程树（2026-11-27 修）：Chrome 在 Windows 上会重新拉起自己，
 * 单 `process.kill(pid)` 只能杀掉启动器，真正的浏览器进程会活下来继续占着端口。
 * 实测：临时 profile 验证时，30 秒上限到了但 9399 仍在监听、chrome 树仍在。
 */
function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' });
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        process.kill(pid, 'SIGKILL');
      }
    }
  } catch {}
}

async function ensureBrowser({ open = true } = {}) {
  // 1) 端口已就绪 → 直接复用现有实例（attach），绝不重复 spawn
  try {
    return await versionInfo();
  } catch {}

  // 2) 端口不通，但上一次起的 Chrome 还活着（冷启动慢，或 profile 正被占）：
  //    先给它一点时间；仍不通就快速失败，不再起第二只去撞 profile 锁。
  const running = readPidFile();
  if (running && pidAlive(running)) {
    const grace = Date.now() + ATTACH_GRACE;
    while (Date.now() < grace) {
      await sleep(500);
      try {
        return await versionInfo();
      } catch {}
    }
    throw new Error(
      `已有浏览器实例（pid ${running}）在占用 profile，但端口 ${PORT} 在 ${Math.round(
        ATTACH_GRACE / 1000,
      )} 秒内仍未就绪。本进程不再重复启动，避免实例叠加。` +
        `请确认该实例状态；如需强制重启，先结束 pid ${running} 再删 ${PID_FILE}。`,
    );
  }

  const exe = findChrome();
  if (!exe) {
    throw new Error(
      '没有找到 Chrome / Edge。请安装 Chrome，或用 ZHAOPIN_CHROME 指定浏览器可执行文件路径。',
    );
  }
  fs.mkdirSync(PROFILE, { recursive: true });

  const args = [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-blink-features=AutomationControlled',
  ];
  if (open) args.push(PAGES.home);

  const child = spawn(exe, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  let exitCode = null;
  child.on('exit', (code) => {
    exitCode = code === null ? 'signal' : code;
  });
  if (child.pid) {
    try {
      fs.writeFileSync(PID_FILE, String(child.pid));
    } catch {}
  }
  child.unref();

  const deadline = Date.now() + ENSURE_TIMEOUT;
  while (Date.now() < deadline) {
    // Chrome 秒退：几乎一定是 profile 被另一个实例占着
    if (exitCode !== null) {
      try {
        fs.unlinkSync(PID_FILE);
      } catch {}
      throw new Error(
        `Chrome 启动后立即退出（exit ${exitCode}）。多半是 profile 已被另一实例占用：${PROFILE}` +
          `\n请先结束占用进程，或换 profile：ZHAOPIN_PROFILE=<其它目录>`,
      );
    }
    await sleep(500);
    try {
      return await versionInfo();
    } catch {}
  }

  // 超时：只收拾本进程刚起的那一只（要连子进程一起杀，见 killTree 注释）
  killTree(child.pid);
  try {
    fs.unlinkSync(PID_FILE);
  } catch {}
  throw new Error(
    `浏览器已启动（pid ${child.pid}）但 CDP 端口 ${PORT} 在 ${Math.round(
      ENSURE_TIMEOUT / 1000,
    )} 秒内未就绪，已结束该实例。可能 Chrome 启动失败或被安全软件拦截。`,
  );
}

async function findZhaopinPage() {
  const pages = await listPages();
  // 只认智联页面；不要把用户的其他标签页导航走。
  return pages.find((p) => p.type === 'page' && /zhaopin\.com/.test(p.url || '')) || null;
}

async function getPage({ create = false } = {}) {
  let page = await findZhaopinPage();
  if (page) return page;
  if (!create) return null;
  page = await httpJson(
    `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(PAGES.home)}`,
    'PUT',
  );
  return page;
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener('message', (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message || 'CDP error'} (${msg.error.code})`));
        else resolve(msg.result);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) {
          try { fn(msg.params); } catch {}
        }
      }
    });
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(handler);
  }

  static async open(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接 CDP 超时')), 15000);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('连接 CDP 失败'));
      });
    });
    return new Cdp(ws);
  }

  send(method, params = {}, { timeoutMs = 30000, label = '' } = {}) {
    const limit = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : 30000;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} 超时（${limit}ms${label ? `，阶段：${label}` : ''}）`));
      }, limit);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function connectPage(page) {
  if (!page?.webSocketDebuggerUrl) throw new Error('目标页面没有 CDP WebSocket 地址');
  return Cdp.open(page.webSocketDebuggerUrl);
}

async function evaluate(cdp, expression, { timeout = 30000, label = '' } = {}) {
  const sendTimeout = Math.max(30000, Number(timeout) + 5000);
  let res;
  try {
    res = await cdp.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
      timeout,
    }, { timeoutMs: sendTimeout, label: label || 'Runtime.evaluate' });
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/Runtime\.evaluate 超时/.test(msg)) {
      throw new Error(`${msg}；表达式：${summarizeExpressionForError(expression)}`);
    }
    throw e;
  }
  if (res.exceptionDetails) {
    const text =
      res.exceptionDetails.exception?.description ||
      res.exceptionDetails.text ||
      '页面脚本执行失败';
    throw new Error(text);
  }
  return res.result?.value;
}

async function waitFor(cdp, expression, timeout = 30000, interval = 400, label = '') {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const ok = await evaluate(cdp, expression, { label });
      if (ok) return true;
    } catch (e) {
      lastError = e;
    }
    await sleep(interval);
  }
  if (lastError) throw lastError;
  throw new Error('等待页面条件超时');
}

async function navigate(cdp, url) {
  await cdp.send('Page.enable').catch(() => {});
  await cdp.send('Page.navigate', { url });
  await waitFor(cdp, "document.readyState === 'complete'", 45000, 400, 'navigate:readyState');
  await sleep(1800);
}

/* ------------------------------------------------------------------ */
/* 页面脚本                                                            */
/* ------------------------------------------------------------------ */

/**
 * 在页面里扫描候选人卡片。
 * 返回纯 JSON；同时把卡片节点挂在 window.__zpCards，供同页的 greet/click 使用。
 */
function pageScan(opts = {}) {
  const MAX = opts.limit || 200;
  const extractStableId = (root) => {
    const attrs = [
      'data-resume-id', 'data-resumeid',
      'data-talent-id', 'data-talentid',
      'data-candidate-id', 'data-candidateid',
      'data-user-id', 'data-userid',
      'data-geek-id', 'data-geekid',
    ];
    const nodes = [root, ...root.querySelectorAll('*')];
    for (const node of nodes) {
      if (!node || !node.getAttribute) continue;
      for (const a of attrs) {
        const v = (node.getAttribute(a) || '').trim();
        if (v) return { id: v, source: a };
      }
    }
    for (const node of nodes) {
      if (!node || !node.getAttribute) continue;
      for (const a of ['href', 'data-href', 'data-url']) {
        const url = node.getAttribute(a) || '';
        if (!url) continue;
        const m = url.match(/[?&#](?:resumeId|resume_id|talentId|talent_id|candidateId|candidate_id)=([^&#]+)/i)
          || url.match(/\/(?:resume|talent|candidate)\/([A-Za-z0-9_-]{6,})/i);
        if (m) {
          let v = m[1];
          try { v = decodeURIComponent(v); } catch {}
          return { id: v, source: `url:${a}` };
        }
      }
    }
    for (const node of nodes) {
      let v = node && node.__vue__;
      for (let i = 0; v && i < 3; i++, v = v.$parent) {
        const props = v.$props || {};
        for (const holder of ['source', 'candidate', 'session', 'item', 'resume']) {
          const src = props[holder];
          if (!src || typeof src !== 'object') continue;
          const pairs = [
            ['resumeNumber', src.resumeNumber],
            ['resumeId', src.resumeId],
            ['candidateId', src.candidateId],
            ['talentId', src.talentId],
            ['userId', src.userId],
            ['typeUserId', src.typeUserId],
            ['userMasterId', src.userMasterId],
            ['peerPartnerId', src.peerPartnerId],
            ['sessionId', src.sessionId],
          ];
          for (const [key, val] of pairs) {
            if (val === undefined || val === null) continue;
            const s = String(val).trim();
            if (!s || s === 'null' || s === 'undefined') continue;
            return { id: s, source: `vue:${holder}.${key}` };
          }
        }
      }
    }
    return { id: null, source: null };
  };
  const candidateKey = (sid, name, job, company) => {
    if (sid && sid.id) return `zhaopin:${sid.id}`;
    const parts = [name, job, company].map((x) => String(x || '').replace(/\s+/g, ' ').trim());
    return `zhaopin:weak:${parts.join('|')}`;
  };
  const classifyCareerStatus = (raw) => {
    const label = String(raw || '').trim();
    const map = {
      '在职-正在找工作': ['在职-正在找工作', '1'],
      '在校-正在找工作': ['在职-正在找工作', '1'],
      '离职-正在找工作': ['离职-正在找工作', '2'],
      '离校-正在找工作': ['离职-正在找工作', '2'],
      '在职-看看机会': ['在职-看看机会', '4'],
      '在校-看看机会': ['在职-看看机会', '4'],
      '在职-暂不找工作': ['在职-暂不找工作', '3'],
      '在校-暂不找工作': ['在职-暂不找工作', '3'],
    };
    const hit = map[label];
    return hit ? { group: hit[0], groupValue: hit[1] } : { group: '', groupValue: '' };
  };
  const docs = [{ label: 'top', doc: document, frame: null }];
  for (const iframe of document.querySelectorAll('iframe')) {
    try {
      const d = iframe.contentDocument;
      if (d && d.body && (d.body.innerText || '').trim().length > 20) {
        docs.push({ label: iframe.name || iframe.id || 'iframe', doc: d, frame: iframe });
      }
    } catch {}
  }

  const out = {
    url: location.href,
    title: document.title,
    frames: docs.map((d) => d.label),
    loginWall:
      /passport\.zhaopin\.com/.test(location.href) ||
      /扫码登录|验证码登录|密码登录/.test(document.body.innerText || ''),
    items: [],
    diagnostics: {},
  };

  // —— 智联 IM（聊天）页：会话列表 + 右侧当前会话候选人详情 ——
  // 2026-11-12 新增：IM 页的“卡片”是会话行（无年龄/学历/公司），旧逻辑会被后面的字段过滤全部丢掉。
  const imBox = document.querySelector('.im-session-list__virtual--box');
  if (imBox || /\/app\/im/.test(location.pathname)) {
    const cl = (s) => (s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    const rows = Array.from(document.querySelectorAll('div[role="listitem"]')).filter((el) =>
      el.querySelector('.im-session-item'),
    );
    const detailEl = document.querySelector('.im-resume-detail');
    const dtext = detailEl ? (detailEl.innerText || '').replace(/\u00a0/g, ' ') : '';
    const detail = {
      name: '',
      age: null,
      edu: '',
      city: '',
      expectation: '',
      salary: '',
      desiredJob: '',
      summary: '',
      education: '',
      work: [],
    };
    if (cl(dtext)) {
      detail.name = cl((dtext.match(/^([\s\S]{2,30}?)\s+\d{2}岁/) || [])[1] || '');
      detail.age = Number((dtext.match(/(\d{2})岁/) || [])[1]) || null;
      detail.edu = (dtext.match(/(博士|硕士|MBA|EMBA|本科|大专|中专|高中)/) || [])[1] || '';
      detail.city = (dtext.match(/现居：\s*([^\s]+)/) || [])[1] || '';
      detail.expectation = cl((dtext.match(/期望：\s*([\s\S]*?)\s*电话/) || [])[1] || '');
      const expParts = detail.expectation.split('·').map((s) => cl(s)).filter(Boolean);
      detail.desiredJob = expParts[1] || expParts[0] || '';
      detail.salary =
        (detail.expectation.match(
          /(\d+(?:\.\d+)?\s*[-~—]\s*\d+(?:\.\d+)?\s*[Kk千万]|\d+\s*[Kk]\s*[-~—]\s*\d+\s*[Kk]|面议)/,
        ) || [])[1] || '';
      detail.summary = cl((dtext.match(/电话：\s*\S+\s*([\s\S]*?)\s*工作经历/) || [])[1] || '');
      detail.education = cl(
        (dtext.match(/教育经历\s*([\s\S]*?)\s*(查看详情|要附件简历)/) || [])[1] || '',
      );
      const workRe =
        /([^\n·]{2,40})·\s*([^\d\n]{1,30}?)\s*(20\d{2}\.\d{2})\s*-\s*(20\d{2}\.\d{2}|至今)[^\n]*/g;
      let m;
      while ((m = workRe.exec(dtext)) && detail.work.length < 12) {
        detail.work.push({ company: cl(m[1]), title: cl(m[2]), period: m[3] + '-' + m[4] });
      }
    }

    const items = rows.map((el, index) => {
      const name = cl((el.querySelector('.im-session-item__name-title') || {}).innerText || '');
      const job = cl((el.querySelector('.im-session-item-subtitle__suffix') || {}).innerText || '');
      const msgEl = el.querySelector('.im-session-item__msg');
      const msg = cl(msgEl ? msgEl.innerText : '');
      const time = cl((el.querySelector('.im-session-item__time') || {}).innerText || '');
      const unreadRaw = cl((el.querySelector('.km-badge__item') || {}).innerText || '');
      const unread = Number((unreadRaw.match(/\d+/) || [])[0]) || 0;
      const rawText = (el.innerText || '').replace(/\u00a0/g, ' ');
      const sid = extractStableId(el);
      return {
        index,
        frame: 'top',
        candidateId: sid.id,
        candidateKey: candidateKey(sid, name, job, ''),
        idQuality: sid.id ? 'strong' : 'weak',
        idSource: sid.source,
        name,
        age: null,
        exp: '',
        edu: '',
        salary: '',
        active: '',
        appliedAt: time,
        job,
        desiredCity: '',
        desiredJob: '',
        careerStatus: '',
        careerStatusGroup: '',
        careerStatusGroupValue: '',
        connected: '',
        company: '',
        title: '',
        message: msg,
        time,
        unread,
        buttons: Array.from(el.querySelectorAll('button,a,[role="button"]'))
          .map((b) => cl(b.innerText))
          .filter((t) => t && t.length <= 20),
        text: cl(rawText),
        lines: rawText
          .split(/\n+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 60),
      };
    });

    const sel = detail.name ? items.find((it) => it.name === detail.name) : null;
    if (sel) {
      sel.age = detail.age;
      sel.edu = detail.edu;
      sel.desiredCity = detail.city;
      sel.desiredJob = detail.desiredJob;
      sel.salary = detail.salary;
      sel.summary = detail.summary;
      sel.education = detail.education;
      sel.work = detail.work;
      sel.detailText = cl(dtext).slice(0, 4000);
      sel.text = cl(sel.text + ' ' + dtext).slice(0, 4000);
      sel.lines = (sel.detailText.match(/[^\n]+/g) || sel.lines).slice(0, 80);
    }

    window.__zpCards = rows;
    out.items = items;
    out.diagnostics = {
      mode: 'im',
      rows: rows.length,
      selectedSession: detail.name || '',
      total: items.length,
    };
    out.diagnostics.hint = items.length ? '' : 'IM 页未识别到会话行，先确认左侧会话列表已加载';
    return out;
  }

  const cardSelectors = [
    'div.resume-item',    'div[role="listitem"]',
    '[class*="resume-item"]',
    '[class*="talent-item"]',
    '[class*="candidate-card"]',
    '[class*="geek-item"]',
    '[class*="card-item"]',
    '[class*="list-item"]',
  ];

  const seen = new Set();
  const allCards = [];

  // 先分别统计每个文档的卡片数，选卡片最多的文档，避免被顶部导航的
  // `[role=listitem]` 抢先命中而错过 iframe 里的候选人列表。
  let best = null;
  for (const entry of docs) {
    const doc = entry.doc;
    const diag = { cards: 0, selector: '' };
    let nodes = [];
    let used = '';

    for (const sel of cardSelectors) {
      const found = Array.from(doc.querySelectorAll(sel)).filter((el) => {
        const t = (el.innerText || '').trim();
        return t.length >= 20 && t.length <= 4000;
      });
      if (found.length) {
        nodes = found;
        used = sel;
        break;
      }
    }

    if (!nodes.length) {
      const generic = Array.from(
        doc.querySelectorAll(
          '[class*="resume"], [class*="talent"], [class*="candidate"], [class*="geek"], [class*="person"]',
        ),
      ).filter((el) => {
        const t = (el.innerText || '').trim();
        if (t.length < 20 || t.length > 4000) return false;
        if (!/(\d{2}岁|\d+\s*年|本科|硕士|大专|博士)/.test(t)) return false;
        // 尽量取叶子卡片，避免把整个列表当成一张卡
        const kids = Array.from(el.children).filter((c) => {
          const ct = (c.innerText || '').trim();
          return ct.length > 20 && /(\d{2}岁|\d+\s*年|本科|硕士|大专|博士)/.test(ct);
        });
        return kids.length <= 2;
      });
      nodes = generic;
      used = 'generic';
    }

    diag.cards = nodes.length;
    diag.selector = used;
    out.diagnostics[entry.label] = diag;

    if (!best || nodes.length > best.nodes.length) {
      best = { entry, nodes };
    }
  }

  if (best) {
    for (const el of best.nodes) {
      const text = (el.innerText || '').trim();
      if (!text) continue;
      const key = text.replace(/\s+/g, '');
      if (seen.has(key)) continue;
      seen.add(key);
      allCards.push({ el, text, frame: best.entry.label, doc: best.entry.doc });
      if (allCards.length >= MAX) break;
    }
  }

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const pick = (node, sels) => {
    for (const s of sels) {
      const e = node.querySelector(s);
      const t = clean(e?.innerText);
      if (t) return t;
    }
    return '';
  };

  const mapped = allCards.map((c, index) => {
    const el = c.el;
    const lines = c.text
      .split(/\n+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let name = pick(el, [
      '.talent-basic-info__name--inner',
      '[class*="basic-info__name"]',
      '[class*="name-inner"]',
      '[class*="candidate-name"]',
      '[class*="resume-name"]',
      '[class*="user-name"]',
      '[class*="name"]',
    ]);
    if (!name) {
      name =
        lines.find((l) => /^[\u4e00-\u9fa5]{2,4}(先生|女士)?$/.test(l)) ||
        lines[0] ||
        '';
    }
    name = name.split('\n')[0].trim();
    if (name.length > 20) name = name.slice(0, 20);

    const ageText = pick(el, ['.age-label']);
    const age = Number(((ageText || c.text).match(/(\d{2})\s*岁?/) || [])[1]) || null;
    const exp =
      pick(el, ['.work-years-label']) ||
      (c.text.match(/(应届生?|\d+\s*年(?:\s*以上)?(?:\s*(?:工作)?经验)?)/) || [])[1] ||
      '';
    const edu =
      pick(el, ['.education-label']) ||
      (c.text.match(/(博士|硕士|MBA|EMBA|本科|大专|中专|高中)/) || [])[1] ||
      '';
    const salary =
      pick(el, ['.desired-salary']) ||
      (c.text.match(
        /(\d+(?:\.\d+)?\s*[-~—]\s*\d+(?:\.\d+)?\s*[Kk千万]|\d+\s*[Kk]\s*[-~—]\s*\d+\s*[Kk]|面议)/,
      ) || [])[1] ||
      '';
    const active =
      pick(el, ['.global-active-tag', '.talent-basic-info__state']) ||
      (c.text.match(/(刚刚活跃|今日活跃|3天内活跃|本周内?活跃|本月内?活跃|在线中|在线|离线)/) || [])[1] ||
      '';
    const appliedAt = pick(el, ['.resume-item__tip--text']);
    const job = pick(el, ['.resume-item__extra-job-title']);
    const desiredCity = pick(el, ['.desired-city']);
    const desiredJob = pick(el, ['.desired-job-type']);
    const careerStatus = pick(el, ['.career-status-label']);
    const statusGroup = classifyCareerStatus(careerStatus);
    const connected = /继续聊天|继续沟通|沟通中/.test(c.text)
      ? '已沟通'
      : /可以聊聊|立即聊|打招呼|立即沟通/.test(c.text)
        ? '未沟通'
        : '';

    const company = pick(el, [
      '.resume-item__experience .talent-experience__name',
      '.talent-experience__name',
      '[class*="experience__company"]',
      '[class*="company-name"]',
      '[class*="company"]',
    ]).slice(0, 60);
    const title = pick(el, [
      '.resume-item__experience .talent-experience__title',
      '.talent-experience__title',
      '[class*="experience__title"]',
      '[class*="job-title"]',
      '[class*="position"]',
    ]).slice(0, 60);

    const buttons = Array.from(el.querySelectorAll('button,a,[role="button"]'))
      .map((b) => clean(b.innerText))
      .filter((t) => t && t.length <= 20);
    const sid = extractStableId(el);

    return {
      index,
      frame: c.frame,
      candidateId: sid.id,
      candidateKey: candidateKey(sid, name, job, company),
      idQuality: sid.id ? 'strong' : 'weak',
      idSource: sid.source,
      name,
      age,
      exp,
      edu,
      salary,
      active,
      appliedAt,
      job,
      desiredCity,
      desiredJob,
      careerStatus,
      careerStatusGroup: statusGroup.group || '',
      careerStatusGroupValue: statusGroup.groupValue || '',
      connected,
      company,
      title,
      buttons,
      text: c.text.slice(0, 3000),
      lines: lines.slice(0, 120),
      _el: el,
    };
  });

  // 列表里有大量嵌套的 resume-item__* 子节点和幽灵卡：按签名去重，保留文字最长的容器
  const bySig = new Map();
  for (const it of mapped) {
    if (!(it.age || it.exp || it.edu)) continue;
    if (!it.title && !it.company) continue;
    if (it.name && it.company && it.name === it.company) continue;
    const sig = it.candidateId
      ? `id:${it.candidateId}`
      : [it.name, it.age, it.exp, it.edu, it.salary, it.title, it.company].join('|');
    const prev = bySig.get(sig);
    if (!prev || it.text.length > prev.text.length) bySig.set(sig, it);
  }
  const kept = Array.from(bySig.values());
  kept.forEach((it, i) => {
    it.index = i;
  });
  window.__zpCards = kept.map((it) => it._el).filter(Boolean);
  kept.forEach((it) => {
    delete it._el;
  });
  out.items = kept;

  out.diagnostics.total = out.items.length;
  out.diagnostics.bodyTextLength = (document.body.innerText || '').length;
  out.diagnostics.hint =
    out.items.length === 0
      ? '没有识别到候选人卡片。先确认已登录、页面已加载，再运行 `zhaopin text` 看页面文字，必要时维护 cardSelectors。'
      : '';
  return out;
}

function pageText() {
  const chunks = [];
  const push = (label, doc) => {
    const t = (doc?.body?.innerText || '').trim();
    if (t) chunks.push(`===== ${label} =====\n${t}`);
  };
  push('top ' + location.href, document);
  let i = 0;
  for (const iframe of document.querySelectorAll('iframe')) {
    try {
      const d = iframe.contentDocument;
      if (d?.body?.innerText?.trim()) {
        push(`iframe#${i} ${iframe.name || iframe.id || ''}`.trim(), d);
      }
    } catch {}
    i++;
  }
  return {
    url: location.href,
    title: document.title,
    text: chunks.join('\n\n'),
  };
}

/** 滚动到第 index 张卡，缓存目标；返回身份信息。 */
function pagePrepare(index, clickCard) {
  const cards = window.__zpCards || [];
  const el = cards[index];
  if (!el) {
    return { found: false, reason: `没有第 ${index} 张卡；先在同一次页面状态里运行 scan` };
  }
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const text = (el.innerText || '').trim();
  const lines = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const button = clickCard
    ? null
    : Array.from(el.querySelectorAll('button,a,[role="button"]')).find((b) => {
        const t = (b.innerText || '').trim();
        return /立即聊|可以聊聊|打招呼|立即沟通/.test(t) && t.length <= 20;
      });
  window.__zpTarget = { el, button };
  return {
    found: true,
    index,
    name: lines[0] || '',
    buttonText: button ? (button.innerText || '').trim() : '',
    hasGreetButton: Boolean(button),
    text: text.slice(0, 400),
  };
}

function pageTargetPoint() {
  const t = window.__zpTarget;
  if (!t) return { found: false, reason: '没有待点击目标；先 prepare' };
  const el = t.button || t.el;
  if (!el || !el.isConnected) return { found: false, reason: '目标已从页面移除' };

  el.scrollIntoView({ block: 'center', inline: 'center' });
  let rect = el.getBoundingClientRect();
  let win = el.ownerDocument.defaultView;
  let x = rect.left + rect.width / 2;
  let y = rect.top + rect.height / 2;

  while (win && win.frameElement) {
    const fe = win.frameElement;
    const fr = fe.getBoundingClientRect();
    x += fr.left + fe.clientLeft;
    y += fr.top + fe.clientTop;
    win = fe.ownerDocument.defaultView;
  }

  return {
    found: true,
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    viewport: { w: window.innerWidth, h: window.innerHeight },
    buttonText: (el.innerText || '').trim().slice(0, 30),
  };
}

// 在页面内直接触发点击：避免 CDP 视口坐标 / DPR / iframe 偏移导致点到别处。
function pageClickTarget() {
  const t = window.__zpTarget;
  if (!t) return { found: false, reason: '没有待点击目标；先 prepare' };
  const el = t.button || t.el;
  if (!el || !el.isConnected) return { found: false, reason: '目标已从页面移除' };
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const win = el.ownerDocument.defaultView;
  const fire = (type, Ctor) => {
    try {
      el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, view: win, button: 0 }));
    } catch {}
  };
  if (typeof win.PointerEvent === 'function') {
    fire('pointerdown', win.PointerEvent);
    fire('pointerup', win.PointerEvent);
  }
  fire('mousedown', win.MouseEvent);
  fire('mouseup', win.MouseEvent);
  el.click();
  return { found: true, clicked: true, text: (el.innerText || '').trim().slice(0, 60) };
}

// 点击后只认页面信号：按钮变「继续聊天/沟通中」或卡片出现已沟通文案。
function pageVerifyTarget() {
  const t = window.__zpTarget;
  const el = t && t.el;
  if (!el || !el.isConnected) return { connected: false, reason: '卡片已从页面移除' };
  const text = (el.innerText || '').replace(/\s+/g, ' ').trim();
  const connected = /继续聊天|继续沟通|沟通中|已发送|打招呼成功|等待对方回复/.test(text);
  const stillGreet = Array.from(el.querySelectorAll('button,a,[role="button"]')).some((b) =>
    /立即聊|可以聊聊|打招呼|立即沟通/.test((b.innerText || '').trim()),
  );
  return { connected, stillGreet, text: text.slice(0, 300) };
}

/**
 * 打开第 index 张卡的「简历详情」。
 * 2026-12-08：原实现直接点整张卡容器，搜索页没有任何反应（卡片容器无点击事件），
 * 导致 click 永远拿不到详情。改为依次尝试 姓名/头像/查看简历链接/卡片本体，
 * 每点一次就轮询详情容器（含 modal/drawer），命中且含候选人姓名才返回。
 */
async function pageOpenDetail(index) {
  const cards = window.__zpCards || [];
  const el = cards[index];
  if (!el) return { found: false, reason: `没有第 ${index} 张卡；先在同一次页面状态里运行 scan` };
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const vis = (e) => e && e.offsetParent !== null;
  const cardText = norm(el.innerText);
  const name = (cardText.match(/^([^\s]{2,12})/) || [])[1] || '';

  const panelSelectors = [
    '[class*="resume-detail"]', '[class*="resumeDetail"]', '[class*="resume-drawer"]',
    '.km-drawer', '[class*="drawer"]', '.km-modal',
    '[class*="talent-detail"]', '[class*="detail-panel"]', '.im-resume-detail',
  ];
  const panelEl = () => {
    const cands = [];
    for (const s of panelSelectors) for (const e of document.querySelectorAll(s)) if (vis(e)) cands.push(e);
    cands.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length);
    return cands[0] || null;
  };
  const drawerText = () => norm(panelEl()?.innerText || '');
  const closeBtnOf = (p) => {
    if (!p) return null;
    return p.querySelector('.km-modal__close-btn, .el-dialog__close, .el-drawer__close-btn, [class*="close-btn"], [class*="closeBtn"]')
      || [...p.querySelectorAll('button,[role="button"],span,i,a')].find((b) => {
        const t = norm(b.innerText);
        return /^(×|✕|关闭)$/.test(t) || /close/i.test(String(b.className || ''));
      });
  };
  const closePanel = () => {
    const b = closeBtnOf(panelEl());
    if (!b) return false;
    try { b.click(); return true; } catch { return false; }
  };

  el.scrollIntoView({ block: 'center' });
  await sleep(300);
  let before = drawerText();
  if (before.length > 200 && name && before.includes(name) && /工作经历|教育经历|求职期望|个人优势/.test(before)) {
    return { found: true, opened: true, via: 'existing', name, text: before.slice(0, 6000) };
  }
  if (before) {
    closePanel();
    await sleep(400);
    before = drawerText();
  }

  const nameEl = el.querySelector('[class*="basic-info__name"], [class*="name-inner"], [class*="name"]');
  const avatar = el.querySelector('img');
  const link = Array.from(el.querySelectorAll('a,button,[role="button"]'))
    .find((b) => /查看简历|查看详情|完整简历/.test(norm(b.innerText)));
  const tries = [['name', nameEl], ['avatar', avatar], ['link', link], ['card', el]].filter(([, n]) => vis(n));

  const fire = (node) => {
    const win = node.ownerDocument.defaultView;
    const ev = (t, C) => {
      try { node.dispatchEvent(new C(t, { bubbles: true, cancelable: true, view: win, button: 0 })); } catch {}
    };
    if (typeof win.PointerEvent === 'function') { ev('pointerdown', win.PointerEvent); ev('pointerup', win.PointerEvent); }
    ev('mousedown', win.MouseEvent);
    ev('mouseup', win.MouseEvent);
    node.click();
  };

  const tried = [];
  for (const [kind, node] of tries) {
    fire(node);
    for (let i = 0; i < 8; i += 1) {
      await sleep(350);
      const t = drawerText();
      if (t.length > 200 && t !== before && (!name || t.includes(name))) {
        return { found: true, opened: true, via: kind, name, text: t.slice(0, 6000) };
      }
    }
    tried.push(kind + ':no-panel');
  }
  const t = drawerText();
  return { found: true, opened: t.length > 200, via: null, name, text: t.slice(0, 6000), tried };
}

/** 搜索详情弹层：点「打招呼」并等待页面信号。 */
async function pageDetailGreet() {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const vis = (e) => e && e.offsetParent !== null;
  const panelSelectors = [
    '[class*="resume-detail"]', '[class*="resumeDetail"]', '[class*="resume-drawer"]',
    '.km-drawer', '[class*="drawer"]', '.km-modal',
    '[class*="talent-detail"]', '[class*="detail-panel"]', '.im-resume-detail',
  ];
  const panel = () => {
    const cands = [];
    for (const s of panelSelectors) for (const e of document.querySelectorAll(s)) if (vis(e)) cands.push(e);
    cands.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length);
    return cands[0] || null;
  };
  const p = panel();
  if (!p) return { found: false, clicked: false, reason: '详情弹层未打开' };
  const textBefore = norm(p.innerText);
  const bodyBefore = norm(document.body.innerText);
  const isGreetLabel = (s) => /^(打招呼|立即聊|立即沟通)$/.test(s);
  const els = [...p.querySelectorAll('button,a,[role="button"],.operate-btn-item,[class*="btn"],div,span')]
    .filter((e) => vis(e) && isGreetLabel(norm(e.innerText)) && e.closest('button,a,[role="button"],.operate-btn-item,[class*="btn"]'));
  if (!els.length) {
    const alreadyConnected = /继续聊天|继续沟通|可以聊聊|沟通中/.test(textBefore);
    return { found: true, clicked: false, verified: false, alreadyConnected, reason: alreadyConnected ? '详情显示已沟通' : '详情弹层里没有「打招呼」按钮', text: textBefore.slice(0, 300) };
  }
  const labelEl = els[els.length - 1];
  const target = labelEl.closest('button,a,[role="button"],.operate-btn-item,[class*="btn"]') || labelEl;
  const fire = (node) => {
    const win = node.ownerDocument.defaultView;
    const ev = (t, C) => {
      try { node.dispatchEvent(new C(t, { bubbles: true, cancelable: true, view: win, button: 0 })); } catch {}
    };
    if (typeof win.PointerEvent === 'function') { ev('pointerdown', win.PointerEvent); ev('pointerup', win.PointerEvent); }
    ev('mousedown', win.MouseEvent);
    ev('mouseup', win.MouseEvent);
    node.click();
  };
  fire(target);
  const successRe = /继续聊天|继续沟通|可以聊聊|沟通中|已发送|打招呼成功|消息已发送|等待对方回复/;
  for (let i = 0; i < 12; i += 1) {
    await sleep(400);
    const cur = panel();
    const t = norm(cur?.innerText || '');
    const bodyNow = norm(document.body.innerText);
    const newToast = /(打招呼成功|消息已发送|已发送)/.test(bodyNow) && !/(打招呼成功|消息已发送|已发送)/.test(bodyBefore);
    if (successRe.test(t) || newToast) {
      return { found: true, clicked: true, verified: true, buttonBefore: norm(labelEl.innerText), text: t.slice(0, 300) };
    }
  }
  const curText = norm(panel()?.innerText || '');
  return { found: true, clicked: true, verified: false, buttonBefore: norm(labelEl.innerText), text: curText.slice(0, 300) };
}

/** 搜索详情弹层：点「存至本地」。 */
async function pageDetailClickSave() {
  if (document.querySelector('.save-resume')) return { found: true, clicked: true, alreadyOpen: true };
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const vis = (e) => e && e.offsetParent !== null;
  const panelSelectors = [
    '[class*="resume-detail"]', '[class*="resumeDetail"]', '[class*="resume-drawer"]',
    '.km-drawer', '[class*="drawer"]', '.km-modal',
    '[class*="talent-detail"]', '[class*="detail-panel"]', '.im-resume-detail',
  ];
  const cands = [];
  for (const s of panelSelectors) for (const e of document.querySelectorAll(s)) if (vis(e)) cands.push(e);
  cands.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length);
  const p = cands[0] || null;
  if (!p) return { found: false, clicked: false, reason: '详情弹层未打开' };
  const els = [...p.querySelectorAll('.operate-btn-item,button,a,[role="button"],[class*="btn"],div,span')]
    .filter((e) => vis(e) && norm(e.innerText) === '存至本地' && e.closest('.operate-btn-item,button,a,[role="button"],[class*="btn"]'));
  if (!els.length) return { found: true, clicked: false, reason: '详情弹层里没有「存至本地」' };
  const labelEl = els[els.length - 1];
  const target = labelEl.closest('.operate-btn-item,button,a,[role="button"],[class*="btn"]') || labelEl;
  target.click();
  return { found: true, clicked: true };
}

/** 关闭当前可见的简历详情弹层。 */
async function pageCloseDetail() {
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const vis = (e) => e && e.offsetParent !== null;
  const panelSelectors = [
    '[class*="resume-detail"]', '[class*="resumeDetail"]', '[class*="resume-drawer"]',
    '.km-drawer', '[class*="drawer"]', '.km-modal',
    '[class*="talent-detail"]', '[class*="detail-panel"]', '.im-resume-detail',
  ];
  const cands = [];
  for (const s of panelSelectors) for (const e of document.querySelectorAll(s)) if (vis(e)) cands.push(e);
  cands.sort((a, b) => (b.innerText || '').length - (a.innerText || '').length);
  const p = cands[0] || null;
  if (!p) return { closed: false, reason: '当前没有打开的详情弹层' };
  const btn = p.querySelector('.km-modal__close-btn, .el-dialog__close, .el-drawer__close-btn, [class*="close-btn"], [class*="closeBtn"]')
    || [...p.querySelectorAll('button,[role="button"],span,i,a')].find((b) => {
      const t = norm(b.innerText);
      return /^(×|✕|关闭)$/.test(t) || /close/i.test(String(b.className || ''));
    });
  if (!btn) return { closed: false, reason: '详情弹层里没有关闭按钮' };
  try { btn.click(); return { closed: true }; } catch (e) { return { closed: false, reason: String((e && e.message) || e) }; }
}

/* ------------------------------------------------------------------ */
/* 命令                                                                */
/* ------------------------------------------------------------------ */

function printHelp() {
  console.log(`zhaopin ${VERSION} —— 智联招聘招聘者端浏览器桥

用法:
  node zhaopin.mjs login                 打开智联登录页（可见窗口，扫码/验证码由你完成）
  node zhaopin.mjs status                查看浏览器、页面与登录状态
  node zhaopin.mjs doctor                环境 + 页面 + 选择器自检
  node zhaopin.mjs open <page|url>       打开 recommend / search / im / jobs / home 或任意 URL
  node zhaopin.mjs scan [--json|--envelope] [--out f] [--limit n]
                                         扫描当前页候选人卡片（含 iframe，附加结构化履历）
  node zhaopin.mjs search --keyword <词> [--job <岗位>] [筛选...] [--out f] [--json|--envelope]
                                         通过搜索页 Vuex 状态设置岗位/关键词/筛选后搜索（省略 --job = 不限职位）
                                         计划原值筛选：
                                           --edu 本科及以上 | --edu-custom "大专-本科"
                                           --exp 3-5年 / 无经验 / 在校/应届生 / 26年毕业 / 27年毕业 / 3年及以上 / 3-8年 / --exp-custom "3-8"
                                           --age 25-30 / 40岁及以下 / 40岁以上 / --age-custom "25,35"
                                           --active 近3天 / 30天内活跃 / 不限
                                         平台筛选：
                                           --city 深圳[,广州]（期望工作地，最多10；省/市/区级联）
                                           --residence 深圳（现居住地）  --hukou 深圳（户口所在地）
                                           --gender 男|女  --status 在职-正在找工作,在职-看看机会（平台 4 组会同时覆盖 在校/离校 变体）
                                           --salary 18K-30K / 1.8万-3万（平台离散档位，不匹配会报错列出档位）
                                           --school 统招[,985]  --job-type 硬件工程师（期望职位，最多3）  --current-job-type 硬件工程师（从事职位）
                                           --industry 电子/通信/半导体（期望行业）  --current-industry 电子/通信/半导体（从事行业）
                                           --language "英语:CET6,德语"（语言能力；证书可省略）
                                           --resume-level 校园人才  --avatar 有照片|无照片  --resume-language 中文简历|英文简历  --job-hopping 5年内工作经历<3
                                           --hide-communicated（未聊过）  --hide-viewed（未看过）  --recent-work-related（近一段工作相关）  --no-phone（未获取号码）
                                           --other-chatted 30天全部同事未沟通|90天全部同事未沟通|...（当前职位类需要 --job）
                                           --job-kw 硬件 --org-kw 鼎阳 --school-kw 电子 --major-kw 电子信息（高级搜索）
                                           --sort 综合排序|活跃优先|匹配优先|距离优先
                                           --page N  --page-size 20|50  --pages N（跨页采集，按 candidateId 去重）
  node zhaopin.mjs next [--page N] [--page-size 20|50] [--pages N] [--city 深圳] [--hide-communicated] [--out f] [--json|--envelope]
                                         翻到下一页（或指定页）并重新扫描；平台筛选沿用；带 --hide-communicated 会校验「未聊过」仍勾选
  node zhaopin.mjs im status [--json|--envelope]     聊天页：当前 DOM 会话行 + 未读角标 + 当前会话
  node zhaopin.mjs im list [--unread] [--exclude-weakening] [--limit N] [--offset N] [--max-scrolls N] [--json|--envelope]
                                         聊天列表只读采集（默认 limit=50，可 --offset 续采；优先读虚拟列表完整数据，DOM 滚动兜底）；
                                         --unread 启用平台「未读」筛选；
                                         --exclude-weakening 只取当前未读、在灰色历史未读边界停止；
                                         --offset 按结果偏移续采（配合 meta.nextOffset/hasMore）；meta.complete=false 或 stopReason=incomplete 表示完整性校验未通过；
                                         --unread 筛选会保留在页面上，方便后续 im next 处理未读；不打开会话
  node zhaopin.mjs im next [--dry-run] [--json|--envelope]    打开第一条未读会话并读正文（打开即已读）
  node zhaopin.mjs im open --name <姓名> | --candidate-id <ID> | --index N [--dry-run] [--json|--envelope]
                                         指定会话打开（--candidate-id 优先（来自 im list 的 candidateId，稳定不重名）；--name 先查当前屏，未命中用虚拟列表索引直跳；同名用 --candidate-id/--index 消歧；打开即已读）
  node zhaopin.mjs im detail --name <姓名> | --candidate-id <ID> | --index N [--max-chars N] [--json|--envelope]
                                         打开会话后点开「查看详情」弹层并返回完整在线简历文本（不下载 PDF）
  node zhaopin.mjs resume --out <path.pdf> [--name 姓名 | --candidate-id ID | --index N]
                                         下载会话里的在线简历 PDF（--name 自动滚动查找；弹层内先点电话旁「查看详情」，再「存至本地」）
  node zhaopin.mjs text [--out f]        导出当前页可见文字（含 iframe）
  node zhaopin.mjs shot [--out f]        截图当前页
  node zhaopin.mjs greet --index N --name <姓名片段> [--confirm]
                                         对第 N 张卡点「立即聊」；默认 dry-run
  node zhaopin.mjs click --index N [--confirm]
                                         打开第 N 张卡的简历详情并回读详情文本（默认 dry-run，--confirm 才点）
  node zhaopin.mjs detail --index N [--confirm] [--out f] [--name 姓名片段] [--greet] [--save-resume] [--close]
                                         打开第 N 张卡的搜索详情弹层并回读详情文本；
                                         带 --confirm 后加 --greet 可在详情里点「打招呼」；
                                         加 --save-resume --out <path.pdf> 可在详情里点「存至本地」下载 PDF（不跳聊天页）；
                                         --close 完成后关闭详情弹层；写动作必须带 --name 核对身份；
                                         打开详情受本地节流限制（20–35s/次）
  node zhaopin.mjs detail --indices 0,2,5 --confirm
                                         批量只读详情：逐个序号本地节流；不能与 --greet / --save-resume / --out / --close / --name 同时使用；
                                         单条失败继续，风控/登录失效立即停止
  node zhaopin.mjs eval --expr "<js>" --confirm
                                         只读调试；确认表达式只读后加 --confirm
  node zhaopin.mjs stop                  关闭本工具启动的浏览器
  node zhaopin.mjs capabilities          输出静态能力清单（JSON，不连浏览器）
  node zhaopin.mjs version               输出版本

机器输出:
  --json       输出原始 data（兼容旧脚本）
  --envelope   统一外壳 {schemaVersion,ok,channel,action,data,meta,error}
               scan/search/next/im 支持；默认输出不变

环境变量:
  ZHAOPIN_CDP_PORT   默认 9333
  ZHAOPIN_PROFILE    默认 ~/.zhaopin-cli/profile
  ZHAOPIN_CHROME     指定 Chrome/Edge 可执行文件

说明:
  - 默认有头。不要用无头跑招聘平台，风控识别的是工具指纹。
  - greet/click 是不可逆动作；不带 --confirm 只做定位与身份核对。
  - 平台改版后先运行 doctor，再用 scan 的 diagnostics 定位选择器。
`);
}

async function cmdLogin(args) {
  await ensureBrowser({ open: false });
  let page = await findZhaopinPage();
  if (!page) {
    page = await httpJson(
      `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(PAGES.login)}`,
      'PUT',
    );
  } else {
    const cdp = await connectPage(page);
    await navigate(cdp, PAGES.login);
    cdp.close();
  }
  console.log('已打开智联登录页。请在浏览器窗口里完成扫码或验证码登录。');
  console.log('登录完成后运行: node zhaopin.mjs status');
}

async function cmdStatus(args) {
  await ensureBrowser({ open: false });
  const pages = await listPages();
  const page = pages.find((p) => /zhaopin\.com/.test(p.url || '')) || null;
  const result = {
    browser: `http://127.0.0.1:${PORT}`,
    pages: pages
      .filter((p) => p.type === 'page')
      .map((p) => ({ title: p.title, url: p.url })),
    current: null,
  };
  if (page) {
    const cdp = await connectPage(page);
    try {
      result.current = await evaluate(
        cdp,
        `({
          url: location.href,
          title: document.title,
          ready: document.readyState,
          loginWall: /passport\\.zhaopin\\.com/.test(location.href) || /扫码登录|验证码登录|密码登录/.test(document.body.innerText || ''),
          hasPassword: !!document.querySelector('input[type="password"]'),
          text: (document.body.innerText || '').slice(0, 300)
        })`,
      );
    } finally {
      cdp.close();
    }
  }
  if (args.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`浏览器: ${result.browser}`);
    console.log(`页面数: ${result.pages.length}`);
    if (result.current) {
      console.log(`当前页: ${result.current.title}`);
      console.log(`URL:    ${result.current.url}`);
      console.log(
        `登录态: ${result.current.loginWall ? '未登录 / 被重定向到登录页' : '看起来已登录'}`,
      );
    } else {
      console.log('当前没有智联页面。运行 `zhaopin login` 或 `zhaopin open home`。');
    }
  }
}

async function cmdOpen(args) {
  const target = args._[1];
  if (!target) throw new Error('用法: zhaopin open <recommend|search|im|jobs|home|URL>');
  const url = PAGES[target] || (/^https?:\/\//.test(target) ? target : null);
  if (!url) throw new Error(`未知页面: ${target}`);

  await ensureBrowser({ open: false });
  let page = await findZhaopinPage();
  if (!page) {
    page = await httpJson(
      `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`,
      'PUT',
    );
    await sleep(2000);
  } else {
    const cdp = await connectPage(page);
    await navigate(cdp, url);
    cdp.close();
  }
  console.log(`已打开: ${url}`);
  console.log('下一步: node zhaopin.mjs text  或  node zhaopin.mjs scan');
}

async function connectCurrent(args) {
  await ensureBrowser({ open: false });
  let page = await getPage({ create: true });
  if (!page) {
    page = await httpJson(
      `http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(PAGES.home)}`,
      'PUT',
    );
    await sleep(2000);
  }
  const cdp = await connectPage(page);
  // 默认不前置：读/搜索命令在后台标签即可执行；只有需要真实输入/渲染的命令
  // 才在动作前按需调用 ensurePageVisible()。
  return { cdp, page };
}

async function ensurePageVisible(cdp) {
  try {
    if ((await evaluate(cdp, 'document.visibilityState')) === 'visible') return true;
    await cdp.send('Page.bringToFront').catch(() => {});
    try {
      const info = await cdp.send('Browser.getWindowForTarget', {});
      if (info?.windowId && info.bounds?.windowState === 'minimized') {
        await cdp
          .send('Browser.setWindowBounds', { windowId: info.windowId, bounds: { windowState: 'normal' } })
          .catch(() => {});
        await cdp.send('Page.bringToFront').catch(() => {});
      }
    } catch {}
    await sleep(500);
    return (await evaluate(cdp, 'document.visibilityState')) === 'visible';
  } catch {
    return false;
  }
}

async function cmdScan(args) {
  const { cdp } = await connectCurrent(args);
  try {
    const result = await evaluate(
      cdp,
      `(${pageScan.toString()})(${JSON.stringify({ limit: args.limit || 200 })})`,
      45000,
    );
    result.items = enrichItems(result.items);
    if (args.out) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(result, null, 2), 'utf8');
      console.error(`已写入 ${args.out}`);
    }
    if (args.json || args.envelope) {
      emitJson(args, 'scan', result, {
        total: result.items.length,
        hasMore: null,
        stopReason: 'current-page',
        diagnostics: result.diagnostics,
      });
      return;
    }
    console.log(`页面: ${result.title}`);
    console.log(`URL:  ${result.url}`);
    console.log(`iframe: ${result.frames.join(', ')}`);
    console.log(`卡片: ${result.items.length}  ${result.loginWall ? '（疑似登录页）' : ''}`);
    if (!result.items.length) {
      console.log(result.diagnostics.hint || '没有识别到卡片。');
      console.log('diagnostics:', JSON.stringify(result.diagnostics));
      return;
    }
    console.log('');
    const imMode = result.diagnostics && result.diagnostics.mode === 'im';
    const rows = result.items.map((it) =>
      imMode
        ? {
            '#': it.index,
            姓名: it.name,
            岗位: it.job,
            未读: it.unread || '',
            时间: it.time || it.appliedAt,
            消息: (it.message || '').slice(0, 40),
            年龄: it.age ?? '',
            学历: it.edu,
          }
        : {
            '#': it.index,
            姓名: it.name,
            年龄: it.age ?? '',
            学历: it.edu,
            经验: it.exp,
            薪资: it.salary,
            状态: it.careerStatus,
            投递: it.appliedAt,
            岗位: it.job,
          },
    );
    const cols = imMode
      ? ['#', '姓名', '岗位', '未读', '时间', '消息', '年龄', '学历']
      : ['#', '姓名', '年龄', '学历', '经验', '薪资', '状态', '投递', '岗位'];
    const widths = {};
    for (const c of cols) {
      widths[c] = Math.min(
        30,
        Math.max(String(c).length * 2, ...rows.map((r) => String(r[c] ?? '').length)),
      );
    }
    const pad = (s, w) => {
      const str = String(s ?? '');
      let len = 0;
      for (const ch of str) len += /[\u4e00-\u9fa5]/.test(ch) ? 2 : 1;
      return str + ' '.repeat(Math.max(0, w - len));
    };
    console.log(cols.map((c) => pad(c, widths[c])).join(' | '));
    console.log(cols.map((c) => '-'.repeat(widths[c])).join('-+-'));
    for (const r of rows) {
      console.log(cols.map((c) => pad(r[c], widths[c])).join(' | '));
    }
  } finally {
    cdp.close();
  }
}

async function cmdText(args) {
  const { cdp } = await connectCurrent(args);
  try {
    const result = await evaluate(cdp, `(${pageText.toString()})()`, 45000);
    const text = `# ${result.title}\n${result.url}\n\n${result.text}\n`;
    if (args.out) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, text, 'utf8');
      console.log(`已写入 ${args.out}（${text.length} 字）`);
    } else {
      console.log(text);
    }
  } finally {
    cdp.close();
  }
}

async function cmdShot(args) {
  const { cdp } = await connectCurrent(args);
  try {
    await ensurePageVisible(cdp);
    const res = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const out = args.out || path.join(process.cwd(), `zhaopin-${Date.now()}.png`);
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, Buffer.from(res.data, 'base64'));
    console.log(`截图已保存: ${out}`);
  } finally {
    cdp.close();
  }
}

async function cmdGreet(args, { clickOnly = false } = {}) {
  if (!Number.isInteger(args.index) || args.index < 0) {
    throw new Error('必须提供 --index <序号>（来自同一次 scan 的 # 列）');
  }
  if (!clickOnly && args.confirm && !args.name) {
    throw new Error('真打招呼必须提供 --name <姓名片段> 核对身份；不带 --confirm 可先 dry-run 定位。');
  }
  const { cdp } = await connectCurrent(args);
  try {
    const prepared = await evaluate(
      cdp,
      `(${pagePrepare.toString()})(${args.index}, ${clickOnly ? 1 : 0})`,
      15000,
    );
    if (!prepared.found) throw new Error(prepared.reason);
    if (args.name && !prepared.name.includes(args.name)) {
      throw new Error(
        `身份不匹配：第 ${args.index} 张卡是「${prepared.name}」，不是「${args.name}」。已停止。`,
      );
    }
    if (!clickOnly && !prepared.hasGreetButton) {
      throw new Error(
        `第 ${args.index} 张卡「${prepared.name}」没有「立即聊」按钮（可能已沟通/已下线）。已停止。`,
      );
    }

    await sleep(500);
    const point = await evaluate(cdp, `(${pageTargetPoint.toString()})()`, 15000);
    if (!point.found) throw new Error(point.reason);

    const summary = {
      index: args.index,
      name: prepared.name,
      button: point.buttonText,
      at: { x: point.x, y: point.y },
      dryRun: !args.confirm,
      clicked: false,
    };

    if (!args.confirm) {
      console.log(JSON.stringify({ ...summary, next: '核对姓名后加 --confirm 才会真点' }, null, 2));
      return;
    }

    const clickResult = await evaluate(cdp, `(${pageClickTarget.toString()})()`, 15000);
    if (!clickResult.found) throw new Error(clickResult.reason);
    summary.clicked = true;
    summary.clickedText = clickResult.text;

    await sleep(1800);
    const verify = await evaluate(cdp, `(${pageVerifyTarget.toString()})()`, 15000);
    summary.verified = Boolean(verify.connected);
    summary.after = verify;
    console.log(JSON.stringify(summary, null, 2));
    if (!verify.connected) {
      console.error(
        '⚠ 点击已发出，但页面未出现「继续聊天/沟通中/已发送」信号；记为未确认，不重复点击，请人工核对会话。',
      );
    }
  } finally {
    cdp.close();
  }
}

function filterItemsByCity(items, city) {
  const raw = String(city || '').trim();
  if (!raw || /^(不限|全国)$/.test(raw)) return { items, info: null };
  const wanted = raw.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  if (!wanted.length) return { items, info: null };
  const before = items.length;
  const filtered = items.filter((it) => {
    const hay = [it.desiredCity, it.city, it.expectation, it.text].filter(Boolean).join(' ');
    return wanted.some((c) => hay.includes(c));
  });
  return { items: filtered, info: { city: raw, mode: 'local_desired_city', before, after: filtered.length } };
}

async function readHideCommunicatedState(cdp) {
  return evaluate(cdp, `(() => {
    const vis = (e) => e && e.offsetParent !== null && e.getBoundingClientRect().height > 0;
    const boxes = Array.from(document.querySelectorAll('.search-filter-new-action .km-checkbox')).filter(vis);
    const box = boxes.find((el) => {
      const label = ((el.querySelector('.km-checkbox__label')?.innerText || el.innerText || '').replace(/\\s+/g, ' ')).trim();
      return label === '未聊过';
    });
    if (!box) return { found: false, checked: false };
    return {
      found: true,
      checked: box.classList.contains('km-checkbox--checked') || !!box.querySelector('input:checked'),
    };
  })()`, 15000);
}

async function ensureHideCommunicated(cdp, enabled) {
  const initial = await readHideCommunicatedState(cdp);
  if (!initial.found) {
    if (enabled) throw new Error('未找到「未聊过」筛选（过滤已聊）');
    return { found: false, requested: false, checked: false, clicked: false };
  }
  if (initial.checked === enabled) {
    return { found: true, requested: enabled, checked: initial.checked, clicked: false };
  }
  const clicked = await evaluate(cdp, `(() => {
    const vis = (e) => e && e.offsetParent !== null && e.getBoundingClientRect().height > 0;
    const boxes = Array.from(document.querySelectorAll('.search-filter-new-action .km-checkbox')).filter(vis);
    const box = boxes.find((el) => {
      const label = ((el.querySelector('.km-checkbox__label')?.innerText || el.innerText || '').replace(/\\s+/g, ' ')).trim();
      return label === '未聊过';
    });
    if (!box) return { ok: false, reason: '未找到「未聊过」筛选' };
    const input = box.querySelector('input[type="checkbox"]');
    if (input) input.click();
    else (box.querySelector('.km-checkbox__label') || box).click();
    return { ok: true };
  })()`, 15000);
  if (!clicked.ok) throw new Error(clicked.reason || '点击「未聊过」筛选失败');
  let now = initial.checked;
  for (let i = 0; i < 15; i += 1) {
    await sleep(400);
    const cur = await readHideCommunicatedState(cdp);
    if (!cur.found) break;
    now = cur.checked;
    if (now === enabled) break;
  }
  if (now !== enabled) {
    throw new Error(`「未聊过」筛选未生效（期望=${enabled ? '勾选' : '取消勾选'}）`);
  }
  await sleep(1200);
  return { found: true, requested: enabled, checked: now, clicked: true };
}

async function ensureSearchPageReady(cdp) {
  const here = await evaluate(cdp, 'location.href', { timeout: 10000, label: 'search:ensurePageReady:href' });
  if (!/\/app\/search|\/talent\/search/.test(here)) {
    await navigate(cdp, PAGES.search);
    await sleep(1800);
  }
  const ok = await waitFor(
    cdp,
    '!!(window.$store && window.$store.state && window.$store.state.search)',
    20000,
    500,
    'search:ensurePageReady:store',
  );
  if (!ok) throw new Error('智联搜索页未就绪（找不到 window.$store.state.search）；请先执行 zhaopin open search 或检查登录');
}

async function recoverSearchPage(cdp) {
  await navigate(cdp, PAGES.search);
  const ok = await waitFor(
    cdp,
    '!!(window.$store && window.$store.state && window.$store.state.search)',
    20000,
    500,
    'search:recoverReady',
  );
  if (!ok) throw new Error('智联搜索页重载后仍未就绪');
}

async function waitVisibleDialog(cdp, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const info = await evaluate(cdp, `(() => {
      const vis = (e) => e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
      const dlg = Array.from(document.querySelectorAll('.s-dialog')).find(vis);
      if (!dlg) return null;
      return { title: (dlg.innerText || '').split('\\n').map((x) => x.trim()).filter(Boolean).slice(0, 3) };
    })()`, { timeout: 5000 });
    if (info) return info;
    await sleep(250);
  }
  return null;
}

async function closeVisibleDialog(cdp) {
  await evaluate(cdp, `(() => {
    const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const vis = (e) => e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
    const dlg = Array.from(document.querySelectorAll('.s-dialog')).find(vis);
    if (!dlg) return true;
    const btn = Array.from(dlg.querySelectorAll('button')).find((b) => norm(b.innerText) === '取消' || norm(b.innerText) === '关闭');
    if (btn) { btn.click(); return true; }
    const icon = dlg.querySelector('.s-dialog__icon');
    if (icon) { icon.click(); return true; }
    return false;
  })()`, { timeout: 5000 });
  for (let i = 0; i < 12; i += 1) {
    await sleep(250);
    const still = await evaluate(cdp, `Array.from(document.querySelectorAll('.s-dialog')).some((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0)`, { timeout: 5000 });
    if (!still) return;
  }
  try {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  } catch {}
  await sleep(300);
}

async function dismissNoviceGuide(cdp) {
  const res = await evaluate(cdp, `(${zhaopinPageDismissNoviceGuide.toString()})()`, { timeout: 5000 })
    .catch((e) => ({ found: false, clicked: false, error: String((e && e.message) || e) }));
  if (res && res.clicked) await sleep(350);
  return res || { found: false, clicked: false };
}

async function jsClickAtPoint(cdp, x, y) {
  return evaluate(cdp, `(${zhaopinPageJsClickAtPoint.toString()})(${JSON.stringify({ x, y })})`, { timeout: 10000 });
}

async function openAndReadCascaderTree(cdp, { triggerExpr, expectedTitle, label }) {
  const existing = await waitVisibleDialog(cdp, 300);
  if (existing) {
    throw new Error(`页面已有弹窗（${existing.title.join(' ')}），无法自动打开「${label}」选择器；请先人工关闭弹窗。`);
  }
  const attempts = [];
  let dlg = null;
  let lastPos = null;
  for (let attempt = 0; attempt < 2 && !dlg; attempt += 1) {
    if (attempt > 0) {
      await closeVisibleDialog(cdp).catch(() => {});
      await sleep(250);
    }
    const guide = await dismissNoviceGuide(cdp);
    const found = await evaluate(cdp, `(() => {
      const vis = (e) => e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
      const el = (${triggerExpr});
      if (!el || !vis(el)) return false;
      el.scrollIntoView({ block: 'center' });
      return true;
    })()`, { timeout: 10000 });
    if (!found) throw new Error(`未找到「${label}」筛选入口`);
    await sleep(350);
    const pos = await evaluate(cdp, `(() => {
      const vis = (e) => e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
      const el = (${triggerExpr});
      if (!el || !vis(el)) return null;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })()`, { timeout: 10000 });
    if (!pos) throw new Error(`无法定位「${label}」筛选入口`);
    lastPos = pos;
    let cdpError = null;
    try {
      await clickXY(cdp, pos.x, pos.y);
    } catch (e) {
      cdpError = String((e && e.message) || e);
    }
    dlg = await waitVisibleDialog(cdp, 1800);
    if (dlg) {
      attempts.push({ attempt: attempt + 1, mode: 'cdp', x: pos.x, y: pos.y, guide, cdpError });
      break;
    }
    const js = await jsClickAtPoint(cdp, pos.x, pos.y).catch((e) => ({ ok: false, reason: String((e && e.message) || e) }));
    dlg = await waitVisibleDialog(cdp, 2600);
    attempts.push({
      attempt: attempt + 1,
      mode: dlg ? 'js-fallback' : 'failed',
      x: pos.x,
      y: pos.y,
      guide,
      cdpError,
      js,
    });
  }
  if (!dlg) {
    const diag = await evaluate(cdp, `(() => {
      const vis = (e) => e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
      const guide = Array.from(document.querySelectorAll('.novice-guide-popper')).some(vis);
      const dialogs = Array.from(document.querySelectorAll('.s-dialog')).filter(vis).length;
      const p = ${JSON.stringify(lastPos)};
      const hit = p ? document.elementFromPoint(p.x, p.y) : null;
      return {
        visibilityState: document.visibilityState,
        hasFocus: document.hasFocus(),
        guideVisible: guide,
        dialogs,
        hit: hit ? { tag: hit.tagName, className: String(hit.className || '') } : null,
      };
    })()`, { timeout: 5000 }).catch(() => null);
    const diagText = diag
      ? `visibility=${diag.visibilityState}, focus=${diag.hasFocus}, guide=${diag.guideVisible}, dialogs=${diag.dialogs}, hit=${diag.hit ? `${diag.hit.tag}.${diag.hit.className}` : 'null'}`
      : 'diagnostics=null';
    const attemptText = attempts.map((a) => `#${a.attempt}:${a.mode}${a.js && a.js.tag ? `(${a.js.tag}.${a.js.className || ''})` : ''}`).join(' ');
    throw new Error(`打开「${label}」选择弹窗失败（未出现 .s-dialog）；诊断：${diagText}；尝试：${attemptText || 'none'}`);
  }
  await sleep(900);
  let tree = null;
  for (let i = 0; i < 12; i += 1) {
    tree = await evaluate(cdp, `(${zhaopinPageExtractCascaderOptions.toString()})()`, { timeout: 30000 });
    if (tree && tree.ok && Array.isArray(tree.options) && tree.options.length > 1) break;
    await sleep(350);
  }
  if (!tree || !tree.ok) {
    await closeVisibleDialog(cdp);
    throw new Error(`读取「${label}」选项失败：${tree?.reason || '未知错误'}`);
  }
  if (expectedTitle && tree.title && tree.title.length && !tree.title.join(' ').includes(expectedTitle)) {
    await closeVisibleDialog(cdp);
    throw new Error(`打开的弹窗不是「${label}」选择器（实际标题：${tree.title.join(' ')}）`);
  }
  await closeVisibleDialog(cdp);
  return tree;
}

const CITY_TRIGGER_EXPR = `Array.from(document.querySelectorAll('.keyword-panel-city')).find((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0)`;

function selectorTriggerExpr(rootSelector, title) {
  return `(() => {
    const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const roots = Array.from(document.querySelectorAll(${JSON.stringify(rootSelector)}))
      .filter((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0);
    const root = roots.find((e) => norm(e.innerText).includes(${JSON.stringify(title)}));
    if (!root) return null;
    return root.querySelector('.talent-search-other-label') || root;
  })()`;
}

async function fetchOnlineJobsFromPage(cdp) {
  return evaluate(cdp, `(async () => {
    const el = document.querySelector('.app-job-selector');
    let cur = el && el.__vue__;
    let kp = null;
    let js = null;
    let depth = 0;
    while (cur && depth < 14) {
      const n = cur.$options && (cur.$options.name || cur.$options._componentTag);
      if (n === 'KeywordPanelJobSelector') kp = cur;
      if (n === 'JobSelector') js = cur;
      cur = cur.$parent;
      depth += 1;
    }
    if (kp && typeof kp.fetchOnlineJobs === 'function') {
      try {
        const jobs = await kp.fetchOnlineJobs();
        if (Array.isArray(jobs) && jobs.length) return jobs;
      } catch (e) {}
    }
    if (js && Array.isArray(js.jobs) && js.jobs.length) return js.jobs;
    return [];
  })()`, { timeout: 30000 });
}

function resolveJobArg(jobs, raw) {
  const input = String(raw ?? '').trim();
  if (!input || /^(不限|不限职位|全部职位)$/.test(input)) {
    return { job: null, activeJob: {}, label: null };
  }
  const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
  const key = norm(input);
  const exact = (jobs || []).filter((j) => j && (norm(j.jobNumber) === key || norm(j.jobTitle || j.jobName) === key));
  let matches = exact.length
    ? exact
    : (jobs || []).filter((j) => j && norm(j.jobTitle || j.jobName).startsWith(key));
  const map = new Map();
  for (const j of matches) {
    const num = j.jobNumber || (Array.isArray(j.jobNumbers) ? j.jobNumbers[0] : '');
    if (num && !map.has(num)) map.set(num, j);
  }
  const cands = [...map.values()];
  if (!cands.length) {
    const avail = (jobs || []).slice(0, 40).map((j) => {
      const t = j.jobTitle || j.jobName || '';
      return t ? `${t}${j.citiesStr ? `（${j.citiesStr}）` : ''}` : '';
    }).filter(Boolean);
    throw new Error(`职位列表中没有「${raw}」。可选：${avail.join(' / ')}${(jobs || []).length > 40 ? ` ...等共 ${jobs.length} 个` : ''}`);
  }
  if (cands.length > 1) {
    const lines = cands.map((j) => `${j.jobTitle || j.jobName || ''}${j.citiesStr ? `（${j.citiesStr}）` : ''}`);
    throw new Error(`职位「${raw}」匹配多个：${lines.join(' / ')}；请使用完整职位名。`);
  }
  const job = cands[0];
  const jobNumber = job.jobNumber || (Array.isArray(job.jobNumbers) ? job.jobNumbers[0] : '');
  if (!jobNumber) throw new Error(`职位「${raw}」缺少 jobNumber，无法精确选岗`);
  const title = job.jobTitle || job.jobName || input;
  return {
    job: { label: title, value: jobNumber },
    activeJob: job,
    label: `${title}${job.citiesStr ? `（${job.citiesStr}）` : ''}`,
  };
}

async function readLanguageCertificationsFromPage(cdp) {
  const read = () => evaluate(cdp, `(() => {
    const seen = new Set();
    for (const e of document.querySelectorAll('*')) {
      const v = e.__vue__;
      if (!v || seen.has(v)) continue;
      seen.add(v);
      const n = v.$options && (v.$options.name || v.$options._componentTag);
      if (n === 'Language' && Array.isArray(v.languageCertifications) && v.languageCertifications.length) {
        return JSON.parse(JSON.stringify(v.languageCertifications));
      }
    }
    return null;
  })()`, { timeout: 15000 });
  let data = await read();
  if (!data) {
    await evaluate(cdp, `(() => { try { window.$store.commit('search/setGroupBVisible', true); } catch (e) {} return true; })()`, { timeout: 5000 });
    await sleep(800);
    data = await read();
  }
  if (!data) throw new Error('未读取到智联语言能力选项');
  return data;
}

function rawIsUnlimited(raw) {
  const t = String(raw ?? '').trim();
  return !t || t === '不限' || t === '全国' || t === '全部';
}

async function buildNewSearchCondition(cdp, args) {
  const kw = args.keyword || args._[1] || '';
  if (args.edu && args.eduCustom) throw new Error('智联搜索 --edu 与 --edu-custom 只能传一个');
  if (args.page !== undefined && (!Number.isInteger(args.page) || args.page < 1)) {
    throw new Error('智联搜索 --page 必须是 >= 1 的整数');
  }
  if (args.pageSize !== undefined && ![20, 50].includes(args.pageSize)) {
    throw new Error('智联搜索 --page-size 只支持 20 或 50');
  }
  if (args.pages !== undefined && (!Number.isInteger(args.pages) || args.pages < 1 || args.pages > 50)) {
    throw new Error('智联搜索 --pages 必须是 1-50 的整数');
  }

  const filters = resolveZhaopinSearchFilters({
    edu: args.edu,
    exp: args.exp,
    expCustom: args.expCustom,
    age: args.age,
    ageCustom: args.ageCustom,
    active: args.active,
  });

  const explicitFilters = [
    args.city, args.residence, args.hukou, args.edu, args.eduCustom, args.exp, args.expCustom,
    args.age, args.ageCustom, args.active, args.gender, args.status, args.salary, args.school,
    args.jobType, args.currentJobType, args.industry, args.currentIndustry, args.language,
    args.resumeLevel, args.avatar, args.resumeLanguage, args.jobHopping, args.otherChatted,
    args.jobKw, args.orgKw, args.schoolKw, args.majorKw, args.hideCommunicated, args.hideViewed,
    args.recentWorkRelated, args.noPhone, args.sortArg,
  ].some((v) => v !== undefined && String(v).trim() !== '');
  const hasJobArg = !rawIsUnlimited(args.job);
  if (!String(kw).trim() && !hasJobArg && !explicitFilters) {
    throw new Error('智联搜索请至少提供 --keyword、--job 或一个筛选条件');
  }

  const jobRes = hasJobArg
    ? resolveJobArg(await fetchOnlineJobsFromPage(cdp), args.job)
    : { job: null, activeJob: {}, label: null };
  const hasJob = !!jobRes.job;

  let cityTreeCache = null;
  const getCityTree = async () => {
    if (!cityTreeCache) {
      const tree = await openAndReadCascaderTree(cdp, {
        triggerExpr: CITY_TRIGGER_EXPR,
        expectedTitle: '请选择人才期望城市',
        label: '期望工作地',
      });
      cityTreeCache = tree.options;
    }
    return cityTreeCache;
  };
  let expectedCityIds = [];
  if (args.city !== undefined && !rawIsUnlimited(args.city)) {
    expectedCityIds = resolveRegionTree(await getCityTree(), args.city, { maxCount: 10, includeRegionType: true });
  }
  let currentCityIds = [];
  if (args.residence !== undefined && !rawIsUnlimited(args.residence)) {
    currentCityIds = resolveRegionTree(await getCityTree(), args.residence, { maxCount: 10, includeRegionType: false });
  }
  let huKouCityIds = [];
  if (args.hukou !== undefined && !rawIsUnlimited(args.hukou)) {
    huKouCityIds = resolveRegionTree(await getCityTree(), args.hukou, { maxCount: 10, includeRegionType: false });
  }

  let jobTypeTreeCache = null;
  const getJobTypeTree = async () => {
    if (!jobTypeTreeCache) {
      const tree = await openAndReadCascaderTree(cdp, {
        triggerExpr: selectorTriggerExpr('.job-type', '期望职位'),
        expectedTitle: '请选择职位类别',
        label: '期望职位',
      });
      jobTypeTreeCache = tree.options;
    }
    return jobTypeTreeCache;
  };
  let expectedJobTypes = [];
  if (args.jobType !== undefined && !rawIsUnlimited(args.jobType)) {
    expectedJobTypes = resolveJobTypeTree(await getJobTypeTree(), args.jobType);
  }
  let currentJobTypes = [];
  if (args.currentJobType !== undefined && !rawIsUnlimited(args.currentJobType)) {
    currentJobTypes = resolveJobTypeTree(await getJobTypeTree(), args.currentJobType);
  }

  let industryTreeCache = null;
  const getIndustryTree = async () => {
    if (!industryTreeCache) {
      const tree = await openAndReadCascaderTree(cdp, {
        triggerExpr: selectorTriggerExpr('.industry', '期望行业'),
        expectedTitle: '请选择行业类别',
        label: '期望行业',
      });
      industryTreeCache = tree.options;
    }
    return industryTreeCache;
  };
  let expectedIndustries = [];
  if (args.industry !== undefined && !rawIsUnlimited(args.industry)) {
    expectedIndustries = resolveIndustryTree(await getIndustryTree(), args.industry);
  }
  let currentIndustries = [];
  if (args.currentIndustry !== undefined && !rawIsUnlimited(args.currentIndustry)) {
    currentIndustries = resolveIndustryTree(await getIndustryTree(), args.currentIndustry);
  }

  let languageSkills = [];
  if (args.language !== undefined && !rawIsUnlimited(args.language)) {
    const certs = await readLanguageCertificationsFromPage(cdp);
    languageSkills = resolveLanguageSkills(args.language, certs);
  }

  const eduState = buildEducationState(filters.edu, args.eduCustom);
  const schoolNatures = buildSchoolNaturesState(args.school);
  const workYears = buildExperienceState(filters.exp);
  const age = buildAgeState(filters.age);
  const expectedSalary = normalizeZhaopinSalaryState(args.salary);
  const activeTime = normalizeActiveState(filters.active);
  const gender = normalizeZhaopinGenderState(args.gender);
  const careerStates = normalizeZhaopinStatusState(args.status);
  const sort = normalizeZhaopinSortState(args.sortArg);
  const resumeLevels = normalizeSelectorState('resumeLevels', args.resumeLevel);
  const includingAvatar = normalizeSelectorState('includingAvatar', args.avatar);
  const resumeLanguage = normalizeSelectorState('resumeLanguage', args.resumeLanguage);
  const jobHopping = normalizeSelectorState('jobHopping', args.jobHopping);
  const otherChatted = normalizeOtherChattedState(args.otherChatted, { hasJob });
  const jobKW = String(args.jobKw ?? '').trim();
  const orgKW = String(args.orgKw ?? '').trim();
  const schoolKW = String(args.schoolKw ?? '').trim();
  const majorKW = String(args.majorKw ?? '').trim();

  const condition = buildDefaultCondition({
    expectedCityIds,
    job: jobRes.job,
    keyword: '',
    keywordTagList: String(kw).trim() ? [{ keyword: String(kw) }] : [],
    jobKW,
    orgKW,
    schoolKW,
    majorKW,
    educations: eduState,
    schoolNatures,
    workYears,
    age,
    expectedSalary,
    activeTime,
    careerStates,
    expectedJobTypes,
    expectedIndustries,
    currentJobTypes,
    currentIndustries,
    currentCityIds,
    gender,
    resumeLanguage,
    includingAvatar,
    resumeLevels,
    languageSkills,
    huKouCityIds,
    filteringChatted: !!args.hideCommunicated,
    filteringRead: !!args.hideViewed,
    filteringDownloaded: !!args.noPhone,
    sort,
    pageNo: args.page || 1,
    pageSize: args.pageSize || 20,
    filteringOtherChattedType: otherChatted.value,
    matchLatestWorkExperience: !!args.recentWorkRelated,
    jobHopping,
  });

  const expPreset = filters.exp.mode === 'preset' ? filters.exp.value : '';
  const expCustom = filters.exp.mode === 'custom' ? filters.exp.value : '';
  const agePreset = filters.age.mode === 'preset' ? filters.age.value : '';
  const ageCustom = filters.age.mode === 'custom' ? filters.age.value : '';
  const effective = {
    keyword: String(kw),
    job: jobRes.label,
    city: expectedCityIds.length ? expectedCityIds.map((x) => x.label).join(',') : (rawIsUnlimited(args.city) ? null : null),
    cityValues: expectedCityIds.map((x) => x.value),
    active: filters.active,
    edu: filters.edu || null,
    eduCustom: args.eduCustom || null,
    hideCommunicated: !!args.hideCommunicated,
    hideViewed: !!args.hideViewed,
    recentWorkRelated: !!args.recentWorkRelated,
    noPhone: !!args.noPhone,
    exp: expPreset || null,
    age: agePreset || null,
    school: args.school || null,
    expCustom: expCustom || null,
    ageCustom: ageCustom || null,
    gender: condition.gender?.label || null,
    status: condition.careerStates.map((x) => x.label),
    statusScope: describeZhaopinStatusScope(condition.careerStates),
    salary: args.salary || null,
    residence: condition.currentCityIds.map((x) => x.label).join(',') || null,
    hukou: condition.huKouCityIds.map((x) => x.label).join(',') || null,
    jobType: condition.expectedJobTypes.map((x) => x.label),
    currentJobType: condition.currentJobTypes.map((x) => x.label),
    industry: condition.expectedIndustries.map((x) => x.label),
    currentIndustry: condition.currentIndustries.map((x) => x.label),
    language: condition.languageSkills.map((x) => x.label),
    resumeLevel: condition.resumeLevels?.label || null,
    avatar: condition.includingAvatar ? condition.includingAvatar.label : null,
    resumeLanguage: condition.resumeLanguage?.label || null,
    jobHopping: condition.jobHopping?.label || null,
    otherChatted: otherChatted.label === '不限' ? null : otherChatted.label,
    advanced: {
      jobKW: jobKW || null,
      orgKW: orgKW || null,
      schoolKW: schoolKW || null,
      majorKW: majorKW || null,
    },
    sort: condition.sort.label,
    pageNo: condition.pageNo,
    pageSize: condition.pageSize,
    pages: args.pages || 1,
  };
  return { condition, activeJob: jobRes.activeJob, effective };
}

async function scanCurrentPage(cdp, args) {
  const result = await evaluate(
    cdp,
    `(${pageScan.toString()})(${JSON.stringify({ limit: args.limit || 200 })})`,
    { timeout: 45000, label: 'search:scanPage' },
  );
  result.items = enrichItems(result.items);
  return result;
}

function buildPageInfo(res, pageNo, pageSize) {
  const platformTotal = Number(res.total) || 0;
  const foundTotal = Number(res.foundTotal) || 0;
  const totalPages = platformTotal > 0 ? Math.ceil(platformTotal / pageSize) : 0;
  const hasMore = totalPages > 0 ? pageNo < totalPages : (Number(res.listCount) || 0) >= pageSize;
  return { platformTotal, foundTotal, totalPages, hasMore };
}

async function collectExtraPages(cdp, args, firstRes, firstScan, startPage, pageSize, targetPages) {
  const items = [];
  const seen = new Set();
  let pagesFetched = 0;
  let curRes = firstRes;
  let curPage = startPage;
  let stopReason = 'current-page';
  const append = (scan, page) => {
    pagesFetched += 1;
    for (const it of scan.items || []) {
      const key = it.candidateId || it.candidateKey || `${it.name}|${it.job}|${it.company}`;
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      const copy = { ...it, sourcePage: page };
      copy.index = items.length;
      items.push(copy);
    }
  };
  append(firstScan, startPage);
  let info = buildPageInfo(curRes, startPage, pageSize);
  while (pagesFetched < targetPages && info.hasMore) {
    const nextPage = curPage + 1;
    await paceAcquire('search');
    const r = await evaluate(
      cdp,
      `(${zhaopinPageGotoPage.toString()})(${JSON.stringify({ pageNo: nextPage, pageSize, timeoutMs: 30000 })})`,
      { timeout: 40000, label: 'search:gotoPage' },
    );
    if (!r || !r.ok) throw new Error(r?.reason || `翻到第 ${nextPage} 页失败`);
    const scan = await scanCurrentPage(cdp, args);
    if (!scan.items || !scan.items.length) {
      stopReason = 'end';
      curRes = r;
      curPage = nextPage;
      break;
    }
    append(scan, nextPage);
    curRes = r;
    curPage = nextPage;
    info = buildPageInfo(curRes, curPage, pageSize);
  }
  if (!stopReason || stopReason === 'current-page') {
    stopReason = pagesFetched >= targetPages && info.hasMore ? 'limit' : 'end';
  }
  const merged = { ...firstScan, items };
  merged.diagnostics = { ...(firstScan.diagnostics || {}), multiPage: { pagesFetched, stopReason } };
  return {
    result: merged,
    pagesFetched,
    stopReason,
    lastRes: curRes,
    finalPage: curPage,
    pageInfo: info,
  };
}

async function startSearchRequestCapture(cdp) {
  const bodies = [];
  cdp.on('Network.requestWillBeSent', (p) => {
    try {
      if (
        p &&
        p.request &&
        typeof p.request.url === 'string' &&
        p.request.url.includes('/api/talent/search/list') &&
        p.request.method === 'POST' &&
        p.request.postData
      ) {
        bodies.push(p.request.postData);
      }
    } catch {}
  });
  try { await cdp.send('Network.enable'); } catch {}
  return bodies;
}

function lastCapturedJson(bodies) {
  if (!bodies || !bodies.length) return null;
  try { return JSON.parse(bodies[bodies.length - 1]); } catch { return null; }
}

async function cmdNext(args) {
  if (args.page !== undefined && (!Number.isInteger(args.page) || args.page < 1)) {
    throw new Error('智联 next --page 必须是 >= 1 的整数');
  }
  if (args.pageSize !== undefined && ![20, 50].includes(args.pageSize)) {
    throw new Error('智联 next --page-size 只支持 20 或 50');
  }
  if (args.pages !== undefined && (!Number.isInteger(args.pages) || args.pages < 1 || args.pages > 50)) {
    throw new Error('智联 next --pages 必须是 1-50 的整数');
  }
  const { cdp } = await connectCurrent(args);
  try {
    await ensureSearchPageReady(cdp);
    const requestBodies = await startSearchRequestCapture(cdp);
    const info = await evaluate(cdp, `(${zhaopinPageReadSearchInfo.toString()})()`, { timeout: 15000 });
    if (!info || !info.condition) throw new Error('未读取到当前智联搜索条件；请先运行 zhaopin search');
    const currentCond = info.condition;
    const currentPageNo = Number(currentCond.pageNo) || 1;
    const nextPage = args.page !== undefined ? args.page : currentPageNo + 1;
    const pageSize = args.pageSize || Number(currentCond.pageSize) || 20;
    if (args.hideCommunicated && !currentCond.filteringChatted) {
      throw new Error('「未聊过」筛选未保持勾选；请重新运行 zhaopin search ... --hide-communicated');
    }
    const patch = {};
    if (args.city !== undefined) {
      if (rawIsUnlimited(args.city)) {
        patch.expectedCityIds = [];
      } else {
        const tree = await openAndReadCascaderTree(cdp, {
          triggerExpr: CITY_TRIGGER_EXPR,
          expectedTitle: '请选择人才期望城市',
          label: '期望工作地',
        });
        patch.expectedCityIds = resolveRegionTree(tree.options, args.city, { maxCount: 10, includeRegionType: true });
      }
    }
    await paceAcquire('next');
    const r = await evaluate(
      cdp,
      `(${zhaopinPageGotoPage.toString()})(${JSON.stringify({ pageNo: nextPage, pageSize, patch, timeoutMs: 30000 })})`,
      { timeout: 40000, label: 'search:gotoPage' },
    );
    if (!r || !r.ok) throw new Error(r?.reason || '翻页失败');
    const expectedCondition = {
      ...currentCond,
      ...patch,
      pageNo: nextPage,
      pageSize,
    };
    const requestPayload = lastCapturedJson(requestBodies);
    const mismatches = describeVueEchoMismatches(expectedCondition, requestPayload || r.payload);
    if (mismatches.length) {
      throw new Error(`智联搜索请求参数未按预期生效：${mismatches.join('；')}；停止翻页。`);
    }
    const firstScan = await scanCurrentPage(cdp, args);
    let result;
    let pagesFetched = 1;
    let stopReason = 'current-page';
    let finalPage = nextPage;
    let lastRes = r;
    let pageInfo = buildPageInfo(r, nextPage, pageSize);
    if (args.pages && args.pages > 1) {
      const collected = await collectExtraPages(cdp, args, r, firstScan, nextPage, pageSize, args.pages);
      result = collected.result;
      pagesFetched = collected.pagesFetched;
      stopReason = collected.stopReason;
      finalPage = collected.finalPage;
      lastRes = collected.lastRes;
      pageInfo = collected.pageInfo;
    } else {
      result = firstScan;
    }
    const cityInfo = args.city !== undefined
      ? {
          mode: 'platform_expected_city',
          city: args.city,
          values: (expectedCondition.expectedCityIds || []).map((x) => x.value),
        }
      : null;
    const hideState = args.hideCommunicated
      ? { found: true, requested: true, checked: true, clicked: false, mode: 'vue' }
      : { found: true, requested: false, checked: !!expectedCondition.filteringChatted, clicked: false, mode: 'vue' };
    result.diagnostics = {
      ...(result.diagnostics || {}),
      cityFilter: cityInfo,
      hideCommunicated: hideState,
      requestEcho: requestPayload || lastRes.payload || null,
    };
    if (args.out) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(result, null, 2), 'utf8');
      console.error(`已写入 ${args.out}`);
    }
    const meta = {
      total: result.items.length,
      hasMore: pageInfo.hasMore,
      stopReason,
      pageLabel: String(nextPage),
      pageNo: finalPage,
      startPage: nextPage,
      pageSize,
      platformTotal: pageInfo.platformTotal,
      foundTotal: pageInfo.foundTotal,
      totalPages: pageInfo.totalPages,
      pagesFetched,
      diagnostics: result.diagnostics,
      note: args.pages && args.pages > 1
        ? '跨页采集结果按 candidateId/candidateKey 去重；跨页合并后的 index 不能直接用于 click/greet（需按当前页重新 scan）'
        : undefined,
    };
    if (args.json || args.envelope) emitJson(args, 'next', result, meta);
    else {
      console.log(`已翻页（第 ${nextPage} 页），当前卡片 ${result.items.length} 张${args.pages && args.pages > 1 ? `（共采集 ${pagesFetched} 页）` : ''}`);
      for (const it of result.items) console.log(`#${it.index} ${it.name} ${it.age ?? ''} ${it.edu} ${it.title || ''}`);
    }
  } finally {
    cdp.close();
  }
}

function preflightSearchArgs(args) {
  const kw = args.keyword || args._[1] || '';
  const jobInput = String(args.job ?? '').trim();
  const hasJobArg = !rawIsUnlimited(jobInput);
  const explicitFilters = [
    args.city, args.residence, args.hukou, args.edu, args.eduCustom, args.exp, args.expCustom,
    args.age, args.ageCustom, args.active, args.gender, args.status, args.salary, args.school,
    args.jobType, args.currentJobType, args.industry, args.currentIndustry, args.language,
    args.resumeLevel, args.avatar, args.resumeLanguage, args.jobHopping, args.otherChatted,
    args.jobKw, args.orgKw, args.schoolKw, args.majorKw, args.hideCommunicated, args.hideViewed,
    args.recentWorkRelated, args.noPhone, args.sortArg,
  ].some((v) => v !== undefined && String(v).trim() !== '');
  if (!String(kw).trim() && !hasJobArg && !explicitFilters) {
    throw new Error('用法: zhaopin search 需要 --keyword、--job 或至少一个筛选条件');
  }
  if (args.page !== undefined && (!Number.isInteger(args.page) || args.page < 1)) {
    throw new Error('参数：智联搜索 --page 必须是 >= 1 的整数');
  }
  if (args.pageSize !== undefined && ![20, 50].includes(args.pageSize)) {
    throw new Error('参数：智联搜索 --page-size 只支持 20 或 50');
  }
  if (args.pages !== undefined && (!Number.isInteger(args.pages) || args.pages < 1 || args.pages > 50)) {
    throw new Error('参数：智联搜索 --pages 必须是 1-50 的整数');
  }
  if (args.edu && args.eduCustom) throw new Error('参数：智联搜索 --edu 与 --edu-custom 只能传一个');
  try {
    const filters = resolveZhaopinSearchFilters({
      edu: args.edu,
      exp: args.exp,
      expCustom: args.expCustom,
      age: args.age,
      ageCustom: args.ageCustom,
      active: args.active,
    });
    buildEducationState(filters.edu, args.eduCustom);
    buildSchoolNaturesState(args.school);
    buildExperienceState(filters.exp);
    buildAgeState(filters.age);
    normalizeZhaopinSalaryState(args.salary);
    normalizeZhaopinGenderState(args.gender);
    normalizeZhaopinStatusState(args.status);
    normalizeZhaopinSortState(args.sortArg);
    normalizeSelectorState('resumeLevels', args.resumeLevel);
    normalizeSelectorState('includingAvatar', args.avatar);
    normalizeSelectorState('resumeLanguage', args.resumeLanguage);
    normalizeSelectorState('jobHopping', args.jobHopping);
    normalizeOtherChattedState(args.otherChatted, { hasJob: hasJobArg });
    normalizeActiveState(filters.active);
  } catch (e) {
    const msg = String(e && e.message || e);
    throw new Error(msg.startsWith('参数：') ? msg : `参数：${msg}`);
  }
}

async function runSearchOnce(cdp, args, attempt = 0) {
  await paceAcquire('search');
  await ensureSearchPageReady(cdp);
  const requestBodies = await startSearchRequestCapture(cdp);
  const built = await buildNewSearchCondition(cdp, args);
  const { condition, activeJob, effective } = built;
  const r = await evaluate(
    cdp,
    `(${zhaopinPageApplySearch.toString()})(${JSON.stringify({ condition, activeJob, timeoutMs: 30000 })})`,
    { timeout: 40000, label: 'search:applyVueState' },
  );
  if (!r || !r.ok) throw new Error(r?.reason || '智联搜索失败');
  const requestPayload = lastCapturedJson(requestBodies);
  const mismatches = describeVueEchoMismatches(condition, requestPayload || r.payload);
  if (mismatches.length) {
    throw new Error(`智联搜索请求参数未按预期生效：${mismatches.join('；')}；停止搜索。`);
  }
  const firstScan = await scanCurrentPage(cdp, args);
  const pageSize = condition.pageSize;
  const startPage = condition.pageNo;
  let result;
  let pagesFetched = 1;
  let stopReason = 'current-page';
  let finalPage = startPage;
  let lastRes = r;
  let pageInfo = buildPageInfo(r, startPage, pageSize);
  if (args.pages && args.pages > 1) {
    const collected = await collectExtraPages(cdp, args, r, firstScan, startPage, pageSize, args.pages);
    result = collected.result;
    pagesFetched = collected.pagesFetched;
    stopReason = collected.stopReason;
    finalPage = collected.finalPage;
    lastRes = collected.lastRes;
    pageInfo = collected.pageInfo;
  } else {
    result = firstScan;
  }
  const applied = [];
  if (condition.keywordTagList && condition.keywordTagList.length) applied.push('keyword');
  if (condition.job) applied.push('job');
  if (condition.expectedCityIds.length) applied.push('city');
  if (condition.currentCityIds.length) applied.push('residence');
  if (condition.huKouCityIds.length) applied.push('hukou');
  if (condition.educations) applied.push('edu');
  if (condition.schoolNatures.length) applied.push('school');
  if (condition.workYears.length) applied.push('exp');
  if (condition.age.length) applied.push('age');
  if (condition.expectedSalary.length) applied.push('salary');
  if (condition.activeTime) applied.push('active');
  if (condition.gender) applied.push('gender');
  if (condition.careerStates.length) applied.push('status');
  if (condition.expectedJobTypes.length) applied.push('job-type');
  if (condition.currentJobTypes.length) applied.push('current-job-type');
  if (condition.expectedIndustries.length) applied.push('industry');
  if (condition.currentIndustries.length) applied.push('current-industry');
  if (condition.languageSkills.length) applied.push('language');
  if (condition.resumeLevels) applied.push('resume-level');
  if (condition.includingAvatar !== null && condition.includingAvatar !== undefined) applied.push('avatar');
  if (condition.resumeLanguage) applied.push('resume-language');
  if (condition.jobHopping) applied.push('job-hopping');
  if (condition.jobKW || condition.orgKW || condition.schoolKW || condition.majorKW) applied.push('advanced');
  if (condition.filteringChatted) applied.push('hide-communicated');
  if (condition.filteringRead) applied.push('hide-viewed');
  if (condition.matchLatestWorkExperience) applied.push('recent-work-related');
  if (condition.filteringDownloaded) applied.push('no-phone');
  if (condition.filteringOtherChattedType !== 'DONT_FILTER') applied.push('other-chatted');
  if (condition.sort && condition.sort.value !== 'COMPLEX') applied.push('sort');

  const cityInfo = condition.expectedCityIds.length
    ? {
        mode: 'platform_expected_city',
        city: effective.city,
        values: condition.expectedCityIds.map((x) => x.value),
      }
    : null;
  const hideState = {
    found: true,
    requested: !!args.hideCommunicated,
    checked: !!condition.filteringChatted,
    clicked: false,
    mode: 'vue',
  };
  result.diagnostics = {
    ...(result.diagnostics || {}),
    cityFilter: cityInfo,
    hideCommunicated: hideState,
    requestEcho: requestPayload || lastRes.payload || null,
    multiPage: args.pages && args.pages > 1 ? { pagesFetched, stopReason } : null,
  };
  if (attempt > 0) {
    result.diagnostics.timeoutRecovery = { recovered: true, attempt: attempt + 1 };
  }
  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(args.out, JSON.stringify(result, null, 2), 'utf8');
    console.error(`已写入 ${args.out}`);
  }
  const meta = {
    total: result.items.length,
    hasMore: pageInfo.hasMore,
    stopReason,
    pageNo: finalPage,
    startPage,
    pageSize,
    platformTotal: pageInfo.platformTotal,
    foundTotal: pageInfo.foundTotal,
    totalPages: pageInfo.totalPages,
    pagesFetched,
    effective,
    applied,
    requested: applied,
    diagnostics: result.diagnostics,
    note: args.pages && args.pages > 1
      ? '跨页采集结果按 candidateId/candidateKey 去重；跨页合并后的 index 不能直接用于 click/greet（需按当前页重新 scan）'
      : undefined,
  };
  if (args.json || args.envelope) {
    emitJson(args, 'search', result, meta);
  } else {
    const kw = args.keyword || args._[1] || '';
    console.log(`搜索「${kw}」：${result.items.length} 张卡片${args.pages && args.pages > 1 ? `（共采集 ${pagesFetched} 页）` : ''}`);
    for (const it of result.items) console.log(`#${it.index} ${it.name} ${it.age ?? ''} ${it.edu} ${it.title || ''}`);
  }
}

async function cmdSearch(args) {
  preflightSearchArgs(args);
  const { cdp } = await connectCurrent(args);
  try {
    let firstTimeout = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await runSearchOnce(cdp, args, attempt);
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (attempt === 0 && isSearchTimeoutMessage(msg)) {
          firstTimeout = msg;
          try {
            await recoverSearchPage(cdp);
          } catch (re) {
            throw new Error(`搜索超时后自动重开搜索页失败：${String((re && re.message) || re)}；首次错误：${firstTimeout}`);
          }
          continue;
        }
        if (attempt > 0 && firstTimeout) {
          throw new Error(`${msg}；首次超时后已自动重开搜索页重试 1 次仍失败（首次错误：${firstTimeout}）`);
        }
        throw e;
      }
    }
  } finally {
    cdp.close();
  }
}

async function detailOnce(args, index) {
  const { cdp } = await connectCurrent(args);
  let summary = null;
  try {
    const r = await evaluate(cdp, `(${pageOpenDetail.toString()})(${index})`, { timeout: 90000 });
    if (!r?.found) throw new Error(r?.reason || '无法定位卡片');
    if (args.name && (!r.name || !r.name.includes(args.name))) {
      throw new Error(`身份不匹配：第 ${index} 张卡是「${r.name || '未识别到姓名'}」，不是「${args.name}」。已停止。`);
    }
    if (args.out && !args.saveResume) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(r, null, 2));
    }
    summary = {
      index,
      name: r.name,
      opened: r.opened,
      via: r.via,
      tried: r.tried || null,
      chars: (r.text || '').length,
      out: args.saveResume ? null : (args.out || null),
      text: (r.text || '').slice(0, 1500),
    };

    if (args.greet) {
      const g = await evaluate(cdp, `(${pageDetailGreet.toString()})()`, { timeout: 30000 });
      summary.greet = g;
      if (!g?.clicked) {
        throw new Error(`打招呼未执行：${g?.reason || (g?.alreadyConnected ? '详情显示已沟通' : '未找到「打招呼」按钮')}`);
      }
      if (!g.verified) {
        throw new Error(`已点击「打招呼」但页面未出现成功信号，记为未确认，不重复点击。after=${g.text || ''}`);
      }
    }

    if (args.saveResume) {
      const clickSave = await evaluate(cdp, `(${pageDetailClickSave.toString()})()`, { timeout: 15000 });
      if (!clickSave?.found) throw new Error(clickSave?.reason || '详情弹层未打开');
      if (!clickSave.clicked) throw new Error(clickSave.reason || '详情弹层里没有「存至本地」');
      const saved = await saveResumeModalToFile(cdp, {
        out: args.out,
        name: r.name || args.name || '',
        timeout: args.timeout,
      });
      summary.resume = saved;
    }

    if (args.close) {
      summary.close = await evaluate(cdp, `(${pageCloseDetail.toString()})()`, { timeout: 10000 });
    }

    return summary;
  } catch (e) {
    if (summary) e.summary = summary;
    throw e;
  } finally {
    cdp.close();
  }
}

async function cmdDetail(args) {
  // 批量只读：--indices 0,2,5 --confirm（每个序号单独本地节流）
  if (args.indices !== undefined) {
    if (args.index !== undefined) {
      throw new Error('用法: --indices 不能与 --index 同时使用');
    }
    if (args.greet || args.saveResume || args.out || args.close || args.name) {
      throw new Error('用法: detail --indices 批量只读，不能与 --greet / --save-resume / --out / --close / --name 同时使用');
    }
    const indices = parseDetailIndices(args.indices);
    if (!args.confirm) {
      console.log(JSON.stringify({
        dryRun: true,
        indices,
        count: indices.length,
        next: '核对序号后加 --confirm 才会依次打开详情（每个序号本地节流 20–35s）',
      }, null, 2));
      return;
    }
    const { results, paceStopped } = await runDetailBatch({
      indices,
      pace: () => paceAcquire('detail'),
      openOne: (index) => detailOnce(args, index),
      isFatal: (message) => {
        const code = exitCodeForError(message);
        return code === 3 || code === 4;
      },
    });
    if (args.envelope) {
      emitJson(args, 'detail', results, {
        partial: Boolean(paceStopped),
        ...(paceStopped ? { stopped: paceStopped } : {}),
      });
    } else {
      console.log(JSON.stringify({
        results,
        ...(paceStopped ? { stopped: paceStopped } : {}),
      }, null, 2));
    }
    if (paceStopped) process.exitCode = 8;
    return;
  }

  if (!Number.isInteger(args.index) || args.index < 0) {
    throw new Error('必须提供 --index <序号>（来自同一次 scan 的 # 列）');
  }
  const writeActions = Boolean(args.greet || args.saveResume);
  if (!args.confirm) {
    console.log(JSON.stringify({
      dryRun: true,
      index: args.index,
      name: args.name || null,
      greet: Boolean(args.greet),
      saveResume: Boolean(args.saveResume),
      resumeOut: args.saveResume ? (args.out || null) : null,
      next: `核对姓名后加 --confirm 才会打开详情${writeActions ? '并执行选定动作' : ''}`,
    }, null, 2));
    return;
  }
  if (writeActions && !args.name) {
    throw new Error('带 --greet 或 --save-resume 时必须提供 --name <姓名片段> 核对身份');
  }
  if (args.saveResume && !args.out) {
    throw new Error('--save-resume 必须同时提供 --out <path.pdf>');
  }
  await paceAcquire('detail');
  try {
    const summary = await detailOnce(args, args.index);
    console.log(JSON.stringify(summary, null, 2));
  } catch (e) {
    if (e && e.summary) {
      console.log(JSON.stringify({ ...e.summary, ok: false, error: String((e && e.message) || e) }, null, 2));
    }
    throw e;
  }
}

async function cmdEval(args) {
  if (!args.expr) throw new Error('用法: zhaopin eval --expr "<js>" --confirm');
  if (!args.confirm) {
    throw new Error(
      'eval 可以执行任意页面脚本。确认表达式只读后加 --confirm；写动作请走 greet/click。',
    );
  }
  const { cdp } = await connectCurrent(args);
  try {
    const value = await evaluate(cdp, args.expr, args.timeout || 30000);
    console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  } finally {
    cdp.close();
  }
}

async function cmdDoctor(args) {
  const checks = [];
  const ok = (name, detail) => checks.push({ name, ok: true, detail });
  const bad = (name, detail) => checks.push({ name, ok: false, detail });

  const major = Number(process.versions.node.split('.')[0]);
  major >= 22 ? ok('Node.js', process.version) : bad('Node.js', `${process.version}，需要 >= 22`);

  const chrome = findChrome();
  chrome ? ok('Chrome/Edge', chrome) : bad('Chrome/Edge', '未找到');

  let browser = null;
  try {
    browser = await ensureBrowser({ open: false });
    ok('CDP', `已连接 127.0.0.1:${PORT}`);
  } catch (e) {
    bad('CDP', e.message);
  }

  if (browser) {
    const pages = await listPages();
    const page = pages.find((p) => /zhaopin\.com/.test(p.url || ''));
    if (!page) {
      bad('智联页面', '没有打开的智联页面；运行 `zhaopin login`');
    } else {
      ok('智联页面', page.url);
      const cdp = await connectPage(page);
      try {
        const state = await evaluate(
          cdp,
          `({
            url: location.href,
            loginWall: /passport\\.zhaopin\\.com/.test(location.href) || /扫码登录|验证码登录|密码登录/.test(document.body.innerText || ''),
            iframes: Array.from(document.querySelectorAll('iframe')).map(f => ({name:f.name,id:f.id})),
            bodyLength: (document.body.innerText || '').length
          })`,
        );
        state.loginWall
          ? bad('登录态', '被重定向到登录页，需人工扫码')
          : ok('登录态', '未检测到登录墙');
        ok('页面结构', `bodyText=${state.bodyLength}, iframes=${state.iframes.length}`);
        if (state.iframes.length) {
          ok('iframe', JSON.stringify(state.iframes));
        }
      } catch (e) {
        bad('页面读取', e.message);
      } finally {
        cdp.close();
      }
    }
  }

  const width = Math.max(...checks.map((c) => c.name.length)) + 2;
  for (const c of checks) {
    console.log(`${c.ok ? '✓' : '✗'} ${c.name.padEnd(width)} ${c.detail}`);
  }
  const failures = checks.filter((c) => !c.ok);
  if (failures.length) {
    console.log(`\n${failures.length} 项需要处理。`);
    process.exitCode = 1;
  } else {
    console.log('\n环境正常。可以运行 `zhaopin open recommend` 和 `zhaopin scan`。');
  }
}

async function cmdStop() {
  try {
    const v = await versionInfo();
    const cdp = await Cdp.open(v.webSocketDebuggerUrl);
    await cdp.send('Browser.close').catch(() => {});
    cdp.close();
    console.log('已请求关闭浏览器。');
  } catch {
    console.log('没有发现本工具启动的浏览器（或已关闭）。');
  }
}

/* ------------------------------------------------------------------ */
/* IM（聊天页）：只读闭环                                                */
/* 读会话列表 / 未读角标 / 打开会话 / 读正文与右侧简历                       */
/* 注意：智联同样是“打开即已读”（实测 1 → 0），不做全量打开。                */
/* ------------------------------------------------------------------ */

const IM_ROWS = `[...document.querySelectorAll('div[role="listitem"]')].filter((e) => e.querySelector('.im-session-item'))`;

async function ensureImPage(cdp) {
  const here = await evaluate(cdp, 'location.href', 10000);
  if (!/\/app\/im|\/im\//.test(here)) {
    await navigate(cdp, PAGES.im);
    await sleep(2200);
  }
  await waitFor(cdp, `!!document.querySelector('.im-session-item')`, 20000, 500);
}

async function imState(cdp) {
  return await evaluate(cdp, `(() => {
    const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const extractStableId = (root) => {
      const attrs = [
        'data-resume-id', 'data-resumeid',
        'data-talent-id', 'data-talentid',
        'data-candidate-id', 'data-candidateid',
        'data-user-id', 'data-userid',
        'data-geek-id', 'data-geekid',
      ];
      const nodes = [root, ...root.querySelectorAll('*')];
      for (const node of nodes) {
        if (!node || !node.getAttribute) continue;
        for (const a of attrs) {
          const v = (node.getAttribute(a) || '').trim();
          if (v) return { id: v, source: a };
        }
      }
      for (const node of nodes) {
        if (!node || !node.getAttribute) continue;
        for (const a of ['href', 'data-href', 'data-url']) {
          const url = node.getAttribute(a) || '';
          if (!url) continue;
          const m = url.match(/[?&#](?:resumeId|resume_id|talentId|talent_id|candidateId|candidate_id)=([^&#]+)/i)
            || url.match(/\\/(?:resume|talent|candidate)\\/([A-Za-z0-9_-]{6,})/i);
          if (m) {
            let v = m[1];
            try { v = decodeURIComponent(v); } catch {}
            return { id: v, source: 'url:' + a };
          }
        }
      }
      for (const node of nodes) {
        let v = node && node.__vue__;
        for (let i = 0; v && i < 3; i++, v = v.$parent) {
          const props = v.$props || {};
          for (const holder of ['source', 'candidate', 'session', 'item', 'resume']) {
            const src = props[holder];
            if (!src || typeof src !== 'object') continue;
            const pairs = [
              ['resumeNumber', src.resumeNumber],
              ['resumeId', src.resumeId],
              ['candidateId', src.candidateId],
              ['talentId', src.talentId],
              ['userId', src.userId],
              ['typeUserId', src.typeUserId],
              ['userMasterId', src.userMasterId],
              ['peerPartnerId', src.peerPartnerId],
              ['sessionId', src.sessionId],
            ];
            for (const [key, val] of pairs) {
              if (val === undefined || val === null) continue;
              const s = String(val).trim();
              if (!s || s === 'null' || s === 'undefined') continue;
              return { id: s, source: 'vue:' + holder + '.' + key };
            }
          }
        }
      }
      return { id: null, source: null };
    };
    const candidateKey = (sid, name, job) => {
      if (sid && sid.id) return 'zhaopin:' + sid.id;
      const parts = [name, job].map((x) => String(x || '').replace(/\\s+/g, ' ').trim());
      return 'zhaopin:weak:' + parts.join('|');
    };
    const rows = ${IM_ROWS}.map((r, i) => {
      const b = r.querySelector('.km-badge__item');
      const vis = b && getComputedStyle(b).display !== 'none';
      const unread = vis ? (Number((n(b.innerText).match(/\\d+/) || [])[0]) || 0) : 0;
      const weakeningEl = r.querySelector('.im-session-item__unread--weakening')
        || (b && b.closest('.im-session-item__unread--weakening'))
        || (b && b.classList.contains('im-session-item__unread--weakening') ? b : null);
      const isWeakening = unread > 0 && !!weakeningEl;
      const name = n((r.querySelector('.im-session-item__name-title') || {}).innerText || '');
      const job = n((r.querySelector('.im-session-item-subtitle__suffix') || {}).innerText || '');
      const sid = extractStableId(r);
      return {
        index: i,
        candidateId: sid.id,
        candidateKey: candidateKey(sid, name, job),
        idQuality: sid.id ? 'strong' : 'weak',
        idSource: sid.source,
        name,
        job,
        msg: n((r.querySelector('.im-session-item__msg') || {}).innerText || ''),
        time: n((r.querySelector('.im-session-item__time') || {}).innerText || ''),
        unread,
        unreadState: unread > 0 ? (isWeakening ? 'weakening' : 'active') : 'none',
        isWeakening,
      };
    });
    const unreadRows = rows.filter((r) => r.unread > 0);
    return {
      rows: rows.length,
      unreadRows: unreadRows.length,
      unreadTotal: unreadRows.reduce((s, r) => s + r.unread, 0),
      items: rows,
      firstUnread: unreadRows[0] || null,
    };
  })()`, 20000);
}

/** 虚拟列表按索引跳转（不逐屏滚）；页面没有该 API 时返回 false */
async function jumpImVirtualListToIndex(cdp, index) {
  const idx = Number(index);
  if (!Number.isInteger(idx) || idx < 0) return false;
  const ok = await evaluate(cdp, `(() => {
    const el = document.querySelector('.im-session-list__virtual');
    if (!el) return false;
    const vm = el.__vue__ || (el.firstElementChild && el.firstElementChild.__vue__);
    if (!vm || typeof vm.scrollToIndex !== 'function') return false;
    try { vm.scrollToIndex(${idx}); return true; } catch (e) { return false; }
  })()`, 10000).catch(() => false);
  if (!ok) return false;
  await sleep(450);
  return true;
}

/**
 * 按 candidateId（稳定 ID，优先）或姓名定位会话。
 * 1) 当前可见 DOM；2) virtual-list dataSources 拿索引 → scrollToIndex 直跳；3) 回退逐屏滚动。
 */
async function findImTarget(cdp, { name = '', candidateId = '' } = {}, { maxScrolls = 120 } = {}) {
  const pick = (rows) => matchImRows(rows, { name, candidateId });
  const hasId = !!(candidateId && String(candidateId).trim());
  const hasName = !!(name && String(name).trim());
  if (!hasId && !hasName) return { target: null, matches: [], scrolls: 0, mode: 'empty' };

  let st = await imState(cdp);
  let matches = pick(st.items);
  if (matches.length) return { target: matches[0], matches, scrolls: 0, mode: 'dom' };

  // virtual-list dataSources 里有完整已加载列表 → 直接按索引跳
  const virt = await readImVirtualList(cdp).catch(() => null);
  if (virt && virt.found && (virt.items || []).length) {
    const vMatches = pick(virt.items);
    if (vMatches.length) {
      const idx = Number(vMatches[0].index);
      if (Number.isInteger(idx) && idx >= 0 && await jumpImVirtualListToIndex(cdp, idx)) {
        st = await imState(cdp);
        matches = pick(st.items);
        if (matches.length) return { target: matches[0], matches, scrolls: 1, mode: 'virtual-jump' };
      }
    }
  }

  // 回退：从顶逐屏滚动（dataSources 不可用或目标尚未加载时）
  await setImScrollTop(cdp, 0);
  await sleep(450);
  for (let scroll = 0; scroll < maxScrolls; scroll += 1) {
    st = await imState(cdp);
    matches = pick(st.items);
    if (matches.length) return { target: matches[0], matches, scrolls: scroll, mode: 'scroll' };
    const ss = await readImScrollState(cdp);
    if (!ss) throw new Error('未找到智联聊天列表滚动容器');
    if (ss.atBottom) {
      await sleep(500);
      st = await imState(cdp);
      matches = pick(st.items);
      if (matches.length) return { target: matches[0], matches, scrolls: scroll, mode: 'scroll' };
      break;
    }
    const before = await readImDomSignature(cdp);
    const step = Math.max(100, Math.floor(ss.clientHeight * 0.7));
    await scrollImBy(cdp, step);
    await waitImDomSettled(cdp, before, 1200);
  }
  return { target: null, matches: [], scrolls: maxScrolls, mode: 'scroll' };
}

async function imClickRow(cdp, index, expectedName = '') {
  const pos = await evaluate(cdp, `(() => {
    const r = ${IM_ROWS}[${index}];
    if (!r) return null;
    r.scrollIntoView({ block: 'center' });
    const b = r.getBoundingClientRect();
    return { x: Math.round(b.left + 120), y: Math.round(b.top + Math.min(b.height / 2, 20)) };
  })()`, 10000);
  if (!pos) return { ok: false };
  const domClicked = await evaluate(cdp, `(() => {
    const r = ${IM_ROWS}[${index}];
    if (!r) return false;
    const item = r.querySelector('.im-session-item') || r;
    const title = item.querySelector('.im-session-item__name-title') || item;
    title.click();
    return true;
  })()`, 10000).catch(() => false);
  if (domClicked) {
    await sleep(700);
    if (!expectedName) {
      await sleep(500);
      return { ok: true, mode: 'dom' };
    }
    for (let i = 0; i < 10; i += 1) {
      const rd = await imRead(cdp).catch(() => null);
      if (rd && ((rd.name || '').includes(expectedName) || (rd.aside || '').includes(expectedName))) {
        return { ok: true, mode: 'dom' };
      }
      await sleep(250);
    }
  }
  await ensurePageVisible(cdp);
  await sleep(500);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
  await sleep(2000);
  return { ok: true, mode: 'coordinate' };
}

async function imRead(cdp) {
  return await evaluate(cdp, `(() => {
    const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const aside = document.querySelector('.im-session-detail__three-aside');
    const nameEl = document.querySelector('.im-session-detail__three-aside .new-resume-basic__name');
    const tl = document.querySelector('.im-timeline');
    return {
      name: nameEl ? n(nameEl.innerText) : '',
      aside: aside ? (aside.innerText || '').trim().slice(0, 3000) : '',
      text: tl ? (tl.innerText || '').trim() : '',
    };
  })()`, 20000);
}

async function ensureImResumeModal(cdp) {
  if (await evaluate(cdp, `!!document.querySelector('.new-shortcut-resume__modal')`, 5000).catch(() => false)) return true;
  const clicked = await evaluate(cdp, `(() => {
    const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const btn = [...document.querySelectorAll('.hover-resume-footer__button')].find((e) => n(e.innerText) === '查看详情')
      || [...document.querySelectorAll('button,[role="button"]')].find((e) => n(e.innerText) === '查看详情');
    if (btn) { btn.click(); return 'detail'; }
    const name = document.querySelector('.im-session-detail__three-aside .new-resume-basic__name');
    if (name) { name.click(); return 'name'; }
    return '';
  })()`, 10000).catch(() => '');
  if (clicked && await waitOk(cdp, `!!document.querySelector('.new-shortcut-resume__modal')`, 20, 350)) return true;
  const pos = await evaluate(cdp, `(() => {
    const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const el = [...document.querySelectorAll('.hover-resume-footer__button')].find((e) => n(e.innerText) === '查看详情')
      || document.querySelector('.im-session-detail__three-aside .new-resume-basic__name');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`, 10000).catch(() => null);
  if (!pos) return false;
  await clickXY(cdp, pos.x, pos.y);
  return await waitOk(cdp, `!!document.querySelector('.new-shortcut-resume__modal')`, 20, 350);
}

async function cmdImStatus(args) {
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);
    const st = await imState(cdp);
    const cur = (await imRead(cdp)).name;
    if (args.json || args.envelope) {
      emitJson(args, 'im status', { ...st, current: cur }, {
        total: st.rows,
        hasMore: null,
        stopReason: 'current-page',
        unreadRows: st.unreadRows,
        unreadTotal: st.unreadTotal,
      });
    } else {
      console.log(`会话 ${st.rows} 行｜未读 ${st.unreadRows} 行 / ${st.unreadTotal} 条｜当前：${cur || '-'}`);
      for (const it of st.items.slice(0, 8)) {
        console.log(`#${it.index} ${it.name} ${it.job} ${it.time} ${it.unread ? '未读' + it.unread : ''}`.trim());
      }
    }
    return st;
  } finally {
    cdp.close();
  }
}

function formatImListItem(it) {
  return `#${it.index} ${it.name}${it.job ? '｜' + it.job : ''}${it.time ? '｜' + it.time : ''}${it.unread ? '｜未读' + it.unread : ''}`;
}

const IM_FIND_VIRTUAL_DATA_SOURCES_FN = `function findImVirtualDataSources() {
  const el = document.querySelector('.im-session-list__virtual');
  if (!el) return null;
  const starts = [];
  if (el.__vue__) starts.push(el.__vue__);
  const kid = el.firstElementChild;
  if (kid && kid.__vue__) starts.push(kid.__vue__);
  if (!starts.length) {
    const anyEl = el.querySelector('[class*="virtual"]');
    if (anyEl && anyEl.__vue__) starts.push(anyEl.__vue__);
  }
  let best = null;
  const seen = new Set();
  for (const start of starts) {
    let cur = start;
    let depth = 0;
    while (cur && depth < 25 && !seen.has(cur)) {
      seen.add(cur);
      const cands = [];
      try { if (cur.$props && Array.isArray(cur.$props.dataSources)) cands.push(cur.$props.dataSources); } catch (e) {}
      try { if (cur.$data && Array.isArray(cur.$data.dataSources)) cands.push(cur.$data.dataSources); } catch (e) {}
      try { if (Array.isArray(cur.dataSources)) cands.push(cur.dataSources); } catch (e) {}
      if (cands.length) {
        cands.sort((a, b) => b.length - a.length);
        if (!best || cands[0].length > best.length) best = cands[0];
        break;
      }
      cur = cur.$parent;
      depth += 1;
    }
    if (best) break;
  }
  return best;
}`;

async function readImVirtualList(cdp) {
  return evaluate(cdp, `(() => {
    ${IM_FIND_VIRTUAL_DATA_SOURCES_FN}
    const ds = findImVirtualDataSources();
    if (!ds) return { found: false, total: 0, items: [], hasMore: false, loading: false };
    const mapRows = ${mapImVirtualRows.toString()};
    const items = mapRows(ds);
    const loadingItem = ds.find((x) => x && x.sessionId === 'loading') || null;
    const tail = ds[ds.length - 1];
    const moreSentinel = loadingItem || (tail && tail.hasMore !== undefined ? tail : null);
    return {
      found: true,
      total: items.length,
      rawTotal: ds.length,
      items,
      hasMore: !!(moreSentinel && moreSentinel.hasMore),
      loading: !!(moreSentinel && moreSentinel.loading),
    };
  })()`, { timeout: 20000 });
}

async function readImListSignature(cdp) {
  return evaluate(cdp, `(() => {
    ${IM_FIND_VIRTUAL_DATA_SOURCES_FN}
    const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const ds = findImVirtualDataSources();
    if (ds) {
      const idOf = (x) => {
        if (!x || typeof x !== 'object') return '';
        const keys = ['resumeNumber', 'resumeNo', 'resumeId', 'candidateId', 'talentId', 'sessionId', 'name', 'candidateName'];
        for (const k of keys) {
          const v = x[k];
          if (v !== undefined && v !== null && String(v).trim()) return String(v).trim();
        }
        return '';
      };
      return { source: 'vue', length: ds.length, first: idOf(ds[0]), last: idOf(ds[ds.length - 1]) };
    }
    const rows = [...document.querySelectorAll('div[role="listitem"]')].filter((e) => e.querySelector('.im-session-item'));
    const rowKey = (r) => {
      if (!r) return '';
      const name = clean((r.querySelector('.im-session-item__name-title') || {}).innerText || '');
      const time = clean((r.querySelector('.im-session-item__time') || {}).innerText || '');
      return name + '|' + time;
    };
    return { source: 'dom', length: rows.length, first: rowKey(rows[0]), last: rowKey(rows[rows.length - 1]) };
  })()`, { timeout: 10000 });
}

async function readImPageHint(cdp) {
  return evaluate(cdp, `(() => {
    const body = document.body ? (document.body.innerText || '') : '';
    const m = body.match(/(\\d+)\\s*位\\s*人才等待您的回复/);
    return m ? Number(m[1]) : null;
  })()`, { timeout: 10000 });
}

async function readImDomSignature(cdp) {
  return evaluate(cdp, `(() => {
    const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const sc = document.querySelector('.im-session-list__virtual');
    const rows = [...document.querySelectorAll('div[role="listitem"]')].filter((e) => e.querySelector('.im-session-item'));
    const keyOf = (r) => {
      if (!r) return '';
      const name = clean((r.querySelector('.im-session-item__name-title') || {}).innerText || '');
      const time = clean((r.querySelector('.im-session-item__time') || {}).innerText || '');
      return name + '|' + time;
    };
    return {
      scrollTop: sc ? sc.scrollTop : -1,
      scrollHeight: sc ? sc.scrollHeight : -1,
      rows: rows.length,
      first: keyOf(rows[0]),
      last: keyOf(rows[rows.length - 1]),
    };
  })()`, { timeout: 10000 });
}

async function waitImDomSettled(cdp, before, timeout = 2500) {
  const deadline = Date.now() + timeout;
  const base = JSON.stringify(before || null);
  let last = null;
  let changed = false;
  while (Date.now() < deadline) {
    await sleep(150);
    const sig = await readImDomSignature(cdp).catch(() => null);
    if (!sig) continue;
    const str = JSON.stringify(sig);
    if (!changed && str !== base) changed = true;
    if (changed) {
      if (last === str) return true;
      last = str;
    }
  }
  if (!changed) await sleep(200);
  return changed;
}

async function setImUnreadFilter(cdp, enabled) {
  const cur = await evaluate(cdp, `(() => {
    const input = document.querySelector('.side-panel-header__checkbox input');
    return input ? !!input.checked : null;
  })()`);
  if (cur === null) {
    if (enabled) throw new Error('未找到智联聊天列表的「未读」筛选控件');
    return { changed: false, previous: null };
  }
  if (cur === enabled) return { changed: false, previous: cur };
  const beforeSig = await readImListSignature(cdp).catch(() => null);
  const beforeKey = JSON.stringify(beforeSig);
  const clicked = await evaluate(cdp, `(() => {
    const input = document.querySelector('.side-panel-header__checkbox input');
    if (!input) return false;
    input.click();
    return true;
  })()`);
  if (!clicked) throw new Error('未找到智联聊天列表的「未读」筛选控件');
  await waitFor(cdp, `(() => {
    const input = document.querySelector('.side-panel-header__checkbox input');
    return !!input && !!input.checked === ${enabled ? 'true' : 'false'};
  })()`, 5000, 200);
  // 等页面列表数据真正切换并稳定下来，避免采到旧筛选的残留数据。
  const deadline = Date.now() + 5000;
  let lastChanged = null;
  let refreshed = false;
  while (Date.now() < deadline) {
    await sleep(250);
    const sig = await readImListSignature(cdp).catch(() => null);
    if (!sig) continue;
    const str = JSON.stringify(sig);
    if (str === beforeKey) continue;
    if (lastChanged === str) {
      refreshed = true;
      break;
    }
    lastChanged = str;
  }
  if (!refreshed) await sleep(300);
  return { changed: true, previous: cur, listRefreshed: refreshed };
}

async function readImScrollState(cdp) {
  return await evaluate(cdp, `(() => {
    const sc = document.querySelector('.im-session-list__virtual');
    if (!sc) return null;
    return {
      scrollTop: sc.scrollTop,
      scrollHeight: sc.scrollHeight,
      clientHeight: sc.clientHeight,
      atBottom: sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 2,
    };
  })()`);
}

async function setImScrollTop(cdp, top) {
  const res = await evaluate(cdp, `(() => {
    const sc = document.querySelector('.im-session-list__virtual');
    if (!sc) return null;
    sc.scrollTop = ${Number(top) || 0};
    sc.dispatchEvent(new Event('scroll'));
    return { scrollTop: sc.scrollTop, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight };
  })()`);
  if (!res) throw new Error('未找到智联聊天列表滚动容器');
  return res;
}

async function scrollImBy(cdp, delta) {
  const res = await evaluate(cdp, `(() => {
    const sc = document.querySelector('.im-session-list__virtual');
    if (!sc) return null;
    sc.scrollTop = Math.min(sc.scrollHeight, sc.scrollTop + ${Number(delta) || 0});
    sc.dispatchEvent(new Event('scroll'));
    return { scrollTop: sc.scrollTop, scrollHeight: sc.scrollHeight, clientHeight: sc.clientHeight };
  })()`);
  if (!res) throw new Error('未找到智联聊天列表滚动容器');
  return res;
}

async function cmdImList(args) {
  const opts = validateImListOptions({
    limit: args.limit,
    offset: args.offset,
    maxScrolls: args.maxScrolls,
    unread: args.unread === true,
    excludeWeakening: args.excludeWeakening === true,
  });
  const collectLimit = opts.offset + opts.limit;
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);
    await setImUnreadFilter(cdp, opts.unread);
    const pageHintUnread = await readImPageHint(cdp).catch(() => null);

    const pickRows = (items) => selectImListRows(items, {
      unread: opts.unread,
      excludeWeakening: opts.excludeWeakening,
    });
    let source = 'dom';
    let virtualTotal = null;
    let sourceExhausted = false;
    let stopReason = 'empty';
    let stoppedByWeakening = false;
    let scrolls = 0;
    let fullRows = [];
    let windowItems = [];
    const acc = createImListAccumulator({ limit: collectLimit });

    // 优先直接读 virtual-list 的 dataSources，拿到完整有序会话，避免滚动竞态漏人。
    const snapshot0 = await readImVirtualList(cdp).catch(() => null);
    if (snapshot0 && snapshot0.found) {
      source = 'vue';
      let snapshot = snapshot0;
      sourceExhausted = !snapshot.hasMore;
      // dataSources 末尾的 loading 哨兵带 hasMore=true 时，需要滚到底部触发加载更多，直到不再有新会话。
      // 已经遇到 weakening 边界或凑够当前 offset+limit 窗口时无需继续加载历史。
      let loadStable = 0;
      while (true) {
        const loadedRows = snapshot.items || [];
        const prePicked = pickRows(loadedRows);
        if (prePicked.boundary) break;
        if (prePicked.rows.length >= opts.offset + opts.limit) break;
        if (!snapshot.hasMore) {
          sourceExhausted = true;
          break;
        }
        if (scrolls >= opts.maxScrolls) break;
        const prevCount = loadedRows.length;
        const ss = await readImScrollState(cdp);
        if (!ss) break;
        await scrollImBy(cdp, ss.atBottom ? 0 : ss.scrollHeight + ss.clientHeight);
        scrolls += 1;
        let progressed = false;
        const deadline = Date.now() + 8000;
        for (let i = 0; Date.now() < deadline; i += 1) {
          await sleep(300);
          const next = await readImVirtualList(cdp).catch(() => null);
          if (!next || !next.found) break;
          snapshot = next;
          if ((snapshot.items || []).length > prevCount) {
            progressed = true;
            break;
          }
          if (!snapshot.hasMore) {
            progressed = true;
            sourceExhausted = true;
            break;
          }
          if (i === 3 || i === 8) await scrollImBy(cdp, 3000).catch(() => {});
        }
        if (progressed) {
          loadStable = 0;
          if (!snapshot.hasMore) sourceExhausted = true;
        } else {
          const ss2 = await readImScrollState(cdp).catch(() => null);
          loadStable += 1;
          if (ss2 && ss2.atBottom && loadStable >= 2) {
            // 已在底部且多次重试都不再增长：视为平台 dataSources 已加载完（哨兵 hasMore 可能是持久值）。
            sourceExhausted = true;
            break;
          }
          if (((!ss2 || !ss2.atBottom) && loadStable >= 3)) break;
        }
      }
      virtualTotal = (snapshot.items || []).length;
      const domState = await imState(cdp).catch(() => null);
      const merged = mergeImVirtualWithDom(snapshot.items || [], domState?.items || []);
      const picked = pickRows(merged);
      stoppedByWeakening = picked.boundary;
      fullRows = dedupeImRows(picked.rows);
      windowItems = sliceImListWindow(fullRows, { offset: opts.offset, limit: opts.limit });
      const cutByWindow = opts.offset + windowItems.length < fullRows.length;
      const hitLimitAtSourceEnd = windowItems.length >= opts.limit
        && windowItems.length > 0
        && (!sourceExhausted || cutByWindow);
      if (!fullRows.length) {
        stopReason = 'empty';
      } else if (stoppedByWeakening) {
        stopReason = cutByWindow || hitLimitAtSourceEnd ? 'limit' : 'weakening-boundary';
      } else if (cutByWindow || hitLimitAtSourceEnd) {
        stopReason = 'limit';
      } else if (!sourceExhausted) {
        stopReason = scrolls >= opts.maxScrolls ? 'max-scrolls' : 'incomplete';
      } else {
        stopReason = 'end';
      }
    } else {
      // DOM 滚动兜底：等渲染稳定、触底轮询确认，避免懒加载慢时提前判 end。
      await setImScrollTop(cdp, 0);
      await sleep(400);
      while (true) {
        const st = await imState(cdp);
        const picked = pickRows(st.items);
        acc.addRows(picked.rows);
        if (acc.reachedLimit()) {
          stopReason = 'limit';
          break;
        }
        if (picked.boundary) {
          stoppedByWeakening = true;
          stopReason = 'weakening-boundary';
          break;
        }
        const scrollState = await readImScrollState(cdp);
        if (!scrollState) throw new Error('未找到智联聊天列表滚动容器');

        if (scrollState.atBottom) {
          let lastHeight = scrollState.scrollHeight;
          let stable = 0;
          let settled = false;
          for (let i = 0; i < 16; i += 1) {
            await sleep(300);
            await scrollImBy(cdp, 0).catch(() => {});
            const st2 = await imState(cdp);
            const picked2 = pickRows(st2.items);
            acc.addRows(picked2.rows);
            if (acc.reachedLimit()) {
              stopReason = 'limit';
              settled = true;
              break;
            }
            if (picked2.boundary) {
              stoppedByWeakening = true;
              stopReason = 'weakening-boundary';
              settled = true;
              break;
            }
            const ss = await readImScrollState(cdp);
            if (ss && (ss.scrollHeight !== lastHeight || !ss.atBottom)) {
              lastHeight = ss.scrollHeight;
              stable = 0;
              continue;
            }
            stable += 1;
            if (stable >= 8) {
              stopReason = acc.size > 0 ? 'end' : 'empty';
              settled = true;
              break;
            }
          }
          if (!settled) stopReason = acc.size > 0 ? 'end' : 'empty';
          break;
        }

        if (scrolls >= opts.maxScrolls) {
          stopReason = 'max-scrolls';
          break;
        }

        const before = await readImDomSignature(cdp);
        const step = Math.max(80, Math.floor(scrollState.clientHeight * 0.45));
        await scrollImBy(cdp, step);
        scrolls += 1;
        await waitImDomSettled(cdp, before, 2500);
      }
      if (stoppedByWeakening) stopReason = 'weakening-boundary';
      sourceExhausted = stopReason === 'end' || stopReason === 'empty' || stopReason === 'weakening-boundary';
      fullRows = acc.items();
      windowItems = sliceImListWindow(fullRows, { offset: opts.offset, limit: opts.limit });
    }

    const fullSummary = summarizeImItems(fullRows);
    const hintNum = pageHintUnread == null ? null : Number(pageHintUnread);
    // dataSources 路径以平台完整列表为准；页面「N位人才」提示可能含新招呼等入口，
    // 只在 DOM 兜底且未按 weakening 边界提前停止时用它做漏采断言。
    const canAssertHint = source === 'dom'
      && opts.unread
      && !stoppedByWeakening
      && (stopReason === 'end' || stopReason === 'empty');
    const belowHint = canAssertHint
      && Number.isFinite(hintNum)
      && hintNum > 0
      && fullSummary.activeUnreadRows < hintNum;
    if (belowHint && stopReason !== 'limit' && stopReason !== 'max-scrolls') {
      stopReason = 'incomplete';
    }
    const truncated = stopReason === 'limit' || stopReason === 'max-scrolls' || stopReason === 'incomplete';
    const complete = !truncated && !belowHint;
    const hasMore = stopReason === 'limit' || stopReason === 'max-scrolls' || stopReason === 'incomplete';
    const items = windowItems;
    const data = summarizeImItems(items);
    const meta = {
      total: data.rows,
      hasMore,
      stopReason,
      complete,
      source,
      offset: opts.offset,
      nextOffset: hasMore ? opts.offset + items.length : null,
      expectedTotal: Number.isFinite(hintNum) ? hintNum : null,
      virtualTotal,
      unreadOnly: opts.unread,
      filterUnread: opts.unread,
      excludeWeakening: opts.excludeWeakening,
      weakeningBoundary: stoppedByWeakening,
      collectedRows: fullRows.length,
      scrolls,
      limit: opts.limit,
    };

    if (args.json || args.envelope) {
      emitJson(args, 'im list', data, meta);
    } else {
      const filterText = opts.unread
        ? (opts.excludeWeakening ? '仅未读（不含灰色历史）' : '仅未读')
        : '全部';
      const statusText = stopReason === 'limit'
        ? `达到 --limit ${opts.limit} 截断`
        : stopReason === 'max-scrolls'
          ? `达到 --max-scrolls ${opts.maxScrolls} 截断`
          : stopReason === 'incomplete'
            ? `完整性校验未通过：页面提示 ${hintNum} 人等待回复，仅采集 ${fullSummary.activeUnreadRows} 行活跃未读`
            : stopReason === 'weakening-boundary'
              ? '遇到灰色历史未读，已停止'
              : stopReason === 'empty'
                ? '未读到会话'
                : '已到列表底部';
      console.log(`会话列表（${filterText}）共 ${data.rows} 行｜未读 ${data.unreadRows} 行 / ${data.unreadTotal} 条｜${statusText}`);
      for (const it of items) console.log(formatImListItem(it));
    }
    // 读完回到顶部，后续 im next 从首条未读开始；--unread 的筛选状态按本次请求保留。
    await setImScrollTop(cdp, 0).catch(() => {});
    return data;
  } finally {
    cdp.close();
  }
}

async function imOpenAndRead(cdp, target, args) {
  if (args.dryRun) return { dryRun: true, target };
  const hit = await imClickRow(cdp, target.index, target.name || '');
  if (!hit.ok) throw new Error(`会话行未找到：#${target.index}`);
  const max = args.maxChars || 2000;
  let rd = await imRead(cdp);
  for (let i = 0; i < 6 && !(rd.text || '').trim(); i++) {
    await sleep(400);
    rd = await imRead(cdp);
  }
  if (!(rd.aside || '').trim()) {
    await sleep(700);
    const rd2 = await imRead(cdp);
    rd = { name: rd2.name || rd.name, aside: rd2.aside || rd.aside, text: rd2.text || rd.text };
  }
  return {
    target,
    name: rd.name,
    nameMatched: !target.name || rd.name.includes(target.name),
    text: (rd.text || '').slice(0, max),
    truncated: (rd.text || '').length > max,
    aside: (rd.aside || '').slice(0, 1200),
  };
}

function printImResult(d) {
  if (d.dryRun) {
    console.log(`将打开：#${d.target.index} ${d.target.name}（${d.target.job}）${d.target.unread ? '未读' + d.target.unread : ''}`);
    return;
  }
  console.log(`已打开：#${d.target.index} ${d.target.name}（${d.target.job}）${d.target.unread ? '  未读 ' + d.target.unread : ''}`);
  console.log(`标题匹配：${d.nameMatched ? '是' : '否（' + d.name + '）'}`);
  console.log('---');
  console.log(d.text || '(未读到正文)');
  if (d.aside) {
    console.log('--- 右侧（节选）');
    console.log(d.aside.slice(0, 400));
  }
}

async function cmdImNext(args) {
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);
    const st = await imState(cdp);
    if (!st.firstUnread) {
      if (args.json || args.envelope) {
        emitJson(args, 'im next', { opened: 0, note: '没有带未读角标的会话' }, {
          total: 0,
          hasMore: false,
          stopReason: 'empty',
        });
      } else {
        console.log('没有带未读角标的会话');
      }
      return { opened: 0 };
    }
    const d = await imOpenAndRead(cdp, st.firstUnread, args);
    if (args.json || args.envelope) emitJson(args, 'im next', d, { total: 1, hasMore: false, stopReason: 'single' });
    else printImResult(d);
    return d;
  } finally {
    cdp.close();
  }
}

async function resolveImTargetFromArgs(cdp, args, usage) {
  if (Number.isInteger(args.index)) {
    const st = await imState(cdp);
    const t = st.items[args.index] || null;
    if (!t) throw new Error(`没有第 ${args.index} 行（共 ${st.rows} 行）`);
    return t;
  }
  if (args.name || args.candidateId) {
    const found = await findImTarget(cdp, { name: args.name || '', candidateId: args.candidateId || '' });
    if (!found.target) {
      const label = args.candidateId || args.name;
      throw new Error(`没找到「${label}」（已滚完整个聊天列表未找到）`);
    }
    if (!args.candidateId && found.matches.length > 1) {
      throw new Error(`「${args.name}」匹配 ${found.matches.length} 个会话，请用 --index 或 --candidate-id：\n` + found.matches.map((r) => `  #${r.index} ${r.name} ${r.job} ${r.candidateId || ''}`.trimEnd()).join('\n'));
    }
    return found.target;
  }
  throw new Error(usage);
}

async function cmdImOpen(args) {
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);
    const target = await resolveImTargetFromArgs(cdp, args, '用法: zhaopin im open --name <姓名> | --candidate-id <ID> | --index N [--dry-run] [--json]');
    const d = await imOpenAndRead(cdp, target, args);
    if (args.json || args.envelope) emitJson(args, 'im open', d, { total: 1, hasMore: false, stopReason: 'single' });
    else printImResult(d);
    return d;
  } finally {
    cdp.close();
  }
}

async function cmdImDetail(args) {
  if (!args.name && !args.candidateId && !Number.isInteger(args.index)) {
    throw new Error('用法: zhaopin im detail --name <姓名> | --candidate-id <ID> | --index N [--max-chars N] [--json|--envelope]');
  }
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);
    const target = await resolveImTargetFromArgs(cdp, args, '用法: zhaopin im detail --name <姓名> | --candidate-id <ID> | --index N');
    const hit = await imClickRow(cdp, target.index, target.name || '');
    if (!hit.ok) throw new Error(`会话行未找到：#${target.index}`);
    const max = args.maxChars || 4000;
    const rd = await imRead(cdp);
    const opened = await ensureImResumeModal(cdp);
    if (!opened) throw new Error('没能打开「查看详情」简历弹层');
    // 弹层刚打开时内容可能还没渲染完，轮询等文本
    let modalText = '';
    for (let i = 0; i < 20; i += 1) {
      modalText = await evaluate(cdp, `(() => {
        const m = document.querySelector('.new-shortcut-resume__modal');
        return m ? (m.innerText || '').trim() : '';
      })()`, 20000).catch(() => '');
      if (modalText) break;
      await sleep(300);
    }
    const data = {
      target,
      name: rd.name || target.name,
      nameMatched: !target.name || !rd.name || rd.name.includes(target.name),
      text: modalText.slice(0, max),
      truncated: modalText.length > max,
      aside: (rd.aside || '').slice(0, 1200),
      chat: (rd.text || '').slice(0, max),
    };
    if (args.json || args.envelope) {
      emitJson(args, 'im detail', data, { total: 1, hasMore: false, stopReason: 'single' });
    } else {
      console.log(`已打开：#${target.index} ${target.name}（${target.job}）`);
      console.log(`标题匹配：${data.nameMatched ? '是' : '否（' + data.name + '）'}`);
      console.log('--- 在线简历（查看详情弹层）');
      console.log(data.text || '(弹层没有读到文本)');
      if (data.aside) {
        console.log('--- 右侧（节选）');
        console.log(data.aside.slice(0, 400));
      }
    }
    return data;
  } finally {
    cdp.close();
  }
}

async function cmdIm(args) {
  const sub = args._[1];
  if (sub === 'status') return cmdImStatus(args);
  if (sub === 'list') return cmdImList(args);
  if (sub === 'next') return cmdImNext(args);
  if (sub === 'open') return cmdImOpen(args);
  if (sub === 'detail') return cmdImDetail(args);
  throw new Error('用法: zhaopin im status|list|next|open|detail [--unread] [--limit N] [--name X|--index N] [--dry-run] [--json]');
}

/* 简历下载：右侧姓名 → 存至本地 → 选 pdf → 保存 */

async function clickXY(cdp, x, y) {
  await ensurePageVisible(cdp);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 }).catch(() => {});
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

async function waitOk(cdp, expr, tries = 25, step = 400) {
  for (let i = 0; i < tries; i++) {
    try {
      if (await evaluate(cdp, expr)) return true;
    } catch {}
    await sleep(step);
  }
  return false;
}

/** 在已打开的简历弹层/详情里点「存至本地」。 */
async function clickSaveLocalInModal(cdp) {
  const saved = await evaluate(cdp, `(() => {
    const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const el = [...document.querySelectorAll('.operate-btn-item')].find((e) => n(e.innerText) === '存至本地')
      || [...document.querySelectorAll('button,[role="button"]')].find((e) => n(e.innerText) === '存至本地');
    if (!el) return false;
    el.click();
    return true;
  })()`, 10000);
  if (!saved) throw new Error('弹层里没有「存至本地」');
}

/** 「存至本地」弹窗：选 PDF → 保存 → 等下载落盘 → 校验并复制到 --out。 */
async function saveResumeModalToFile(cdp, { out, name, timeout }) {
  if (!(await waitOk(cdp, `!!document.querySelector('.save-resume')`))) {
    const pay = await evaluate(cdp, `(() => /购买|充值|点数|余额不足|订单/.test(document.body.innerText || ''))()`, 5000);
    throw new Error(pay ? '平台提示付费/点数，未下载' : '「保存到本地」弹窗没出现');
  }

  // 默认就是 pdf；若当前选的是 word，切回 pdf
  await evaluate(cdp, `(() => {
    const box = document.querySelector('.save-resume');
    if (!box) return;
    const items = [...box.querySelectorAll('.file-item')];
    const pdf = items.find((e) => (e.innerText || '').toLowerCase().includes('pdf'));
    if (pdf && !/is-selected/.test(pdf.className)) pdf.click();
  })()`, 10000);

  const before = new Set(fs.existsSync(DOWNLOADS) ? fs.readdirSync(DOWNLOADS) : []);
  // 关掉“下载前询问保存位置”，否则文件停在原生对话框里不会落盘
  try { await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS }); } catch {}
  let saveClicked = false;
  for (let i = 0; i < 20 && !saveClicked; i += 1) {
    saveClicked = await evaluate(cdp, `(() => {
      const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
      const box = document.querySelector('.save-resume');
      if (!box) return false;
      const el = [...box.querySelectorAll('button')].find((b) => n(b.innerText) === '保存')
        || [...box.querySelectorAll('*')].find((e) => e.children.length === 0 && n(e.innerText) === '保存');
      if (!el) return false;
      (el.closest('button') || el).click();
      return true;
    })()`, 10000).catch(() => false);
    if (!saveClicked) await sleep(300);
  }
  if (!saveClicked) {
    let savePos = null;
    for (let i = 0; i < 20 && !savePos; i += 1) {
      savePos = await evaluate(cdp, `(() => {
        const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
        const box = document.querySelector('.save-resume');
        if (!box) return null;
        const el = [...box.querySelectorAll('button')].find((b) => n(b.innerText) === '保存')
          || [...box.querySelectorAll('*')].find((e) => e.children.length === 0 && n(e.innerText) === '保存');
        if (!el) return null;
        const r = (el.tagName === 'BUTTON' ? el : (el.closest('button') || el.parentElement || el)).getBoundingClientRect();
        if (!r.width || !r.height) return null;
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`, 10000);
      if (!savePos) await sleep(300);
    }
    if (!savePos) throw new Error('「保存到本地」里没有「保存」');
    await clickXY(cdp, savePos.x, savePos.y);
  }

  const startAt = Date.now();
  let picked = null;
  while (Date.now() - startAt < (Number(timeout) || 60000)) {
    await sleep(1200);
    const now = fs.existsSync(DOWNLOADS) ? fs.readdirSync(DOWNLOADS) : [];
    const fresh = now.filter((f) => !before.has(f) && !f.endsWith('.crdownload') && !f.endsWith('.tmp'))
      .map((f) => {
        try { return { f, t: fs.statSync(path.join(DOWNLOADS, f)).mtimeMs }; } catch { return null; }
      })
      .filter(Boolean)
      .sort((a, b) => b.t - a.t);
    if (!fresh.length) continue;
    const cand = fresh.find((x) => (name && x.f.includes(name)) || /智联简历/.test(x.f)) || fresh[0];
    const p = path.join(DOWNLOADS, cand.f);
    let s1 = 0;
    try { s1 = fs.statSync(p).size; } catch { continue; }
    await sleep(1200);
    let s2 = 0;
    try { s2 = fs.statSync(p).size; } catch { continue; }
    if (s1 === s2 && s1 > 20000) { picked = { file: p, name: cand.f, bytes: s2 }; break; }
  }
  if (!picked) throw new Error('等待下载超时（可加大 --timeout）');

  const head = fs.readFileSync(picked.file).subarray(0, 5).toString('latin1');
  if (head !== '%PDF-') throw new Error(`下载的不是 PDF（头部：${JSON.stringify(head)}）`);

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.copyFileSync(picked.file, out);
  console.log(`已保存简历：${out}（${Math.round(picked.bytes / 1024)} KB）`);
  console.log(`来源：${picked.file}（可自行清理）`);
  return { ok: true, name, file: out, bytes: picked.bytes, source: picked.file };
}

async function cmdResume(args) {
  if (!args.out) throw new Error('用法: zhaopin resume --out <path.pdf> [--name 姓名 | --candidate-id ID | --index N]');
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);

    if (args.name || args.candidateId || Number.isInteger(args.index)) {
      const target = await resolveImTargetFromArgs(cdp, args, '用法: zhaopin resume --out <path.pdf> [--name 姓名 | --candidate-id ID | --index N]');
      await imClickRow(cdp, target.index, target.name || '');
    }

    if (!(await ensureImResumeModal(cdp))) {
      throw new Error('右侧没有简历详情或「查看详情」按钮（先在聊天页打开一个会话）');
    }

    const name = await evaluate(cdp, `(() => {
      const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
      const m = document.querySelector('.new-shortcut-resume__modal');
      if (!m) return '';
      const el = m.querySelector('.new-resume-basic__name') || m.querySelector('[class*="name"]');
      return el ? n(el.innerText) : '';
    })()`, 10000);

    // 收件投递候选人：先点电话旁「查看详情」(.resume-button.get-phone) 再下载（投递场景不耗点数）；无该按钮则跳过
    if (await evaluate(cdp, `(() => {
      const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
      const box = document.querySelector('.new-shortcut-resume__modal .resume-button.get-phone');
      const btn = box && (box.querySelector('button') || box);
      if (!btn || n(btn.innerText) !== '查看详情') return false;
      btn.click();
      return true;
    })()`, 10000)) {
      await waitOk(cdp, `(() => {
        const box = document.querySelector('.new-shortcut-resume__modal .resume-button.get-phone');
        if (!box) return true;
        return (box.innerText || '').replace(/\\s+/g, ' ').trim() !== '查看详情';
      })()`, 25, 400);
    }

    await clickSaveLocalInModal(cdp);
    const result = await saveResumeModalToFile(cdp, { out: args.out, name, timeout: args.timeout });
    return result;
  } finally {
    cdp.close();
  }
}

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

function buildCapabilities() {
  return {
    schemaVersion: 1,
    name: 'zhaopin',
    version: VERSION,
    commands: {
      login: { write: false, browser: true },
      status: { write: false, browser: true },
      doctor: { write: false, browser: true },
      open: { write: false, browser: true },
      scan: { write: false, browser: true, output: '--json/--out' },
      search: {
        write: false,
        browser: true,
        engine: 'vuex',
        filters: [
          'keyword', 'job', 'city', 'residence', 'hukou', 'job-type', 'current-job-type',
          'industry', 'current-industry', 'active', 'edu', 'edu-custom', 'exp', 'exp-custom',
          'age', 'age-custom', 'school', 'gender', 'status', 'salary', 'language',
          'resume-level', 'avatar', 'resume-language', 'job-hopping', 'other-chatted',
          'hide-communicated', 'hide-viewed', 'recent-work-related', 'no-phone',
          'job-kw', 'org-kw', 'school-kw', 'major-kw', 'sort', 'page', 'page-size', 'pages',
        ],
        note: '每次调用受本地节流（20–35s/次，--pages 逐页节流）；通过搜索页 Vuex 状态直接设置全部平台筛选并校验 /api/talent/search/list 请求回显；--job 省略=不限职位；--city 设置平台期望工作地（多选最多10，省/市/区级联）；--salary 按平台离散档位匹配；--pages 跨页采集按 candidateId 去重；--hide-communicated=未聊过，--hide-viewed=未看过，--recent-work-related=近一段工作相关，--no-phone=未获取号码(filteringDownloaded)；--age 平台预设保留在 effective.age；--status 平台 4 组分别覆盖 在职/在校、离职/离校 等卡片状态，卡片输出 careerStatus 原文及 careerStatusGroup/careerStatusGroupValue',
      },
      next: {
        write: false,
        browser: true,
        engine: 'vuex',
        filters: ['city', 'page', 'page-size', 'pages', 'hide-communicated'],
        note: '沿用当前智联搜索条件，用 Vuex 状态跳转到下一页/指定页并校验请求回显；--pages 可跨页采集；--hide-communicated 只校验当前「未聊过」仍勾选；每次调用受本地节流（20–35s/次，--pages 逐页节流）',
      },
      'im status': { write: false, browser: true },
      'im list': {
        write: false,
        browser: true,
        note: '聊天列表只读采集；优先读 virtual-list dataSources 并以 DOM 兜底滚动；--unread 启用平台未读筛选；--exclude-weakening 排除灰色历史未读并在边界停止；--limit 默认 50，--offset 可续采（配合 nextOffset/hasMore）；完整性校验失败返回 complete=false/stopReason=incomplete；不打开会话、不标已读',
      },
      'im next': { write: true, browser: true, note: '打开会话即已读；--dry-run 只看不点' },
      'im open': { write: true, browser: true, note: '打开会话即已读；--candidate-id 优先（im list 的稳定 ID），--name 先看当前屏再按虚拟列表索引直跳；--dry-run 只看不点' },
      'im detail': { write: true, browser: true, note: '打开会话（即已读）并点开「查看详情」简历弹层，返回完整在线简历文本；--candidate-id 优先，--name 先看当前屏再按虚拟列表索引直跳；不下载 PDF' },
      resume: { write: false, browser: true, output: '--out', note: '--name 自动滚动聊天列表查找（--candidate-id 优先）；弹层内先点电话旁「查看详情」再「存至本地」；收件投递候选人不耗点数' },
      text: { write: false, browser: true },
      shot: { write: false, browser: true },
      greet: { write: true, browser: true, note: '默认 dry-run；--confirm 才点击' },
      click: { write: true, browser: true, note: '默认 dry-run；--confirm 才点击' },
      detail: { write: true, browser: true, note: '打开搜索详情弹层并回读；--confirm 后可带 --greet 在详情内打招呼、--save-resume --out 在详情内「存至本地」下载 PDF（不跳聊天页）；写动作必须带 --name 核对身份；--indices 0,2,5 批量只读详情（逐个本地节流 20–35s/次）' },
      eval: { write: true, browser: true, note: '必须 --confirm；只读表达式也需确认' },
      stop: { write: false, browser: true },
      version: { write: false, browser: false },
      capabilities: { write: false, browser: false },
    },
    conventions: {
      envelope: '--json 输出原始 data；--envelope 输出 {schemaVersion,ok,channel,action,data,meta,error}；默认文本输出不变',
      dryRun: 'greet/click/im 打开默认 dry-run，必须显式 --confirm 或执行参数',
      fileWrites: '只写 --out；下载源文件留在 ~/Downloads，不删除',
    },
    stableIds: {
      fields: ['candidateId', 'candidateKey', 'idQuality', 'idSource'],
      note: 'candidateId 来自 DOM data-*、链接或页面 Vue source（resumeNumber/resumeId/userId/sessionId）；取不到时 idQuality=weak，candidateKey 仅作弱去重，不能当稳定主键',
    },
    exitCodes: {
      0: '成功',
      1: '业务失败',
      2: '参数或环境',
      3: '登录/验证',
      4: '风控/访问受限',
      5: '额度/付费',
      6: '选择器/页面',
      7: '结果未确认',
    },
    browser: { mode: 'headful', port: PORT, note: '不提供无头模式' },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.version) {
    console.log(VERSION);
    return;
  }
  const cmd = args._[0];
  if (!cmd || args.help) {
    printHelp();
    return;
  }
  if (cmd === 'capabilities') {
    console.log(JSON.stringify(buildCapabilities(), null, 2));
    return;
  }

  switch (cmd) {
    case 'version':
      console.log(VERSION);
      return;
    case 'login':
      return cmdLogin(args);
    case 'status':
      return cmdStatus(args);
    case 'open':
      return cmdOpen(args);
    case 'scan':
      return cmdScan(args);
    case 'next':
      return cmdNext(args);
    case 'im':
      return cmdIm(args);
    case 'resume':
      return cmdResume(args);
    case 'search':
      return cmdSearch(args);
    case 'text':
      return cmdText(args);
    case 'shot':
      return cmdShot(args);
    case 'greet':
      return cmdGreet(args);
    case 'click':
    case 'detail':
      return cmdDetail(args);
    case 'eval':
      return cmdEval(args);
    case 'doctor':
      return cmdDoctor(args);
    case 'stop':
      return cmdStop();
    default:
      throw new Error(`未知命令: ${cmd}。运行 node zhaopin.mjs --help`);
  }
}

main().catch((e) => {
  const message = e && e.message ? e.message : String(e);
  const argv = process.argv.slice(2);
  const code = e && e.name === 'PaceLimitError' ? 8 : exitCodeForError(message);
  if (argv.includes('--envelope')) {
    const args = parseArgs(argv);
    console.log(JSON.stringify(makeEnvelope(actionFromArgs(args), null, {}, { code, message }), null, 2));
  } else {
    console.error(`✗ ${message}`);
  }
  process.exit(code);
});
