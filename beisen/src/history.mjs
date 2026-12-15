/**
 * 本地推送记录（history）与幂等/查重。
 * 只读写配置指定的 history 文件，不读取任何工作区路径。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

export function isFailedRecord(r) {
  return Number(r?.importStatus) === 3;
}

export function readHistory(cfg, { warn = true } = {}) {
  if (!fs.existsSync(cfg.history)) return [];
  let bad = 0;
  const rows = fs
    .readFileSync(cfg.history, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        bad++;
        return [];
      }
    });
  if (bad && warn) console.error(`⚠ 本地推送记录有 ${bad} 行无法解析，已忽略：${cfg.history}`);
  return rows;
}

export async function appendHistory(cfg, rec) {
  await fsp.mkdir(path.dirname(cfg.history), { recursive: true });
  await fsp.appendFile(cfg.history, `${JSON.stringify(rec)}\n`, 'utf8');
}

const normName = (x) =>
  String(x || '')
    .replace(/[*＊\s]/g, '')
    .replace(/先生$|女士$/, '');
const normBase = (x) => normName(x).replace(/[（(][^）)]*[）)]/g, '');

export function kindOf(r) {
  if (!r) return 'resume';
  if (r.kind === 'placeholder' || r.kind === 'resume') return r.kind;
  const s = String(r.sourceFile || r.fileName || '');
  return /[\\/]【触达】|^【触达】/.test(s) ? 'placeholder' : 'resume';
}

export function classifyHit(hit, newKind, allowUpgrade = true) {
  if (newKind === 'placeholder') return 'skip_exists';
  if (kindOf(hit) === 'placeholder') return allowUpgrade ? 'upgrade' : 'blocked_upgrade';
  return 'duplicate';
}

export function briefHit(h) {
  if (!h) return null;
  return {
    name: h.name,
    job: h.jobTitle || h.jobId || '',
    channel: h.channel || '',
    kind: kindOf(h),
    syncId: h.syncId || null,
    pushedAt: h.pushedAt || null,
  };
}

export async function writePendingAttach(cfg, { name, platformId, channelName, jobTitle, file, hit }) {
  const p = path.join(path.dirname(cfg.history), 'pending-attach.jsonl');
  await fsp.mkdir(path.dirname(p), { recursive: true });
  const existingSyncId = hit?.syncId || null;
  let seen = false;
  if (fs.existsSync(p)) {
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const r = JSON.parse(line);
        if (normName(r.name) === normName(name) && r.job === jobTitle && (r.existingSyncId || null) === existingSyncId) {
          seen = true;
          break;
        }
      } catch {
        /* 忽略坏行 */
      }
    }
  }
  if (seen) return { path: p, appended: false };
  const row = {
    ts: new Date().toISOString(),
    name,
    platform: channelName || '',
    platformId: platformId || null,
    job: jobTitle || '',
    localFile: path.resolve(file),
    existingSyncId,
    existingKind: kindOf(hit),
    existingPushedAt: hit?.pushedAt || null,
    reason: 'placeholder_blocks_resume',
  };
  await fsp.appendFile(p, `${JSON.stringify(row)}\n`, 'utf8');
  return { path: p, appended: true };
}

export function dedupCheck(rows, q) {
  const key = normName(q.name);
  const hits = [];
  for (const r of rows) {
    const reasons = [];
    const strongReasons = [];
    if (q.fileHash && r.fileHash && r.fileHash === q.fileHash) {
      reasons.push('同一份简历文件');
      strongReasons.push('fileHash');
    }
    if (q.phone && r.phone && String(r.phone) === String(q.phone)) {
      reasons.push('手机号相同');
      strongReasons.push('phone');
    }
    if (q.platformId && r.platformCandidateId && String(r.platformCandidateId) === String(q.platformId)) {
      reasons.push('平台候选人ID相同');
      strongReasons.push('platformId');
    }
    if (q.idemKey && r.idempotencyKey === q.idemKey) {
      reasons.push('幂等键相同');
      strongReasons.push('idemKey');
    }
    const sameName = key && normName(r.name) === key;
    const sameBase = key && normBase(r.name) === normBase(q.name);
    const sameJob = q.jobId && r.jobId === q.jobId;
    const bareSurname = key.length === 1 && normBase(r.name).length === 1;
    let weakHit = bareSurname && strongReasons.length === 0;
    if (sameName && sameJob) {
      if (bareSurname) reasons.push('同姓氏+同岗位（打码名，需人工确认）');
      else reasons.push('姓名+岗位相同');
    } else if (sameBase && sameJob) {
      reasons.push('同名不同公司+同岗位（需人工确认）');
      weakHit = strongReasons.length === 0;
    } else if (sameName) {
      reasons.push('同名（不同岗位）');
    } else if (sameBase) {
      reasons.push('同名不同公司（不同岗位）');
    }
    if (reasons.length) hits.push({ ...r, reasons, sameJob: !!sameJob, weak: weakHit });
  }
  const sameJob = hits.filter((h) => h.sameJob);
  const strong = sameJob.filter((h) => !h.weak);
  return {
    duplicate: strong.length > 0,
    sameJob,
    weak: sameJob.filter((h) => h.weak),
    related: hits.filter((h) => !h.sameJob),
    scanned: rows.length,
  };
}
