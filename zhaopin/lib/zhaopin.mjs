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
  createImListAccumulator,
  selectImListRows,
  summarizeImItems,
  validateImListOptions,
} from './im-list.mjs';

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
    else if (a === '--all') args.all = true;
    else if (a === '--unread') args.unread = true;
    else if (a === '--exclude-weakening') args.excludeWeakening = true;
    else if (a === '--out') args.out = argv[++i];
    else if (a === '--index') args.index = Number(argv[++i]);
    else if (a === '--name') args.name = argv[++i];
    else if (a === '--url') args.url = argv[++i];
    else if (a === '--limit') {
      const raw = argv[++i];
      args.limit = raw === undefined || raw === '' ? NaN : Number(raw);
    }
    else if (a === '--max-scrolls') {
      const raw = argv[++i];
      args.maxScrolls = raw === undefined || raw === '' ? NaN : Number(raw);
    }
    else if (a === '--expr') args.expr = argv[++i];
    else if (a === '--keyword') args.keyword = argv[++i];
    else if (a === '--city') args.city = argv[++i];
    else if (a === '--job') args.job = argv[++i];
    else if (a === '--active') args.active = argv[++i];
    else if (a === '--edu') args.edu = argv[++i];
    else if (a === '--exp') args.exp = argv[++i];
    else if (a === '--age') args.age = argv[++i];
    else if (a === '--hide-communicated') args.hideCommunicated = true;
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
    '--start-maximized',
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
      }
    });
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

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} 超时`));
      }, 30000);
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

async function evaluate(cdp, expression, { timeout = 30000 } = {}) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
    userGesture: true,
    timeout,
  });
  if (res.exceptionDetails) {
    const text =
      res.exceptionDetails.exception?.description ||
      res.exceptionDetails.text ||
      '页面脚本执行失败';
    throw new Error(text);
  }
  return res.result?.value;
}

async function waitFor(cdp, expression, timeout = 30000, interval = 400) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const ok = await evaluate(cdp, expression);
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
  await waitFor(cdp, "document.readyState === 'complete'", 45000);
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

  const drawerText = () => {
    const sels = [
      '[class*="resume-detail"]', '[class*="resumeDetail"]', '[class*="resume-drawer"]',
      '.km-drawer', '[class*="drawer"]', '.km-modal',
      '[class*="talent-detail"]', '[class*="detail-panel"]', '.im-resume-detail',
    ];
    const cands = [];
    for (const s of sels) for (const e of document.querySelectorAll(s)) if (vis(e)) cands.push(e);
    const texts = cands.map((e) => e.innerText || '').sort((a, b) => b.length - a.length);
    return norm(texts[0] || '');
  };

  el.scrollIntoView({ block: 'center' });
  await sleep(300);
  const before = drawerText();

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
  node zhaopin.mjs search --keyword <词> --job <岗位> [--city 深圳] [--active 近3天] [--edu 本科及以上] [--hide-communicated] [--exp 3-5年] [--age 25-30] [--school 统招] [--out f] [--json|--envelope]
                                         先选岗位+关键词搜索，再设活跃度与其他筛选后扫描；每次先清空该职位回放的旧筛选（--job 必填）；--hide-communicated 勾选页面「未聊过」过滤已聊
                                         --edu/--exp/--age/--active 直接传计划原值，CLI 自动转平台预设或自定义区间（如 3年及以上→3-不限、40岁及以下→不限,40、30天内活跃→近1个月）
  node zhaopin.mjs search ... --exp-custom "3-8"   工作年限显式自定义区间（兼容高级用法；一般直接传 --exp "3年及以上"）
  node zhaopin.mjs search ... --age-custom "25,35"  年龄显式自定义区间（逗号或短横均可；一般直接传 --age "40岁及以下"）
  node zhaopin.mjs next [--city 深圳] [--hide-communicated] [--out f] [--json|--envelope]  翻到下一页并重新扫描（当前 DOM，不跨页）；带 --hide-communicated 会校验「未聊过」仍勾选
  node zhaopin.mjs im status [--json|--envelope]     聊天页：当前 DOM 会话行 + 未读角标 + 当前会话
  node zhaopin.mjs im list [--unread] [--exclude-weakening] [--limit N] [--max-scrolls N] [--json|--envelope]
                                         聊天列表只读滚动采集（默认 limit=50）；--unread 启用平台「未读」筛选；
                                         --exclude-weakening 只取当前未读、在灰色历史未读边界停止；
                                         --unread 筛选会保留在页面上，方便后续 im next 处理未读；不打开会话
  node zhaopin.mjs im next [--dry-run] [--json|--envelope]    打开第一条未读会话并读正文（打开即已读）
  node zhaopin.mjs im open --name <姓名> | --index N [--dry-run] [--json|--envelope]
                                         指定会话打开（同名用 --index 消歧；打开即已读）
  node zhaopin.mjs resume --out <path.pdf> [--name 姓名 | --index N]
                                         下载会话里的在线简历 PDF（平台「存至本地」）
  node zhaopin.mjs text [--out f]        导出当前页可见文字（含 iframe）
  node zhaopin.mjs shot [--out f]        截图当前页
  node zhaopin.mjs greet --index N --name <姓名片段> [--confirm]
                                         对第 N 张卡点「立即聊」；默认 dry-run
  node zhaopin.mjs click --index N [--confirm]
                                         打开第 N 张卡的简历详情并回读详情文本（默认 dry-run，--confirm 才点）
  node zhaopin.mjs detail --index N [--confirm] [--out f]
                                         同 click，显式别名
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
  // 2026-12-08：标签页在后台（document.visibilityState=hidden）时，CDP 的
  // Input.dispatchMouseEvent 会被丢弃——表现是“坐标点击毫无反应但不报错”。
  // 动任何页面之前先把目标页提到前台，否则 click/greet/search 会静默失效。
  await ensurePageVisible(cdp);
  return { cdp, page };
}

async function ensurePageVisible(cdp) {
  try {
    if ((await evaluate(cdp, 'document.visibilityState')) === 'visible') return true;
    await cdp.send('Page.bringToFront').catch(() => {});
    try {
      const info = await cdp.send('Browser.getWindowForTarget', {});
      if (info?.windowId) {
        await cdp
          .send('Browser.setWindowBounds', { windowId: info.windowId, bounds: { windowState: 'maximized' } })
          .catch(() => {});
      }
    } catch {}
    await cdp.send('Page.bringToFront').catch(() => {});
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

async function cmdNext(args) {
  const { cdp } = await connectCurrent(args);
  try {
    let hideState = null;
    if (args.hideCommunicated) {
      const cur = await readHideCommunicatedState(cdp);
      if (!cur.found) throw new Error('未找到「未聊过」筛选（过滤已聊）');
      if (!cur.checked) throw new Error('「未聊过」筛选未保持勾选；请重新运行 zhaopin search ... --hide-communicated');
      hideState = { found: true, requested: true, checked: true, clicked: false };
    }
    const readFirst = () =>
      evaluate(
        cdp,
        `(document.querySelector('div.resume-item, [class*="resume-item"], div[role="listitem"]')?.innerText || '').slice(0, 160)`,
        10000,
      );
    const before = await readFirst();
    const clicked = await evaluate(
      cdp,
      `(() => {
        const norm = (s) => (s || '').replace(/\\s+/g, '');
        const isDisabled = (e) => !e || e.disabled || e.getAttribute('aria-disabled') === 'true' || /disabled/i.test(String(e.className || ''));
        let el = null;
        const pag = document.querySelector('.search-result__pagination, .km-pagination, [class*="pagination"]');
        if (pag) {
          const cur = Number((pag.querySelector('[class*="pager--current"]')?.innerText || '').trim()) || 1;
          const arrows = Array.from(pag.querySelectorAll('[class*="pager--arrow"], .btn-next, [class*="next"]'));
          const nextArrow = arrows[arrows.length - 1];
          if (nextArrow && !isDisabled(nextArrow)) el = nextArrow;
          if (!el) {
            const nums = Array.from(pag.querySelectorAll('[class*="pager"]')).filter((e) => /^\d+$/.test((e.innerText || '').trim()));
            el = nums.find((e) => Number((e.innerText || '').trim()) === cur + 1) || null;
          }
        }
        if (!el) {
          const all = Array.from(document.querySelectorAll('button, a, li, span, div'));
          el = all.find((e) => {
            const t = norm(e.innerText);
            return t === '下一页' || t === '下页' || e.getAttribute('aria-label') === '下一页' || e.getAttribute('title') === '下一页';
          });
        }
        if (!el) return { ok: false, reason: '未找到下一页按钮' };
        if (isDisabled(el) || isDisabled(el.parentElement)) return { ok: false, reason: '已是最后一页' };
        el.scrollIntoView({ block: 'center' });
        el.click();
        return { ok: true, label: (el.innerText || '').trim().slice(0, 20) };
      })()`,
      15000,
    );
    if (!clicked.ok) throw new Error(clicked.reason);

    let changed = false;
    for (let i = 0; i < 20; i += 1) {
      await sleep(700);
      const now = await readFirst();
      if (now && now !== before) {
        changed = true;
        break;
      }
    }
    if (!changed) console.error('提示：翻页后首张卡片未变化，可能仍在加载或已到末页。');
    await sleep(1200);
    if (args.hideCommunicated) {
      const cur = await readHideCommunicatedState(cdp);
      if (!cur.found) throw new Error('翻页后未找到「未聊过」筛选（过滤已聊）');
      if (!cur.checked) throw new Error('翻页后「未聊过」筛选未保持勾选；请重新运行 zhaopin search ... --hide-communicated');
      hideState = { found: true, requested: true, checked: true, clicked: false };
    }

    const result = await evaluate(
      cdp,
      `(${pageScan.toString()})(${JSON.stringify({ limit: args.limit || 200 })})`,
      45000,
    );
    result.items = enrichItems(result.items);
    const cityResult = filterItemsByCity(result.items, args.city);
    result.items = cityResult.items;
    result.diagnostics = { ...(result.diagnostics || {}), cityFilter: cityResult.info };
    if (hideState) result.diagnostics = { ...result.diagnostics, hideCommunicated: hideState };
    if (args.out) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(result, null, 2), 'utf8');
      console.error(`已写入 ${args.out}`);
    }
    if (args.json || args.envelope) {
      emitJson(args, 'next', result, {
        total: result.items.length,
        hasMore: null,
        stopReason: 'current-page',
        pageLabel: clicked.label || 'next',
        diagnostics: result.diagnostics,
      });
    } else {
      console.log(`已翻页（${clicked.label || 'next'}），当前卡片 ${result.items.length} 张`);
      for (const it of result.items) console.log(`#${it.index} ${it.name} ${it.age ?? ''} ${it.edu} ${it.title || ''}`);
    }
  } finally {
    cdp.close();
  }
}

