/**
 * 单条推送核心逻辑：校验 → 幂等/查重 → 生成 payload → CreateApply → 记录。
 * 写动作是否真正执行由调用方通过 dryRun 控制（默认 dry-run）。
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { CliError } from './args.mjs';
import { resolveChannel, resolveJob, sleep } from './api.mjs';
import {
  appendHistory,
  briefHit,
  classifyHit,
  dedupCheck,
  isFailedRecord,
  kindOf,
  readHistory,
  sha256File,
  writePendingAttach,
} from './history.mjs';
import { dateKey } from './time.mjs';

const ALLOWED_EXT = ['png', 'jpg', 'jpeg', 'pdf', 'doc', 'docx'];

const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
const surname = (x) =>
  String(x || '')
    .replace(/[*＊\s]/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/先生$|女士$/, '')
    .slice(0, 1);

export async function pushOne(cfg, opts) {
  const {
    name,
    file,
    jobRef,
    channelRef,
    platformId,
    hasContact,
    dryRun,
    force,
    withPersonProfile,
    phone,
  } = opts;
  const kind = opts.kind === 'placeholder' ? 'placeholder' : 'resume';
  const onDuplicate = opts.onDuplicate === 'error' ? 'error' : 'skip';
  const allowUpgrade = opts.allowUpgrade !== false;
  let upgradeFrom = null;

  if (!name) throw new CliError('缺少 --name', 2);
  if (!file) throw new CliError('缺少 --file', 2);
  if (kind === 'placeholder' && !platformId) {
    throw new CliError('占位件必须带 --platform-id（否则幂等键退化成文件 hash，同一个人会被重复推）', 2);
  }
  const abs = path.resolve(String(file));
  if (!fs.existsSync(abs)) throw new CliError(`文件不存在：${abs}`, 2);
  const st = fs.statSync(abs);
  if (!st.isFile()) throw new CliError(`不是文件：${abs}`, 2);
  if (st.size > 10 * 1024 * 1024) throw new CliError(`文件超过 10MB：${abs}`, 2);

  const job = await resolveJob(cfg, jobRef);
  const channel = await resolveChannel(cfg, channelRef);
  const ext = path.extname(abs).slice(1).toLowerCase();
  if (!ALLOWED_EXT.includes(ext)) {
    throw new CliError(`不支持的文件格式：.${ext}（支持 ${ALLOWED_EXT.join('/')}）`, 2);
  }

  const fileHash = sha256File(abs);

  let stampedMeta = null;
  try {
    stampedMeta = JSON.parse(fs.readFileSync(`${abs}.meta.json`, 'utf8'));
  } catch {
    stampedMeta = null;
  }
  const stampValid = Boolean(stampedMeta && stampedMeta.outHash === fileHash);
  const isMaskedName = /\*/.test(String(name)) || /(先生|女士|小姐)$/.test(String(name).trim());
  if (isMaskedName) {
    console.warn(
      `⚠ 本地姓名为打码名（${name}）：仍会正常推送，北森会从文件里自行解析真名。` +
        `\n  注意：查重只能靠手机号/文件 hash/平台 ID，姓名比对无效。`,
    );
  }
  if (['png', 'jpg', 'jpeg'].includes(ext) && !stampValid) {
    console.warn('ℹ 图片未附带姓名头标记（.meta.json）；北森会按图片内容识别姓名，请确认图片清晰且姓名正确。');
  }
  if (stampValid && surname(stampedMeta.name) && surname(name) && surname(stampedMeta.name) !== surname(name)) {
    const msg = `图片上的姓名头是「${stampedMeta.name}」，但 --name 是「${name}」，姓氏不一致，疑似取错人。`;
    if (dryRun) console.warn(`⚠ DRY-RUN：${msg}`);
    else if (!force) throw new CliError(`${msg}\n确认无误请加 --force`, 1);
  }

  const idemKey = platformId
    ? `${channel.channelId}|${platformId}|${job.jobId}`
    : `${channel.channelId}|sha256:${fileHash}|${job.jobId}`;

  if (!force) {
    // 失败记录（importStatus=3）不参与查重，允许直接重推；成功/待核记录才阻止或提示。
    const rows = readHistory(cfg).filter((r) => !isFailedRecord(r));
    const idemHits = rows.filter((r) => r.idempotencyKey === idemKey && r.syncId);
    const idemHit = idemHits.find((r) => kindOf(r) === 'resume') || idemHits[0];
    if (idemHit) {
      const status = classifyHit(idemHit, kind, allowUpgrade);
      if (status === 'upgrade') {
        upgradeFrom = idemHit.syncId || null;
        console.error(`↻ 升级占位：已有占位件 syncId=${idemHit.syncId || '?'}，本次改推真简历`);
      } else {
        const reason =
          status === 'blocked_upgrade'
            ? `占位件已存在（syncId=${idemHit.syncId || '?'}），真简历被拦`
            : `已推过（syncId=${idemHit.syncId || '?'}）`;
        if (status === 'blocked_upgrade' && !dryRun) {
          await writePendingAttach(cfg, {
            name,
            platformId,
            channelName: channel.channelName,
            jobTitle: job.jobTitle,
            file: abs,
            hit: idemHit,
          });
        }
        const tail =
          status === 'blocked_upgrade'
            ? dryRun
              ? '；dry-run 未写 pending-attach'
              : '；已记 pending-attach，请人工在北森补附件'
            : '';
        if (onDuplicate === 'error') throw new CliError(`${reason}${tail}；如需强推加 --force`, 1);
        return { skipped: true, status, reason: `${reason}${tail}`, hit: briefHit(idemHit), idemKey };
      }
    }

    if (!upgradeFrom) {
      const dup = dedupCheck(rows, { name, jobId: job.jobId, phone, fileHash, platformId, idemKey });
      if (dup.duplicate) {
        const strong = dup.sameJob.filter((x) => !x.weak);
        const h = strong.find((x) => kindOf(x) === 'resume') || strong[0] || dup.sameJob[0];
        const status = classifyHit(h, kind, allowUpgrade);
        const detail = `查重命中：${h.name} → ${h.jobTitle || h.jobId}｜${h.channel || '渠道未记'}｜${String(h.pushedAt || '').slice(0, 10)}｜命中项：${h.reasons.join('、')}`;
        if (status === 'upgrade') {
          upgradeFrom = h.syncId || null;
          console.error(`↻ 升级占位：${h.name} 已有占位件（syncId=${h.syncId || '?'}），本次改推真简历`);
        } else {
          let tail = '';
          if (status === 'blocked_upgrade') {
            if (!dryRun) {
              await writePendingAttach(cfg, {
                name,
                platformId,
                channelName: channel.channelName,
                jobTitle: job.jobTitle,
                file: abs,
                hit: h,
              });
            }
            tail = dryRun ? '\n→ 占位件挡住了真简历；dry-run 未写 pending-attach' : '\n→ 占位件挡住了真简历；已记 pending-attach，请人工在北森补附件';
          }
          if (onDuplicate === 'error') throw new CliError(`${detail}${tail}；如需强推加 --force`, 1);
          return { skipped: true, status, reason: `${detail}${tail}`, hit: briefHit(h), idemKey };
        }
      }
      if (!upgradeFrom) {
        if (dup.weak && dup.weak.length) {
          console.error(`ℹ 同姓氏同岗位已有记录（${dup.weak[0].name}，${String(dup.weak[0].pushedAt || '').slice(0, 10)}）：打码名无法精确判重，请人工确认是否同一人`);
        } else if (dup.related.length) {
          console.error(`ℹ 该人已有其他岗位记录：${dup.related.map((r) => r.jobTitle || r.jobId).slice(0, 3).join(' / ')}（本次仍会推送）`);
        }
      }
    }
  }

  const nameTag = kind === 'placeholder' ? `【触达】${safeName(name)}` : safeName(name);
  const fileName = `${nameTag}_${safeName(job.jobTitle || '岗位')}_${safeName(channel.channelName || '渠道')}_${dateKey()}.${ext}`;
  const payload = {
    file: {
      isExtraction: true,
      fileExtension: ext,
      fileName,
      fileContent: fs.readFileSync(abs).toString('base64'),
    },
    jobId: job.jobId,
    channelId: channel.channelId,
  };
  if (withPersonProfile) payload.personProfile = { Name: name };

  await fsp.mkdir(cfg.outbox, { recursive: true });
  const auditPath = path.join(cfg.outbox, `${Date.now()}-${safeName(name)}.json`);
  await fsp.writeFile(
    auditPath,
    JSON.stringify(
      {
        at: new Date().toISOString(),
        name,
        job,
        channel,
        platformId: platformId || null,
        sourceFile: abs,
        uploadedFileName: fileName,
        fileBytes: st.size,
        hasContact: !!hasContact,
        payload: { ...payload, file: { ...payload.file, fileContent: `<base64 ${payload.file.fileContent.length} chars>` } },
      },
      null,
      2,
    ),
    'utf8',
  );

  if (dryRun) {
    return { dryRun: true, name, fileName, job, channel, idemKey, auditPath, upgradeFrom: upgradeFrom || null };
  }

  const { api } = await import('./api.mjs');
  const created = await api(cfg, '/RecruitV6/api/v1/Apply/CreateApply', payload);
  const syncId = created?.data;
  if (!syncId) throw new CliError(`CreateApply 未返回 syncId：${JSON.stringify(created).slice(0, 300)}`, 1);

  let final = null;
  let pollError = null;
  if (!opts.noPoll) {
    for (let i = 1; i <= cfg.pollTries; i++) {
      await sleep(cfg.pollIntervalMs);
      try {
        const r = await api(cfg, `/RecruitV6/api/v1/Apply/GetApplyIdBySyncId?syncId=${encodeURIComponent(syncId)}`, {});
        const d = r?.data;
        if (d?.importStatus === 2 || d?.importStatus === 3) {
          final = d;
          break;
        }
      } catch (e) {
        pollError = String(e.message || e).slice(0, 200);
        break;
      }
    }
    if (pollError) {
      console.error(`⚠ 轮询不可用（${pollError.slice(0, 80)}…）；投递已创建，本地记录标记为待核对`);
    }
  }

  const rec = {
    idempotencyKey: idemKey,
    kind,
    channel: channel.channelName || '',
    channelGuid: channel.channelId,
    platformCandidateId: platformId || null,
    name,
    jobId: job.jobId,
    jobTitle: job.jobTitle || '',
    fileName,
    sourceFile: abs,
    env: cfg.envName || '',
    displayName: stampedMeta?.name || name,
    fileHash,
    phone: phone || null,
    hasContact: !!hasContact,
    dupMark: hasContact ? '本地标记有联系方式（未作为 API 字段发送）' : '本地未标记联系方式',
    syncId,
    applicantId: final?.applicantId || null,
    applyId: final?.applyId || null,
    importStatus: final?.importStatus ?? null,
    failedReason: final?.failedReason || pollError || null,
    pollState: pollError ? 'unavailable' : final ? 'done' : opts.noPoll ? 'skipped' : 'timeout',
    upgradedFrom: upgradeFrom || null,
    pushedAt: new Date().toISOString(),
  };
  await appendHistory(cfg, rec);
  await fsp.writeFile(path.join(cfg.outbox, `result-${Date.now()}-${safeName(name)}.json`), JSON.stringify(rec, null, 2), 'utf8');
  return rec;
}
