#!/usr/bin/env node
/**
 * card-parse.mjs —— 把智联卡片文字解析成结构化履历（不打开详情页）
 *
 * 输入：zhaopin.mjs scan 输出的 items[]（含 lines / text）
 * 输出：每个 item 增加 structured 字段：
 *   {
 *     work: [{ start, end, org, title, months }],
 *     education: [{ start, end, school, major }],
 *     skills: [...],
 *     jobHop: { jobs5y, avgMonths, shortStints },
 *     latestSchool, highestDegree, notes: [...]
 *   }
 *
 * 说明：卡片本身已经带工作经历/教育经历（日期+公司+职位），足够做硬规则初筛；
 * 但卡片不显示“统招全日制/非全日制”，学校层次也只能按校名推断，结论要标“待确认”。
 */

const DATE_RE = /^(\d{4})\.(\d{2})\s*[-–—~]\s*(\d{4}\.\d{2}|至今)$/;
const NO_DATE_RE = /^(未填写在职时间|在职时间未填写)$/;
const EDU_ORG_RE = /(大学|学院|学校|中学|职业技术|职业学院|技师学院|电视大学|广播电视大学|党校|进修学院)/;
const META_RE = /^(期望：|期望|离职-|在职-|应届|随时到岗|月薪|面议|\d{2}岁|\d+\s*年|\d+年|本科|硕士|大专|中专|博士|MBA|EMBA|高中)$/;

function toMonths(start, end) {
  const [sy, sm] = start.split('.').map(Number);
  let ey, em;
  if (end === '至今') {
    const now = new Date();
    ey = now.getFullYear();
    em = now.getMonth() + 1;
  } else {
    [ey, em] = end.split('.').map(Number);
  }
  return Math.max(0, (ey - sy) * 12 + (em - sm));
}