async function cmdSearch(args) {
  const kw = args.keyword || args._[1];
  if (!kw) throw new Error('用法: zhaopin search --keyword "<关键词>" --job "<岗位名>" --city "<城市>" [--active 近3天] [--edu 本科及以上] [--hide-communicated] [--exp 3-5年] [--exp-custom "3-5"] [--age 25-30] [--age-custom "25,35"] [--out file] [--json]');
  if (!args.job) throw new Error('必须提供 --job（智联搜索不允许“不限职位”）');
  const jobKey = String(args.job || '').replace(/\s+/g, '');
  const filters = resolveZhaopinSearchFilters({
    edu: args.edu,
    exp: args.exp,
    expCustom: args.expCustom,
    age: args.age,
    ageCustom: args.ageCustom,
    active: args.active,
  });
  const activeText = filters.active;
  const expPreset = filters.exp.mode === 'preset' ? filters.exp.value : '';
  const expCustom = filters.exp.mode === 'custom' ? filters.exp.value : '';
  const agePreset = filters.age.mode === 'preset' ? filters.age.value : '';
  const ageCustom = filters.age.mode === 'custom' ? filters.age.value : '';
  const { cdp } = await connectCurrent(args);
  try {
    const here = await evaluate(cdp, 'location.href', 10000);
    if (!/talent\/search/.test(here)) {
      await navigate(cdp, PAGES.search);
      await sleep(1800);
    }

    // 幂等起点在“选完岗位”之后：平台会按职位回放上次保存的筛选条件，
    // 选岗后再清，才能把回放出来的条件一并清掉。
    // （实测：清空后选岗，本科及以上 / 3-5年 会重新出现）

    if (args.job) {
      const opened = await evaluate(cdp, `(() => {
        const sel = document.querySelector('.app-job-selector');
        if (!sel) return { ok: false, reason: '未找到职位选择器' };
        sel.click();
        return { ok: true };
      })()`, 15000);
      if (!opened.ok) throw new Error(opened.reason);
      await sleep(1200);
      const chosen = await evaluate(cdp, `(() => {
        const key = ${JSON.stringify(jobKey)};
        const opts = Array.from(document.querySelectorAll('.app-job-selector__option, .km-option')).filter((e) => e.offsetParent);
        const el = opts.find((e) => (e.innerText || '').replace(/\\s+/g, '').startsWith(key));
        if (!el) return { ok: false, reason: '职位下拉里没有 ' + key };
        el.click();
        return { ok: true, label: (el.innerText || '').trim() };
      })()`, 15000);
      if (!chosen.ok) throw new Error(chosen.reason);
      await sleep(1800);
    }

    // 清掉该职位回放的旧筛选（保留岗位与关键词）
    const cleared = await evaluate(cdp, `(() => {
      const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
      const el = document.querySelector('.search-condition-panel-clear__text')
        || Array.from(document.querySelectorAll('*')).find((e) => e.children.length === 0 && n(e.innerText) === '清空筛选');
      if (!el) return { skipped: true };
      (el.closest('button') || el).click();
      return { clicked: true };
    })()`, 15000);
    if (cleared.clicked) await sleep(2500);
    else console.error('提示：未找到「清空筛选」，本次可能沿用该职位的旧筛选');

    const typed = await evaluate(
      cdp,
      `(() => {
        const vis = (e) => e && e.offsetParent !== null;
        const inputs = Array.from(document.querySelectorAll('input, textarea')).filter(vis);
        const el = inputs.find((i) => String(i.className || '').includes('keyword-input'))
          || inputs.find((i) => /搜索|职位|关键词|人才/.test((i.placeholder || '') + (i.getAttribute('aria-label') || '')))
          || inputs[0];
        if (!el) return { ok: false, reason: '未找到搜索输入框' };
        el.focus();
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, ${JSON.stringify(String(kw))});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, value: el.value };
      })()`,
      15000,
    );
    if (!typed.ok) throw new Error(typed.reason);

    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Enter',
      code: 'Enter',
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
    });

    // 智联搜索页回车不提交，必须点「搜 索」按钮
    const submitted = await evaluate(
      cdp,
      `(() => {
        const vis = (e) => e && e.offsetParent !== null;
        const btn = Array.from(document.querySelectorAll('button')).filter(vis)
          .find((b) => /搜\\s*索/.test((b.innerText || '').trim()));
        if (!btn) return { ok: false, reason: '未找到搜索按钮' };
        btn.click();
        return { ok: true, label: (btn.innerText || '').trim() };
      })()`,
      15000,
    );
    if (!submitted.ok) console.error(`提示：${submitted.reason}，已尝试回车提交。`);

    let count = 0;
    for (let i = 0; i < 20; i += 1) {
      await sleep(800);
      count = await evaluate(
        cdp,
        `document.querySelectorAll('div.resume-item, [class*="resume-item"], div[role="listitem"]').length`,
        10000,
      );
      if (count > 0) break;
    }
    await sleep(1500);

    const activeState = await evaluate(cdp, `(() => {
      const els = Array.from(document.querySelectorAll('.filter-other__item .search-selector')).filter((e) => e.offsetParent);
      const cur = els.find((e) => /近(1天|3天|1周|1个月|2个月|6个月|1年)/.test(e.innerText || ''));
      if (cur) {
        if ((cur.innerText || '').includes(${JSON.stringify(activeText)})) return { ok: true, skipped: true };
        cur.click();
        return { ok: true };
      }
      // 清空筛选会把活跃度恢复成未选（显示占位符“活跃日期”）
      const box = els.find((e) => /活跃/.test(e.innerText || ''));
      if (!box) return { ok: false, reason: '未找到活跃时间筛选' };
      box.click();
      return { ok: true, unset: true };
    })()`, 15000);
    if (!activeState.ok) throw new Error(activeState.reason);
    if (!activeState.skipped) {
      await sleep(1000);
      const activePicked = await evaluate(cdp, `(() => {
        const opts = Array.from(document.querySelectorAll('.km-option')).filter((e) => e.offsetParent);
        const el = opts.find((e) => (e.innerText || '').trim() === ${JSON.stringify(activeText)});
        if (!el) return { ok: false, reason: '活跃时间下拉里没有 ' + ${JSON.stringify(activeText)}, options: [...new Set(opts.map((o) => (o.innerText || '').trim()).filter(Boolean))] };
        el.click();
        return { ok: true };
      })()`, 15000);
      if (!activePicked.ok) throw new Error(`${activePicked.reason}${activePicked.options?.length ? '；页面可选：' + activePicked.options.join(' / ') : ''}`);
      await sleep(2000);
    }

    const wanted = [
      ['.search-education-new__selector-item', filters.edu],
      ['.search-work-year-new .button-group__list-item', expPreset],
      ['.search-age-new .button-group__list-item', agePreset],
      ['.search-school-nature-new__item', args.school],
    ].flatMap(([sel, val]) =>
      String(val || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((t) => ({ sel, t })),
    );
    let applied = [];
    if (wanted.length) {
      const appliedResult = await evaluate(cdp, `(() => {
        const wanted = ${JSON.stringify(wanted)};
        const out = [];
        const missing = [];
        const available = {};
        for (const w of wanted) {
          const els = Array.from(document.querySelectorAll(w.sel)).filter((e) => e.offsetParent);
          const el = els.find((e) => (e.innerText || '').trim() === w.t);
          if (el) { el.click(); out.push(w.t); }
          else {
            missing.push(w.t);
            available[w.sel] = [...new Set(els.map((e) => (e.innerText || '').trim()).filter(Boolean))];
          }
        }
        return { applied: out, missing, available };
      })()`, 20000);
      applied = Array.isArray(appliedResult?.applied) ? appliedResult.applied : [];
      if (appliedResult?.missing?.length) {
        const detail = Object.entries(appliedResult.available || {})
          .map(([sel, values]) => `${sel}: ${values.join(' / ')}`).join('；');
        throw new Error(`智联搜索筛选项不存在：${appliedResult.missing.join('、')}${detail ? `；页面可选：${detail}` : ''}`);
      }
      console.error('筛选：' + applied.join(', '));
      await sleep(3500);
    }

    // 自定义区间：点端点箭头展开下拉 → 选值（平台无“确定”，选完即生效）
    const clickXY = async (x, y) => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    };

    const setCustom = async (groupSel, spec, unit) => {
      // 区间控件是 v-if 的：不点「自定义」就不在 DOM 里
      const hasRange = await evaluate(cdp, `!!document.querySelector(${JSON.stringify(groupSel + ' .search-select-two-new')})`, 5000);
      if (!hasRange) {
        const opened = await evaluate(cdp, `(() => {
          const g = document.querySelector(${JSON.stringify(groupSel)});
          if (!g) return false;
          const el = [...g.querySelectorAll('.button-group__list-item')].find((e) => (e.innerText || '').trim() === '自定义');
          if (!el) return false;
          el.click();
          return true;
        })()`, 10000);
        if (!opened) throw new Error(`${groupSel} 里没有「自定义」项`);
        await sleep(1300);
      }
      const parts = String(spec).split(/[-,~，～至到]/).map((s) => s.trim()).filter(Boolean);
      if (parts.length !== 2) throw new Error(`区间需要两端，如 "3-5"（收到：${spec}）`);
      const toText = (v) => {
        const t = String(v);
        if (!t || t === '不限' || t === '0') return '不限';
        if (t === '无经验' || t === '应届') return '无经验';
        const num = parseInt(t, 10);
        if (!Number.isFinite(num)) throw new Error(`无法识别区间端点：${t}`);
        return `${num}${unit}`;
      };
      const sides = [['start', toText(parts[0])], ['end', toText(parts[1])]];
      for (const [side, text] of sides) {
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await sleep(250);
        const pos = await evaluate(cdp, `(() => {
          const e = document.querySelector(${JSON.stringify(groupSel + ' .search-select-two-new__' + side + ' .km-input__icon')});
          if (!e) return null;
          const r = e.getBoundingClientRect();
          if (!r.width) return null;
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
        })()`, 10000);
        if (!pos) throw new Error(`没有找到区间控件（${groupSel} ${side}）`);
        await clickXY(pos.x, pos.y);
        await sleep(1300);
        const countOpts = `[...document.querySelectorAll('.km-option')].filter((e) => e.getBoundingClientRect().height > 0).length`;
        let n = await evaluate(cdp, countOpts, 10000);
        if (!n) { await clickXY(pos.x, pos.y); await sleep(1300); n = await evaluate(cdp, countOpts, 10000); }
        if (!n) throw new Error(`区间下拉没有展开（${groupSel} ${side}）`);
        const ok = await evaluate(cdp, `(() => {
          const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
          const o = [...document.querySelectorAll('.km-option')].filter((e) => e.getBoundingClientRect().height > 0 && n(e.innerText) === ${JSON.stringify(text)});
          if (!o.length) return false;
          o[o.length - 1].click();
          return true;
        })()`, 10000);
        if (!ok) throw new Error(`区间下拉里没有「${text}」`);
        await sleep(900);
      }
      return sides.map((s) => s[1]);
    };

    const customs = [];
    if (expCustom) customs.push('年限 ' + (await setCustom('.search-work-year-new', expCustom, '年')).join('~'));
    if (ageCustom) customs.push('年龄 ' + (await setCustom('.search-age-new', ageCustom, '岁')).join('~'));

    const hideResult = await ensureHideCommunicated(cdp, !!args.hideCommunicated);

    const condParts = [
      `岗位=${args.job}`,
      `关键词=${kw}`,
      `活跃度=${activeText}${args.active ? '' : '（默认）'}`,
      `筛选=${wanted.length ? wanted.map((w) => w.t).join(',') : '无'}`,
    ];
    if (args.hideCommunicated) condParts.push('过滤已聊=未聊过');
    if (customs.length) condParts.push(`区间=${customs.join('；')}`);
    console.error('条件：' + condParts.join('｜'));

    const result = await evaluate(
      cdp,
      `(${pageScan.toString()})(${JSON.stringify({ limit: args.limit || 200 })})`,
      45000,
    );
    result.items = enrichItems(result.items);
    const cityResult = filterItemsByCity(result.items, args.city);
    result.items = cityResult.items;
    result.diagnostics = { ...(result.diagnostics || {}), cityFilter: cityResult.info, hideCommunicated: hideResult };
    if (args.out) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(result, null, 2), 'utf8');
      console.error(`已写入 ${args.out}`);
    }
    if (args.json || args.envelope) {
      emitJson(args, 'search', result, {
        total: result.items.length,
        hasMore: null,
        stopReason: 'current-page',
        effective: {
          keyword: kw,
          job: args.job,
          city: args.city || null,
          active: activeText,
          edu: filters.edu || null,
          hideCommunicated: !!args.hideCommunicated,
          exp: expPreset || null,
          age: agePreset || null,
          school: args.school || null,
          expCustom: expCustom || null,
          ageCustom: ageCustom || null,
        },
        applied,
        requested: wanted.map((w) => w.t),
        diagnostics: result.diagnostics,
      });
    } else {
      console.log(`搜索「${kw}」：${result.items.length} 张卡片，${count} 个卡片节点`);
      for (const it of result.items) console.log(`#${it.index} ${it.name} ${it.age ?? ''} ${it.edu} ${it.title || ''}`);
    }
  } finally {
    cdp.close();
  }
}

async function cmdDetail(args) {
  if (!Number.isInteger(args.index) || args.index < 0) {
    throw new Error('必须提供 --index <序号>（来自同一次 scan 的 # 列）');
  }
  if (!args.confirm) {
    console.log(JSON.stringify({ dryRun: true, index: args.index, next: '核对后加 --confirm 才会打开详情' }, null, 2));
    return;
  }
  const { cdp } = await connectCurrent(args);
  try {
    const r = await evaluate(cdp, `(${pageOpenDetail.toString()})(${args.index})`, { timeout: 90000 });
    if (!r?.found) throw new Error(r?.reason || '无法定位卡片');
    if (args.name && r.name && !r.name.includes(args.name)) {
      throw new Error(`身份不匹配：第 ${args.index} 张卡是「${r.name}」，不是「${args.name}」。已停止。`);
    }
    if (args.out) {
      fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
      fs.writeFileSync(args.out, JSON.stringify(r, null, 2));
    }
    console.log(
      JSON.stringify(
        {
          index: args.index,
          name: r.name,
          opened: r.opened,
          via: r.via,
          tried: r.tried || null,
          chars: (r.text || '').length,
          out: args.out || null,
          text: (r.text || '').slice(0, 1500),
        },
        null,
        2,
      ),
    );
  } finally {
    cdp.close();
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

async function imClickRow(cdp, index) {
  const pos = await evaluate(cdp, `(() => {
    const r = ${IM_ROWS}[${index}];
    if (!r) return null;
    r.scrollIntoView({ block: 'center' });
    const b = r.getBoundingClientRect();
    return { x: Math.round(b.left + 120), y: Math.round(b.top + Math.min(b.height / 2, 20)) };
  })()`, 10000);
  if (!pos) return { ok: false };
  await sleep(600);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
  await sleep(2000);
  return { ok: true };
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
  await sleep(1200);
  return { changed: true, previous: cur };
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
    maxScrolls: args.maxScrolls,
    unread: args.unread === true,
    excludeWeakening: args.excludeWeakening === true,
  });
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);
    await setImUnreadFilter(cdp, opts.unread);
    await setImScrollTop(cdp, 0);
    await sleep(500);

    const acc = createImListAccumulator({ limit: opts.limit });
    let stopReason = 'empty';
    let stoppedByWeakening = false;
    let scrolls = 0;
    const pickRows = (items) => selectImListRows(items, {
      unread: opts.unread,
      excludeWeakening: opts.excludeWeakening,
    });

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
        break;
      }

      const scrollState = await readImScrollState(cdp);
      if (!scrollState) throw new Error('未找到智联聊天列表滚动容器');

      if (scrollState.atBottom) {
        await sleep(700);
        const st2 = await imState(cdp);
        const picked2 = pickRows(st2.items);
        acc.addRows(picked2.rows);
        if (acc.reachedLimit()) {
          stopReason = 'limit';
          break;
        }
        if (picked2.boundary) {
          stoppedByWeakening = true;
          break;
        }
        const scrollState2 = await readImScrollState(cdp);
        if (!scrollState2 || scrollState2.atBottom) {
          stopReason = acc.size > 0 ? 'end' : 'empty';
          break;
        }
      }

      if (scrolls >= opts.maxScrolls) {
        stopReason = 'max-scrolls';
        break;
      }

      const step = Math.max(120, Math.floor(scrollState.clientHeight * 0.8));
      await scrollImBy(cdp, step);
      scrolls += 1;
      await sleep(500);
    }

    if (stoppedByWeakening) stopReason = 'weakening-boundary';
    const items = acc.items();
    const data = summarizeImItems(items);
    const meta = {
      total: data.rows,
      hasMore: stopReason === 'limit' || stopReason === 'max-scrolls',
      stopReason,
      unreadOnly: opts.unread,
      filterUnread: opts.unread,
      excludeWeakening: opts.excludeWeakening,
      weakeningBoundary: stoppedByWeakening,
      collectedRows: acc.size,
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
  const hit = await imClickRow(cdp, target.index);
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

async function cmdImOpen(args) {
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);
    const st = await imState(cdp);
    let target = null;
    if (Number.isInteger(args.index)) {
      target = st.items[args.index] || null;
      if (!target) throw new Error(`没有第 ${args.index} 行（共 ${st.rows} 行）`);
    } else if (args.name) {
      const exact = st.items.filter((r) => r.name === args.name);
      const loose = exact.length ? exact : st.items.filter((r) => (r.name || '').includes(args.name));
      if (!loose.length) throw new Error(`没找到「${args.name}」。当前有：${st.items.slice(0, 8).map((r) => r.name).join('、')}`);
      if (loose.length > 1) throw new Error(`「${args.name}」匹配 ${loose.length} 个会话，请用 --index：\n` + loose.map((r) => `  #${r.index} ${r.name} ${r.job}`).join('\n'));
      target = loose[0];
    } else {
      throw new Error('用法: zhaopin im open --name <姓名> | --index N [--dry-run] [--json]');
    }
    const d = await imOpenAndRead(cdp, target, args);
    if (args.json || args.envelope) emitJson(args, 'im open', d, { total: 1, hasMore: false, stopReason: 'single' });
    else printImResult(d);
    return d;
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
  throw new Error('用法: zhaopin im status|list|next|open [--unread] [--limit N] [--name X|--index N] [--dry-run] [--json]');
}