export function parseCard(item) {
  const lines = Array.isArray(item.lines) ? item.lines : String(item.text || '').split(/\n+/);
  const skills = [];
  const work = [];
  const education = [];

  let firstEntry = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (DATE_RE.test(lines[i].trim()) || NO_DATE_RE.test(lines[i].trim())) {
      firstEntry = i;
      break;
    }
  }

  const headEnd = firstEntry === -1 ? lines.length : firstEntry;
  for (let i = 0; i < headEnd; i += 1) {
    const l = lines[i].trim();
    if (!l || META_RE.test(l)) continue;
    if (/^\d{2,3}$/.test(l)) continue; // 年龄
    if (/^(211|985|双一流)$/.test(l)) continue;
    if (/岁$|^\d+\s*年$|^(本科|硕士|大专|中专|博士)$/.test(l)) continue;
    if (l === item.name) continue;
    if (/^(刚刚|今日|本周|本月|在线|离线)/.test(l)) continue;
    if (/(浏览过职位|有投递|投递|活跃|在线|不合适|收藏|转给同事|添加标签|沟通职位)/.test(l)) continue;
    if (/^(深圳|广东|广州|东莞|惠州|中山|珠海|北京|上海|杭州|苏州|成都|武汉|长沙|国外|海外)$/.test(l)) continue;
    if (l === item.desiredJob || l === item.salary || l === item.careerStatus) continue;
    if (l === '期望：' || l === '期望') continue;
    skills.push(l);
  }

  for (let i = firstEntry; i >= 0 && i < lines.length; ) {
    const dateLine = lines[i].trim();
    if (!DATE_RE.test(dateLine) && !NO_DATE_RE.test(dateLine)) {
      i += 1;
      continue;
    }
    const m = dateLine.match(DATE_RE);
    const start = m ? `${m[1]}.${m[2]}` : '';
    const end = m ? m[3] : '';
    const org = (lines[i + 1] || '').trim();
    const title = (lines[i + 2] || '').trim();
    if (!org) {
      i += 1;
      continue;
    }
    if (EDU_ORG_RE.test(org)) {
      education.push({
        start,
        end,
        school: org,
        major: title,
        months: start && end ? toMonths(start, end) : null,
      });
    } else {
      work.push({
        start,
        end,
        org,
        title,
        months: start && end ? toMonths(start, end) : null,
      });
    }
    i += 3;
  }

  const nowYear = new Date().getFullYear();
  const recent = work.filter((w) => {
    const y = Number((w.start || '').slice(0, 4));
    return y && nowYear - y <= 5;
  });
  const durations = recent.map((w) => w.months).filter((n) => Number.isFinite(n));
  const avgMonths = durations.length
    ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length)
    : null;
  const shortStints = durations.filter((n) => n > 0 && n < 12).length;

  // 职业空白期：相邻工作、毕业到首份、最近一段结束至今；≥24 个月直接不合适
  const nowDate = new Date();
  const nowYm = nowDate.getFullYear() * 12 + nowDate.getMonth() + 1;
  const toYm = (v) => {
    const m = String(v || '').match(/^(\d{4})\.(\d{2})$/);
    return m ? Number(m[1]) * 12 + Number(m[2]) : null;
  };
  const endYm = (v) => (v === '至今' ? nowYm : toYm(v));
  const intervals = work
    .map((w) => ({ raw: w, start: toYm(w.start), end: endYm(w.end) }))
    .filter((x) => x.start)
    .sort((a, b) => a.start - b.start);
  const gaps = [];
  for (let i = 1; i < intervals.length; i += 1) {
    const prev = intervals[i - 1];
    const cur = intervals[i];
    if (prev.end && cur.start && cur.start > prev.end) {
      gaps.push({ from: prev.raw.end, to: cur.raw.start, months: cur.start - prev.end });
    }
  }
  const eduEnds = education.map((e) => toYm(e.end)).filter(Boolean);
  let schoolToFirstMonths = null;
  if (eduEnds.length && intervals.length) {
    const grad = Math.max(...eduEnds);
    const firstStart = intervals[0].start;
    if (firstStart > grad) schoolToFirstMonths = firstStart - grad;
  }
  const last = intervals[intervals.length - 1];
  if (last && last.raw.end !== '至今' && last.end && nowYm > last.end) {
    gaps.push({ from: last.raw.end, to: '至今', months: nowYm - last.end });
  }
  const maxGapMonths = gaps.length ? Math.max(...gaps.map((g) => g.months)) : null;
  const gapStatus = maxGapMonths == null ? 'unknown' : maxGapMonths >= 24 ? 'fail' : maxGapMonths >= 12 ? 'flag' : 'ok';

  const notes = [];
  if (String(item.name || '').includes('*')) notes.push('姓名打码，跨轮识别需平台ID');
  if (!education.length) notes.push('卡片未解析到教育经历，学历性质待确认');
  if (!/统招|全日制/.test(String(item.text || ''))) notes.push('卡片不显示统招/全日制，用学制推定（大专≥30、本科≥42个月）');
  if (!work.length) notes.push('卡片未解析到工作经历');
  if (gapStatus === 'fail') notes.push(`职业空白 ${maxGapMonths} 个月≥24，直接不合适`);
  else if (gapStatus === 'flag') notes.push(`职业空白 ${maxGapMonths} 个月，待核`);
  else if (gapStatus === 'unknown') notes.push('工作/教育日期不足，空白期待核');
  if (schoolToFirstMonths != null && schoolToFirstMonths >= 12) {
    notes.push(`毕业到首份工作空档 ${schoolToFirstMonths} 个月（单列待核，不计入空白期硬筛）`);
  }

  // 统招全日制推定：只看学制（大专 ≥30 个月、本科 ≥42 个月）
  const levelOf = (s) => (/博士|硕士|MBA|EMBA/.test(s) ? '研究生' : /本科/.test(s) ? '本科' : /大专|专科/.test(s) ? '大专' : '');
  const highest = levelOf(item.edu || '');
  let target = null;
  let targetLevel = highest;
  if (highest === '研究生') {
    targetLevel = '本科';
    target = education.find((e) => e.months != null && e.months >= 36 && e.months <= 72) || education[1] || null;
  } else {
    target = education[0] || null;
  }

  let educationCheck = null;
  if (target) {
    const threshold = targetLevel === '大专' ? 30 : 42;
    const months = target.months;
    const fullTimeLikely = months == null ? null : months >= threshold;
    educationCheck = {
      level: targetLevel,
      school: target.school,
      start: target.start,
      end: target.end,
      months,
      thresholdMonths: threshold,
      fullTimeLikely,
      reason:
        months == null
          ? '学制无起止时间'
          : fullTimeLikely
            ? `学制${months}个月≥${threshold}个月`
            : `学制${months}个月<${threshold}个月`,
      verify:
        fullTimeLikely === false
          ? '学制不足，疑似非全日制；如为全日制专升本等特殊情况，需学信网核验'
          : '学制符合，录用前仍建议学信网核验',
    };
    if (fullTimeLikely === false) notes.push(`疑似非全日制：${educationCheck.reason}`);
    else if (fullTimeLikely == null) notes.push('学制无起止时间，统招性质待确认');
    else notes.push(`学制符合统招全日制特征（${months}个月）`);
  } else {
    notes.push('无可用教育起止时间，统招性质待确认');
  }

  return {
    ...item,
    structured: {
      work,
      education,
      skills: skills.slice(0, 20),
      jobHop: { jobs5y: recent.length, avgMonths, shortStints },
      gap: { maxGapMonths, gaps, schoolToFirstMonths, status: gapStatus, fail: gapStatus === 'fail' },
      latestSchool: education[0]?.school || '',
      highestDegree: item.edu || '',
      educationCheck,
      fullTimeLikely: educationCheck ? educationCheck.fullTimeLikely : null,
      notes,
    },
  };
}

export function enrichItems(items) {
  return (items || []).map(parseCard);
}