/* 简历下载：右侧姓名 → 存至本地 → 选 pdf → 保存 */

async function clickXY(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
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

async function cmdResume(args) {
  if (!args.out) throw new Error('用法: zhaopin resume --out <path.pdf> [--name 姓名 | --index N]');
  const { cdp } = await connectCurrent(args);
  try {
    await ensureImPage(cdp);

    if (args.name || Number.isInteger(args.index)) {
      const st = await imState(cdp);
      let target = null;
      if (Number.isInteger(args.index)) {
        target = st.items[args.index] || null;
      } else {
        const exact = st.items.filter((r) => r.name === args.name);
        const loose = exact.length ? exact : st.items.filter((r) => (r.name || '').includes(args.name));
        if (loose.length > 1) throw new Error(`「${args.name}」匹配多个会话，请用 --index`);
        target = loose[0] || null;
      }
      if (!target) throw new Error(`没找到会话「${args.name || args.index}」`);
      await imClickRow(cdp, target.index);
    }

    if (!(await evaluate(cdp, `!!document.querySelector('.new-shortcut-resume__modal')`, 5000))) {
      const pos = await evaluate(cdp, `(() => {
        const e = document.querySelector('.im-session-detail__three-aside .new-resume-basic__name');
        if (!e) return null;
        const r = e.getBoundingClientRect();
        if (!r.width) return null;
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      })()`, 10000);
      if (!pos) throw new Error('右侧没有简历姓名（先在聊天页打开一个会话）');
      await clickXY(cdp, pos.x, pos.y);
      if (!(await waitOk(cdp, `!!document.querySelector('.new-shortcut-resume__modal')`))) throw new Error('简历弹层没打开');
    }

    const name = await evaluate(cdp, `(() => {
      const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
      const m = document.querySelector('.new-shortcut-resume__modal');
      if (!m) return '';
      const el = m.querySelector('.new-resume-basic__name') || m.querySelector('[class*="name"]');
      return el ? n(el.innerText) : '';
    })()`, 10000);

    const saved = await evaluate(cdp, `(() => {
      const n = (s) => (s || '').replace(/\\s+/g, ' ').trim();
      const el = [...document.querySelectorAll('.operate-btn-item')].find((e) => n(e.innerText) === '存至本地');
      if (!el) return false;
      el.click();
      return true;
    })()`, 10000);
    if (!saved) throw new Error('弹层里没有「存至本地」');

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
    const savePos = await evaluate(cdp, `(() => {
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
    if (!savePos) throw new Error('「保存到本地」里没有「保存」');
    await clickXY(cdp, savePos.x, savePos.y);

    const startAt = Date.now();
    let picked = null;
    while (Date.now() - startAt < (Number(args.timeout) || 60000)) {
      await sleep(1200);
      const now = fs.existsSync(DOWNLOADS) ? fs.readdirSync(DOWNLOADS) : [];
      const fresh = now.filter((f) => !before.has(f) && !f.endsWith('.crdownload'))
        .map((f) => ({ f, t: fs.statSync(path.join(DOWNLOADS, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      if (!fresh.length) continue;
      const cand = fresh.find((x) => (name && x.f.includes(name)) || /智联简历/.test(x.f)) || fresh[0];
      const p = path.join(DOWNLOADS, cand.f);
      const s1 = fs.statSync(p).size;
      await sleep(1200);
      const s2 = fs.statSync(p).size;
      if (s1 === s2 && s1 > 20000) { picked = { file: p, name: cand.f, bytes: s2 }; break; }
    }
    if (!picked) throw new Error('等待下载超时（可加大 --timeout）');

    const head = fs.readFileSync(picked.file).subarray(0, 5).toString('latin1');
    if (head !== '%PDF-') throw new Error(`下载的不是 PDF（头部：${JSON.stringify(head)}）`);

    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.copyFileSync(picked.file, args.out);
    console.log(`已保存简历：${args.out}（${Math.round(picked.bytes / 1024)} KB）`);
    console.log(`来源：${picked.file}（可自行清理）`);
    return { ok: true, name, file: args.out, bytes: picked.bytes, source: picked.file };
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
        filters: ['keyword', 'job', 'city', 'active', 'edu', 'hide-communicated', 'exp', 'exp-custom', 'age', 'age-custom', 'school'],
        note: '每次先清空该职位回放的旧筛选，再设本次条件；--city 按期望城市做本地筛选；--hide-communicated 勾选页面「未聊过」过滤已聊；不支持已看参数',
      },
      next: { write: false, browser: true },
      'im status': { write: false, browser: true },
      'im list': {
        write: false,
        browser: true,
        note: '聊天列表只读滚动采集；--unread 启用平台未读筛选；--exclude-weakening 排除灰色历史未读并在边界停止；--limit 默认 50；不打开会话、不标已读',
      },
      'im next': { write: true, browser: true, note: '打开会话即已读；--dry-run 只看不点' },
      'im open': { write: true, browser: true, note: '打开会话即已读；--dry-run 只看不点' },
      resume: { write: false, browser: true, output: '--out', note: '可能消耗查看额度' },
      text: { write: false, browser: true },
      shot: { write: false, browser: true },
      greet: { write: true, browser: true, note: '默认 dry-run；--confirm 才点击' },
      click: { write: true, browser: true, note: '默认 dry-run；--confirm 才点击' },
      detail: { write: true, browser: true, note: 'click 的别名' },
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
  const code = exitCodeForError(message);
  if (argv.includes('--envelope')) {
    const args = parseArgs(argv);
    console.log(JSON.stringify(makeEnvelope(actionFromArgs(args), null, {}, { code, message }), null, 2));
  } else {
    console.error(`✗ ${message}`);
  }
  process.exit(code);
});
