/**
 * 智联搜索页 Vuex 直控辅助模块。
 *
 * 页面状态来自 window.$store.state.search.searchCondition；这里的纯函数负责把 CLI 参数
 * 归一化成页面状态对象，并提供解析（城市/职位/行业树）、以及请求回显校验。
 */

import { ZHAOPIN_AGE_PRESETS } from './search-filters.mjs';

export const ZHAOPIN_EDU_PRESETS = {
  '大专及以上': { label: '大专及以上', value: '5', realVal: ['5', '4', '3', '10', '1'] },
  '本科及以上': { label: '本科及以上', value: '4', realVal: ['4', '3', '10', '1'] },
  '硕士及以上': { label: '硕士及以上', value: '3', realVal: ['3', '10', '1'] },
};

export const ZHAOPIN_EDU_CUSTOM_OPTIONS = [
  { label: '初中', value: '9' },
  { label: '高中', value: '7' },
  { label: '中专/中技', value: '12' },
  { label: '大专', value: '5' },
  { label: '本科', value: '4' },
  { label: '硕士', value: '3' },
  { label: 'MBA/EMBA', value: '10' },
  { label: '博士', value: '1' },
];

export const ZHAOPIN_SCHOOL_NATURES = [
  { label: '统招', value: 'UNIFIED' },
  { label: '985', value: 'SCHOOL985' },
  { label: '211', value: 'SCHOOL211' },
  { label: '双一流', value: 'SCHOOL_DOUBLE_FIRST_CLASS' },
  { label: '海外院校', value: 'SCHOOL_OVERSEASE' },
];

export const ZHAOPIN_CAREER_STATUS_GROUPS = [
  {
    label: '在职-正在找工作',
    value: '1',
    cardStatuses: ['在职-正在找工作', '在校-正在找工作'],
  },
  {
    label: '离职-正在找工作',
    value: '2',
    cardStatuses: ['离职-正在找工作', '离校-正在找工作'],
  },
  {
    label: '在职-看看机会',
    value: '4',
    cardStatuses: ['在职-看看机会', '在校-看看机会'],
  },
  {
    label: '在职-暂不找工作',
    value: '3',
    cardStatuses: ['在职-暂不找工作', '在校-暂不找工作'],
  },
];

export const ZHAOPIN_STATUS_OPTIONS = ZHAOPIN_CAREER_STATUS_GROUPS.map(({ label, value }) => ({ label, value }));

export const ZHAOPIN_SORT_OPTIONS = [
  { label: '综合排序', key: 'complex', value: 'COMPLEX', version: 17 },
  { label: '活跃优先', key: 'time', value: 'TIME', version: 17 },
  { label: '匹配优先', key: 'relevance', value: 'RELEVANCE', version: 17 },
  { label: '距离优先', key: 'distance', value: 'DISTANCE', version: 17 },
];

export const ZHAOPIN_ACTIVE_MAP = {
  '近1天': 1,
  '近3天': 3,
  '近1周': 7,
  '近1个月': 30,
  '近2个月': 60,
  '近6个月': 180,
  '近1年': 365,
};

export const ZHAOPIN_SELECTOR_DEFS = {
  resumeLevels: {
    title: '人才类型',
    options: [
      { label: '金领人才', value: 'GOLD' },
      { label: '校园人才', value: 'CAMPUS' },
    ],
  },
  includingAvatar: {
    title: '人才照片',
    options: [
      { label: '有照片', value: true },
      { label: '无照片', value: false },
    ],
  },
  resumeLanguage: {
    title: '简历语言',
    options: [
      { label: '中文简历', value: '1' },
      { label: '英文简历', value: '2' },
    ],
  },
  jobHopping: {
    title: '跳槽频率',
    options: [
      { label: '5年内工作经历<3', value: 1 },
      { label: '最近一份工作在职时长>1年', value: 2 },
    ],
  },
};

export const ZHAOPIN_OTHER_CHATTED_OPTIONS = [
  { label: '不限', value: 'DONT_FILTER', aliases: ['DONT_FILTER'] },
  {
    label: '30天全部同事未沟通',
    value: 'THIRTY_DAYS_ALL_JOB_NUMBER_FILTER',
    aliases: ['THIRTY_DAYS_ALL_JOB_NUMBER_FILTER'],
  },
  {
    label: '90天全部同事未沟通',
    value: 'ALL_JOB_NUMBER_FILTER',
    aliases: ['ALL_JOB_NUMBER_FILTER'],
  },
  {
    label: '30天当前职位同事未沟通',
    value: 'THIRTY_DAYS_APPOINT_JOB_NUMBER_FILTER',
    aliases: ['THIRTY_DAYS_APPOINT_JOB_NUMBER_FILTER'],
    needsJob: true,
  },
  {
    label: '90天当前职位同事未沟通',
    value: 'APPOINT_JOB_NUMBER_FILTER',
    aliases: ['APPOINT_JOB_NUMBER_FILTER'],
    needsJob: true,
  },
];

function salaryOption(value, label, upperLimit, lowerLimit) {
  const values = {};
  if (upperLimit !== undefined) values.upperLimit = String(upperLimit);
  if (lowerLimit !== undefined) values.lowerLimit = String(lowerLimit);
  return { value: String(value), label, values };
}

function buildSalaryOptions() {
  const out = [salaryOption('0', '1千以下', undefined, 0)];
  for (let i = 1; i <= 30; i += 1) {
    const yuan = i * 1000;
    const label = i <= 9 ? `${i}千` : i % 10 === 0 ? `${i / 10}万` : `${(i / 10).toFixed(1)}万`;
    out.push(salaryOption(String(i), label, yuan, yuan + 1));
  }
  const extras = [
    [35, '3.5万'], [40, '4万'], [45, '4.5万'], [50, '5万'], [55, '5.5万'],
    [60, '6万'], [65, '6.5万'], [70, '7万'], [75, '7.5万'], [80, '8万'],
    [85, '8.5万'], [90, '9万'], [95, '9.5万'], [100, '10万'],
  ];
  extras.forEach(([k, label], idx) => {
    out.push(salaryOption(String(31 + idx), label, k * 1000, k * 1000 + 1));
  });
  return out;
}

export const ZHAOPIN_SALARY_OPTIONS = buildSalaryOptions();

function splitTokens(raw) {
  return String(raw ?? '')
    .split(/[,，、;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

export function buildEducationState(normalizedDegree, eduCustomRaw) {
  const customRaw = String(eduCustomRaw ?? '').trim();
  if (customRaw) {
    const token = customRaw.replace(/\s+/g, '').replace(/[～~至]/g, '-');
    const parts = token.split(/[-—]/).filter(Boolean);
    if (parts.length < 1 || parts.length > 2) {
      throw new Error(`智联搜索 --edu-custom 格式无效：“${eduCustomRaw}”。应写为 学历1-学历2，如 大专-本科`);
    }
    const aliases = {
      '初中': '初中', '高中': '高中', '中专': '中专/中技', '中技': '中专/中技',
      '中专/中技': '中专/中技', '大专': '大专', '专科': '大专', '本科': '本科',
      '硕士': '硕士', '研究生': '硕士', 'MBA': 'MBA/EMBA', 'EMBA': 'MBA/EMBA',
      'MBA/EMBA': 'MBA/EMBA', '博士': '博士',
    };
    const normLabel = (s) => aliases[s] || null;
    const a = normLabel(parts[0]);
    const b = parts[1] ? normLabel(parts[1]) : a;
    if (!a || !b) {
      throw new Error(
        `智联搜索 --edu-custom 取值无效：“${eduCustomRaw}”。可选：${ZHAOPIN_EDU_CUSTOM_OPTIONS.map((o) => o.label).join('|')}`,
      );
    }
    const ai = ZHAOPIN_EDU_CUSTOM_OPTIONS.findIndex((o) => o.label === a);
    const bi = ZHAOPIN_EDU_CUSTOM_OPTIONS.findIndex((o) => o.label === b);
    if (ai < 0 || bi < 0) throw new Error(`智联搜索 --edu-custom 无法识别：“${eduCustomRaw}”`);
    if (ai > bi) {
      throw new Error(
        `智联搜索 --edu-custom 区间顺序无效：“${eduCustomRaw}”。学历顺序应为：${ZHAOPIN_EDU_CUSTOM_OPTIONS.map((o) => o.label).join(' → ')}`,
      );
    }
    const picked = ZHAOPIN_EDU_CUSTOM_OPTIONS.slice(ai, bi + 1).map((o) => ({ label: o.label, value: o.value }));
    return { realVal: picked, customValue: clone(picked), value: '999' };
  }
  const raw = String(normalizedDegree ?? '').trim();
  if (!raw || raw === '不限') return null;
  if (ZHAOPIN_EDU_PRESETS[raw]) return clone(ZHAOPIN_EDU_PRESETS[raw]);
  if (raw === '博士') {
    const picked = [{ label: '博士', value: '1' }];
    return { realVal: picked, customValue: clone(picked), value: '999' };
  }
  throw new Error(`智联搜索 --edu 取值无效：“${normalizedDegree}”。可选：大专及以上|本科及以上|硕士及以上|博士，或使用 --edu-custom`);
}

export function buildSchoolNaturesState(raw) {
  const tokens = splitTokens(raw);
  if (!tokens.length) return [];
  if (tokens.some((t) => t === '不限')) {
    if (tokens.length > 1) throw new Error('智联搜索 --school 中“不限”不能与其他值同时使用');
    return [];
  }
  const map = new Map();
  for (const o of ZHAOPIN_SCHOOL_NATURES) {
    map.set(o.label, o);
    map.set(o.value, o);
    map.set(o.label.toLowerCase(), o);
  }
  const aliases = {
    '统招': '统招',
    '全日制': '统招',
    '统招全日制': '统招',
    '985院校': '985',
    '211院校': '211',
    '双一流院校': '双一流',
    '海外': '海外院校',
    '留学': '海外院校',
    '海归': '海外院校',
  };
  const out = [];
  const seen = new Set();
  for (const t of tokens) {
    const k = aliases[t] || t;
    const item = map.get(k) || map.get(k.toLowerCase());
    if (!item) {
      throw new Error(
        `智联搜索 --school 取值无效：“${t}”。可选：${ZHAOPIN_SCHOOL_NATURES.map((o) => o.label).join('|')}（可逗号分隔多选）`,
      );
    }
    if (!seen.has(item.value)) {
      seen.add(item.value);
      out.push({ label: item.label, value: item.value });
    }
  }
  return out;
}

function expEndpointFromPreset(label, value, extra = {}) {
  return { label, value: String(value), ...extra };
}

export function buildExperienceState(exp) {
  if (!exp || exp.mode === 'none' || !exp.value) return [];
  if (exp.mode === 'preset') {
    const v = exp.value;
    if (v === '无经验') {
      return [[
        { label: '无经验', value: '0' },
        { label: '无经验', value: '0' },
      ]];
    }
    if (v === '在校/应届生') {
      const o = { label: '在校/应届生', value: 'fresh', isGraduation: true, minGraduationYear: 2026, maxGraduationYear: 2030 };
      return [[clone(o), clone(o)]];
    }
    if (v === '26年毕业' || v === '27年毕业') {
      const year = v === '26年毕业' ? 2026 : 2027;
      const o = { label: v, value: `grad${year}`, isGraduation: true, minGraduationYear: year, maxGraduationYear: year };
      return [[clone(o), clone(o)]];
    }
    const preset = {
      '1-3年': ['1', '3'],
      '3-5年': ['3', '5'],
      '5-10年': ['5', '10'],
    }[v];
    if (!preset) throw new Error(`智联搜索 --exp 取值无效：“${v}”`);
    return [[
      expEndpointFromPreset(`${preset[0]}年`, preset[0]),
      expEndpointFromPreset(`${preset[1]}年`, preset[1]),
    ]];
  }
  const parts = String(exp.value).split('-').map((s) => s.trim());
  if (parts.length !== 2) throw new Error(`智联搜索 --exp 区间无效：“${exp.value}”`);
  const endpoint = (p, index) => {
    if (p === '不限' || p === '') return { label: '不限', value: '', ...(index === 0 ? { source: 'custom' } : {}) };
    if (p === '0' || p === '无经验') return { label: '无经验', value: '0', ...(index === 0 ? { source: 'custom' } : {}) };
    const n = Number(p);
    if (!Number.isFinite(n)) throw new Error(`智联搜索 --exp 区间端点无法识别：“${p}”`);
    return { label: `${n}年`, value: String(n), ...(index === 0 ? { source: 'custom' } : {}) };
  };
  return [[endpoint(parts[0], 0), endpoint(parts[1], 1)]];
}

export function buildAgeState(age) {
  if (!age || age.mode === 'none' || !age.value) return [];
  if (age.mode === 'preset') {
    if (age.value === '40岁及以上') return [{ label: '40岁', value: '40' }];
    const preset = ZHAOPIN_AGE_PRESETS[age.value];
    if (!preset) throw new Error(`智联搜索 --age 取值无效：“${age.value}”`);
    const low = Number(preset[0]);
    if (preset[1] === '不限') return [{ label: `${low}岁`, value: String(low) }];
    const high = Number(preset[1]);
    return [
      { label: `${low}岁`, value: String(low) },
      { label: `${high}岁`, value: String(high) },
    ];
  }
  const parts = String(age.value).split(',').map((s) => s.trim());
  if (parts.length !== 2) throw new Error(`智联搜索 --age 区间无效：“${age.value}”`);
  const [lowRaw, highRaw] = parts;
  const low = lowRaw === '不限' ? 16 : Number(lowRaw);
  if (!Number.isInteger(low) || low < 16 || low > 65) {
    throw new Error(`智联搜索 --age 区间无效：“${age.value}”（页面可选年龄 16-65）`);
  }
  if (highRaw === '不限') {
    return [{ label: `${low}岁`, value: String(low) }];
  }
  const high = Number(highRaw);
  if (!Number.isInteger(high) || high < 16 || high > 65 || high < low) {
    throw new Error(`智联搜索 --age 区间无效：“${age.value}”（页面可选年龄 16-65）`);
  }
  return [
    { label: `${low}岁`, value: String(low) },
    { label: `${high}岁`, value: String(high) },
  ];
}

function parseAmountToken(token, fallbackUnit) {
  let t = String(token ?? '').trim().replace(/\s+/g, '');
  if (!t) return null;
  if (t === '不限') return { unlimited: true };
  let unit = fallbackUnit || '';
  const m = t.match(/^(\d+(?:\.\d+)?)(万|千|k|K|元)?$/);
  if (!m) {
    const exact = ZHAOPIN_SALARY_OPTIONS.find((o) => o.label === t);
    if (exact) return { exactOption: exact };
    throw new Error(`智联搜索 --salary 金额无法识别：“${token}”`);
  }
  const num = Number(m[1]);
  if (m[2]) unit = m[2];
  const mult = unit === '万' ? 10000 : unit === '千' || unit === 'k' || unit === 'K' ? 1000 : 1;
  return { yuan: Math.round(num * mult), unit };
}

export function normalizeZhaopinSalaryState(raw) {
  const token = String(raw ?? '').trim();
  if (!token || token === '不限') return [];
  const parts = token.replace(/\s+/g, '').replace(/[～~至到]/g, '-').split('-');
  if (parts.length !== 2) {
    throw new Error(`智联搜索 --salary 格式无效：“${raw}”。应写为 18K-30K / 1.8万-3万 / 1万-2万`);
  }
  let first = parseAmountToken(parts[0], '');
  const fallbackUnit = first && first.unit ? first.unit : '';
  let second = parseAmountToken(parts[1], fallbackUnit);
  if (
    first &&
    !first.exactOption &&
    !first.unlimited &&
    !first.unit &&
    second &&
    second.unit
  ) {
    first = parseAmountToken(parts[0], second.unit);
  }
  const resolveOption = (parsed, side) => {
    if (!parsed) throw new Error(`智联搜索 --salary ${side}不能为空`);
    if (parsed.exactOption) return parsed.exactOption;
    if (parsed.unlimited) {
      if (side === '下限') return ZHAOPIN_SALARY_OPTIONS[0];
      return ZHAOPIN_SALARY_OPTIONS[ZHAOPIN_SALARY_OPTIONS.length - 1];
    }
    const target = parsed.yuan;
    if (side === '下限' && target <= 0) return ZHAOPIN_SALARY_OPTIONS[0];
    const match = ZHAOPIN_SALARY_OPTIONS.find((o) => Number(o.values.upperLimit) === target);
    if (!match) {
      const allowed = ZHAOPIN_SALARY_OPTIONS.filter((o) => o.label !== '1千以下').map((o) => o.label).join(' / ');
      throw new Error(`智联搜索 --salary ${side}没有对应的平台档位：“${side === '下限' ? parts[0] : parts[1]}”。平台可选档位：${allowed}`);
    }
    return match;
  };
  const start = resolveOption(first, '下限');
  const end = resolveOption(second, '上限');
  const si = ZHAOPIN_SALARY_OPTIONS.findIndex((o) => o.value === start.value);
  const ei = ZHAOPIN_SALARY_OPTIONS.findIndex((o) => o.value === end.value);
  if (si > ei) throw new Error(`智联搜索 --salary 下限不能高于上限：“${raw}”`);
  return [clone(start), clone(end)];
}

export function normalizeZhaopinGenderState(raw) {
  const t = String(raw ?? '').trim();
  if (!t || t === '不限') return null;
  const map = {
    '男': { label: '男', value: '1' },
    '男性': { label: '男', value: '1' },
    'M': { label: '男', value: '1' },
    'm': { label: '男', value: '1' },
    '1': { label: '男', value: '1' },
    '女': { label: '女', value: '2' },
    '女性': { label: '女', value: '2' },
    'F': { label: '女', value: '2' },
    'f': { label: '女', value: '2' },
    '2': { label: '女', value: '2' },
  };
  if (!map[t]) throw new Error(`智联搜索 --gender 取值无效：“${raw}”。可选：男|女|不限`);
  return map[t];
}

export function classifyZhaopinCareerStatus(raw) {
  const label = String(raw ?? '').trim();
  if (!label) return { group: null, groupValue: null, cardStatuses: [] };
  const found = ZHAOPIN_CAREER_STATUS_GROUPS.find((g) => g.cardStatuses.includes(label));
  if (!found) return { group: null, groupValue: null, cardStatuses: [] };
  return {
    group: found.label,
    groupValue: found.value,
    cardStatuses: [...found.cardStatuses],
  };
}

export function describeZhaopinStatusScope(states) {
  return (states || []).map((state) => {
    const label = typeof state === 'string' ? state : state?.label;
    const found = ZHAOPIN_CAREER_STATUS_GROUPS.find((g) => g.label === label);
    if (!found) return null;
    return { label: found.label, value: found.value, cardStatuses: [...found.cardStatuses] };
  }).filter(Boolean);
}

export function normalizeZhaopinStatusState(raw) {
  const tokens = splitTokens(raw);
  if (!tokens.length || tokens.some((t) => t === '不限')) return [];
  const map = new Map();
  for (const o of ZHAOPIN_STATUS_OPTIONS) {
    map.set(o.label, o);
    map.set(o.value, o);
  }
  const out = [];
  const seen = new Set();
  for (const t of tokens) {
    const item = map.get(t);
    if (!item) {
      throw new Error(
        `智联搜索 --status 取值无效：“${t}”。可选：${ZHAOPIN_STATUS_OPTIONS.map((o) => o.label).join('|')}（可逗号分隔，最多 3 项）。平台按 4 组筛选：在职-正在找工作 包含 在职/在校，离职-正在找工作 包含 离职/离校，其余两组同样包含 在校 变体；卡片 careerStatus 保留原始文案。`,
      );
    }
    if (!seen.has(item.value)) {
      seen.add(item.value);
      out.push({ label: item.label, value: item.value });
    }
  }
  if (out.length > 3) throw new Error('智联搜索 --status 最多选择 3 项');
  return out;
}

export function normalizeZhaopinSortState(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return clone(ZHAOPIN_SORT_OPTIONS[0]);
  const key = t.toLowerCase();
  const found = ZHAOPIN_SORT_OPTIONS.find(
    (o) => o.label === t || o.key === key || o.value.toLowerCase() === key,
  );
  if (!found) {
    throw new Error(`智联搜索 --sort 取值无效：“${raw}”。可选：${ZHAOPIN_SORT_OPTIONS.map((o) => o.label).join('|')}`);
  }
  return clone(found);
}

export function normalizeSelectorState(kind, raw) {
  const def = ZHAOPIN_SELECTOR_DEFS[kind];
  if (!def) throw new Error(`未知选择器：${kind}`);
  const t = String(raw ?? '').trim();
  if (!t || t === '不限') return null;
  const low = t.toLowerCase();
  const found = def.options.find(
    (o) => o.label === t || String(o.value).toLowerCase() === low,
  );
  if (!found) {
    throw new Error(`智联搜索 --${kind} 取值无效：“${raw}”。可选：${def.options.map((o) => o.label).join('|')}（或不传/传不限）`);
  }
  return { label: found.label, value: found.value };
}

export function normalizeOtherChattedState(raw, { hasJob = false } = {}) {
  const t = String(raw ?? '').trim();
  if (!t || t === '不限') return { label: '不限', value: 'DONT_FILTER' };
  const found = ZHAOPIN_OTHER_CHATTED_OPTIONS.find(
    (o) => o.label === t || o.value === t || o.aliases.includes(t),
  );
  if (!found) {
    throw new Error(
      `智联搜索 --other-chatted 取值无效：“${raw}”。可选：${ZHAOPIN_OTHER_CHATTED_OPTIONS.map((o) => o.label).join('|')}`,
    );
  }
  if (found.needsJob && !hasJob) {
    throw new Error(`智联搜索 --other-chatted “${found.label}” 需要先指定 --job`);
  }
  return { label: found.label, value: found.value };
}

export function normalizeActiveState(label) {
  const t = String(label ?? '').trim();
  if (!t || t === '不限') return null;
  const value = ZHAOPIN_ACTIVE_MAP[t];
  if (!value) throw new Error(`智联搜索 --active 取值无效：“${label}”`);
  return { label: t, value };
}

export function buildDefaultCondition(overrides = {}) {
  const base = {
    expectedCityIds: [],
    job: null,
    keyword: '',
    keywordTagList: [],
    jobKW: '',
    orgKW: '',
    schoolKW: '',
    majorKW: '',
    educations: null,
    schoolNatures: [],
    workYears: [],
    age: [],
    expectedSalary: [],
    activeTime: { label: '近3天', value: 3 },
    careerStates: [],
    expectedJobTypes: [],
    expectedIndustries: [],
    currentJobTypes: [],
    currentIndustries: [],
    currentCityIds: [],
    gender: null,
    resumeLanguage: null,
    includingAvatar: null,
    resumeLevels: null,
    languageSkills: [],
    huKouCityIds: [],
    filteringChatted: false,
    filteringRead: false,
    filteringDownloaded: false,
    sort: clone(ZHAOPIN_SORT_OPTIONS[0]),
    pageNo: 1,
    pageSize: 20,
    filteringOtherChattedType: 'DONT_FILTER',
    matchLatestWorkExperience: false,
    jobHopping: null,
  };
  return { ...base, ...overrides };
}

/* ----------------------------- 树解析 ----------------------------- */

function normLabel(s) {
  return String(s || '').replace(/\s+/g, '').toLowerCase();
}

function stripRegionSuffix(s) {
  return String(s || '').replace(/(市|区|县|省|特别行政区)$/g, '');
}

function buildRegionIndex(tree) {
  const records = [];
  const walk = (nodes, path, inheritedRegionType) => {
    for (const n of nodes || []) {
      const label = String(n.label || '').trim();
      if (!label) continue;
      if (label === '不限' || label === '热门') continue;
      const isWhole = /^全/.test(label) && n.value === (path[path.length - 1]?.value);
      if (isWhole) continue;
      const regionType = n.regionType || inheritedRegionType;
      const node = {
        value: n.value,
        label,
        fullName: n.fullName || '',
        regionType,
      };
      const curPath = [...path, { label, value: n.value, regionType }];
      if (regionType || !(n.children && n.children.length)) {
        records.push({ node, path: curPath, labels: curPath.map((p) => p.label) });
      }
      if (n.children && n.children.length) {
        walk(n.children, curPath, regionType);
      }
    }
  };
  walk(tree || [], [], null);
  return records;
}

function regionMatches(record, token) {
  const t = String(token || '').trim().replace(/\s+/g, '');
  if (!t) return false;
  const label = record.node.label;
  const fullName = record.node.fullName;
  const tv = normLabel(t);
  if (normLabel(label) === tv || normLabel(fullName) === tv) return true;
  if (stripRegionSuffix(label) === t || stripRegionSuffix(fullName) === t) return true;
  const pathJoin = record.labels.join('');
  if (normLabel(pathJoin) === tv) return true;
  const pathWithSep = record.labels.join('-');
  const tSep = t.replace(/[>＞/\\]/g, '-');
  if (normLabel(pathWithSep) === normLabel(tSep)) return true;
  return false;
}

export function resolveRegionTree(tree, raw, { maxCount = 10, includeRegionType = false } = {}) {
  const tokens = splitTokens(raw);
  if (!tokens.length || (tokens.length === 1 && /^(不限|全国)$/.test(tokens[0]))) return [];
  if (tokens.length > maxCount) throw new Error(`智联搜索城市筛选最多选择 ${maxCount} 项（收到 ${tokens.length} 项）`);
  const records = buildRegionIndex(tree);
  const out = [];
  const seen = new Set();
  for (const token of tokens) {
    let t = token;
    if (/^全/.test(t) && t.length > 1) t = t.slice(1);
    const matches = records.filter((r) => regionMatches(r, t));
    const dedup = new Map();
    for (const m of matches) {
      const k = `${m.node.value}|${m.node.label}|${m.node.regionType || ''}`;
      if (!dedup.has(k)) dedup.set(k, m);
    }
    const candidates = [...dedup.values()];
    if (!candidates.length) {
      throw new Error(`智联搜索城市筛选未找到：“${token}”。请使用平台可选的城市/区县名（如 深圳、成都、宝安区）`);
    }
    if (candidates.length > 1) {
      const lines = candidates.slice(0, 12).map((c) => `  ${c.labels.join(' > ')}（${c.node.regionType || 'REGION'}:${c.node.value}）`);
      throw new Error(`智联搜索城市筛选“${token}”匹配多个地区，请用省份-城市-区县路径消歧：\n${lines.join('\n')}`);
    }
    const { node } = candidates[0];
    const item = includeRegionType
      ? { value: node.value, label: node.label, regionType: node.regionType || '' }
      : { value: node.value, label: node.label };
    const key = `${item.value}|${item.label}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

function flattenSelectableTree(tree, { maxDepth = 5 } = {}) {
  const records = [];
  const walk = (nodes, path, depth = 0) => {
    if (depth > maxDepth) return;
    for (const n of nodes || []) {
      const label = String(n.label || '').trim();
      if (!label) continue;
      const curPath = [...path, { label, value: n.value }];
      const children = Array.isArray(n.children) ? n.children : [];
      const nonEmptyChildren = children.filter((c) => String(c?.label || '').trim());
      if (!nonEmptyChildren.length && label !== '全部') {
        records.push({ node: { value: n.value, label }, path: curPath, labels: curPath.map((p) => p.label) });
      } else if (nonEmptyChildren.some((c) => String(c.label).trim() === '全部')) {
        const allChild = nonEmptyChildren.find((c) => String(c.label).trim() === '全部');
        records.push({
          node: { value: allChild.value !== undefined ? allChild.value : n.value, label },
          path: curPath,
          labels: curPath.map((p) => p.label),
        });
      }
      if (nonEmptyChildren.length) walk(nonEmptyChildren, curPath, depth + 1);
    }
  };
  walk(tree || [], []);
  return records;
}

function resolveSelectableName(payload, raw) {
  const tokens = splitTokens(raw);
  if (!tokens.length || (tokens.length === 1 && /^(不限|全部)$/.test(tokens[0]))) return [];
  if (tokens.length > (payload.maxCount || 3)) {
    throw new Error(`智联搜索 ${payload.flag} 最多选择 ${payload.maxCount || 3} 项（收到 ${tokens.length} 项）`);
  }
  const records = flattenSelectableTree(payload.tree);
  const out = [];
  const seen = new Set();
  for (const token of tokens) {
    const t = normLabel(token);
    const cleaned = String(token).replace(/\s+/g, '').toLowerCase();
    const matches = records.filter((r) => {
      const label = normLabel(r.node.label);
      const pathLabels = r.labels.map(normLabel);
      const pathWithGt = pathLabels.join('>');
      const pathWithSlash = r.labels.join('/');
      if (label === t) return true;
      if (pathWithGt === cleaned) return true;
      if (normLabel(pathWithSlash) === normLabel(cleaned)) return true;
      const tGt = String(token).replace(/\s+/g, '').replace(/[>＞]/g, '>').toLowerCase();
      if (tGt.includes('>') && pathWithGt === tGt) return true;
      return false;
    });
    const dedup = new Map();
    for (const m of matches) {
      const k = `${m.node.value}|${m.node.label}`;
      if (!dedup.has(k)) dedup.set(k, m);
    }
    const candidates = [...dedup.values()];
    if (!candidates.length) {
      throw new Error(`智联搜索 ${payload.flag} 未找到：“${token}”。请传入平台可选分类/职位/行业名，或用完整路径（用 > 分隔）`);
    }
    if (candidates.length > 1) {
      const lines = candidates.slice(0, 12).map((c) => `  ${c.labels.join(' > ')}（${c.node.value}）`);
      throw new Error(`智联搜索 ${payload.flag} “${token}”匹配多个类别，请用“父类 > 子类”消歧：\n${lines.join('\n')}`);
    }
    const item = { value: candidates[0].node.value, label: candidates[0].node.label };
    const key = `${item.value}|${item.label}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export function resolveJobTypeTree(tree, raw) {
  return resolveSelectableName({ tree, flag: '--job-type', maxCount: 3 }, raw);
}

export function resolveIndustryTree(tree, raw) {
  return resolveSelectableName({ tree, flag: '--industry', maxCount: 3 }, raw);
}

export function resolveLanguageSkills(raw, languageCertifications) {
  const tokens = splitTokens(raw);
  if (!tokens.length || (tokens.length === 1 && tokens[0] === '不限')) return [];
  const list = languageCertifications || [];
  const byLang = new Map();
  for (const l of list) {
    byLang.set(normLabel(l.label), l);
    byLang.set(normLabel(l.value), l);
  }
  const out = [];
  for (const token of tokens) {
    const parts = token.split(/[:：]/);
    const langToken = parts[0].trim();
    const certPart = parts.slice(1).join(':').trim();
    const lang = byLang.get(normLabel(langToken)) || list.find((l) => normLabel(l.label).includes(normLabel(langToken)));
    if (!lang) {
      throw new Error(`智联搜索 --language 未找到语言：“${langToken}”。可选：${list.map((l) => l.label).join('|')}`);
    }
    const children = Array.isArray(lang.children) ? lang.children : [];
    const certTokens = certPart ? certPart.split(/[+|]/).map((s) => s.trim()).filter(Boolean) : [];
    const resolvedChildren = [];
    if (certTokens.length) {
      if (!children.length) {
        throw new Error(`智联搜索 --language “${lang.label}”没有证书选项，请只写语言名`);
      }
      for (const ct of certTokens) {
        if (ct === '无证书要求' || ct === '无') continue;
        const cn = normLabel(ct);
        const exact = children.find((c) => normLabel(c.label) === cn || normLabel(c.value) === cn);
        const fuzzy = exact || children.find((c) => c.value !== '' && normLabel(c.label).includes(cn));
        if (!fuzzy) {
          throw new Error(
            `智联搜索 --language “${lang.label}”未找到证书：“${ct}”。可选：${children.map((c) => c.label).join('|')}`,
          );
        }
        if (!resolvedChildren.some((c) => c.value === fuzzy.value)) {
          resolvedChildren.push({ label: fuzzy.label, value: fuzzy.value });
        }
      }
    }
    const item = { value: lang.value, label: lang.label };
    if (resolvedChildren.length) item.children = resolvedChildren;
    const existing = out.find((x) => x.value === item.value);
    if (existing) {
      if (item.children?.length) {
        existing.children = existing.children || [];
        for (const c of item.children) {
          if (!existing.children.some((x) => x.value === c.value)) existing.children.push(c);
        }
      }
    } else {
      out.push(item);
    }
  }
  return out;
}

/* --------------------------- 回显校验 --------------------------- */

function valuesOf(list) {
  return (list || []).map((x) => (x && typeof x === 'object' ? x.value : x));
}

export function buildExpectedPayloadChecks(condition) {
  const checks = [];
  const add = (name, expected) => checks.push({ name, expected });
  const pushIfNonEmpty = (name, arr) => {
    if (arr && arr.length) add(name, arr);
  };

  pushIfNonEmpty('expectedCityIds', valuesOf(condition.expectedCityIds));
  pushIfNonEmpty('currentCityIds', valuesOf(condition.currentCityIds));
  pushIfNonEmpty('huKouCityIds', valuesOf(condition.huKouCityIds));
  pushIfNonEmpty('newExpectedJobTypes', valuesOf(condition.expectedJobTypes));
  pushIfNonEmpty('newCurrentJobTypes', valuesOf(condition.currentJobTypes));
  pushIfNonEmpty('expectedIndustries', valuesOf(condition.expectedIndustries));
  pushIfNonEmpty('currentIndustries', valuesOf(condition.currentIndustries));

  if (condition.keywordTagList && condition.keywordTagList.length) {
    add('keywordIntentions', condition.keywordTagList.filter((x) => x && x.keyword).map((x) => ({ keyword: x.keyword })));
  }

  const adv = [];
  if (condition.jobKW) adv.push({ key: 'JOB', value: condition.jobKW });
  if (condition.orgKW) adv.push({ key: 'ORG', value: condition.orgKW });
  if (condition.schoolKW) adv.push({ key: 'SCHOOL', value: condition.schoolKW });
  if (adv.length) {
    add('conditions', adv.map((a) => ({ exactMatch: false, key: a.key, values: [a.value] })));
  }
  if (condition.majorKW) add('majorNames', condition.majorKW);

  if (condition.educations) {
    const edu = condition.educations;
    const vals = edu.value === '999'
      ? valuesOf(edu.realVal)
      : (Array.isArray(edu.realVal) ? edu.realVal.map(String) : []);
    if (vals.length) add('educations', vals);
  }
  pushIfNonEmpty('schoolNatures', valuesOf(condition.schoolNatures));

  const workYears = [];
  const graduationYears = [];
  for (const range of condition.workYears || []) {
    const arr = Array.isArray(range) ? range : [];
    if (!arr.length) continue;
    if (arr.some((x) => x && x.isGraduation)) {
      const g = arr.find((x) => x && x.isGraduation);
      graduationYears.push({ minGraduationYear: g.minGraduationYear, maxGraduationYear: g.maxGraduationYear });
    } else {
      const first = arr[0] || {};
      const last = arr[arr.length - 1] || {};
      const min = first.label === '不限' || first.value === '' ? 0 : Number(first.value);
      const max = last.label === '不限' || last.value === '' ? 99 : Number(last.value);
      workYears.push({ minWorkYears: min, maxWorkYears: max });
    }
  }
  pushIfNonEmpty('workYears', workYears);
  pushIfNonEmpty('graduationYears', graduationYears);

  if (condition.age && condition.age.length) {
    const first = condition.age[0];
    const last = condition.age[condition.age.length - 1];
    add('minAge', Number(first.value));
    add('maxAge', condition.age.length > 1 ? Number(last.value) : 70);
  }
  if (condition.expectedSalary && condition.expectedSalary.length) {
    const start = condition.expectedSalary[0];
    const end = condition.expectedSalary[1];
    if (start) add('expectedSalaryMin', Number(start.values?.lowerLimit ?? 0));
    if (end) add('expectedSalaryMax', Number(end.values?.upperLimit ?? 0));
  }
  if (condition.activeTime) add('activeTime', Number(condition.activeTime.value));
  pushIfNonEmpty('careerStates', valuesOf(condition.careerStates));
  if (condition.gender) add('gender', condition.gender.value);
  if (condition.resumeLevels) add('resumeLevels', [condition.resumeLevels.value]);
  if (condition.includingAvatar !== null && condition.includingAvatar !== undefined) {
    add('includingAvatar', condition.includingAvatar.value);
  }
  if (condition.resumeLanguage) add('resumeLanguage', condition.resumeLanguage.value);
  if (condition.jobHopping) add('jobHopping', [condition.jobHopping.value]);
  if (condition.languageSkills && condition.languageSkills.length) {
    add('languageCertificates', condition.languageSkills.map((l) => ({
      language: l.value,
      certificates: (l.children || []).map((c) => c.value).filter((v) => v !== ''),
    })));
  }

  add('filteringChatted', !!condition.filteringChatted);
  add('filteringRead', !!condition.filteringRead);
  add('filteringDownloaded', !!condition.filteringDownloaded);
  add('matchLatestWorkExperience', !!condition.matchLatestWorkExperience);
  add('filteringOtherChattedType', condition.filteringOtherChattedType || 'DONT_FILTER');
  add('sort', condition.sort?.value || 'COMPLEX');
  add('pageNo', Number(condition.pageNo) || 1);
  add('pageSize', Number(condition.pageSize) || 20);
  if (condition.job?.value) add('jobNumber', condition.job.value);
  return checks;
}

function eqValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => eqValue(v, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
    return ka.every((k) => eqValue(a[k], b[k]));
  }
  return false;
}

export function describeVueEchoMismatches(condition, payload) {
  const mismatches = [];
  if (!payload || typeof payload !== 'object') return ['未收到搜索请求回显'];
  const checks = buildExpectedPayloadChecks(condition);
  for (const { name, expected } of checks) {
    let actual;
    if (name === 'sort') actual = payload.sort?.type;
    else if (name === 'keywordIntentions') actual = payload.keywordIntentions;
    else if (name === 'conditions') {
      actual = (payload.conditions || []).map((c) => ({
        exactMatch: c.exactMatch,
        key: c.key,
        values: c.values,
      }));
    } else if (name === 'languageCertificates') actual = payload.languageCertificates;
    else actual = payload[name];
    if (!eqValue(actual, expected)) {
      mismatches.push(`${name}: 期望=${JSON.stringify(expected)} 实际=${JSON.stringify(actual)}`);
    }
  }
  if (!condition.job?.value && payload.jobNumber) {
    mismatches.push(`jobNumber: 期望=无（不限职位） 实际=${JSON.stringify(payload.jobNumber)}`);
  }
  return mismatches;
}

/* --------------------------- 页面脚本 --------------------------- */

export function summarizeExpressionForError(expression) {
  const text = String(expression || '').replace(/\s+/g, ' ').trim();
  if (!text) return '(empty)';
  return text.length > 180 ? `${text.slice(0, 177)}...` : text;
}

export function isSearchTimeoutMessage(message) {
  const text = String(message || '');
  return /CDP Runtime\.evaluate 超时|Runtime\.evaluate 超时|等待智联搜索完成超时|等待智联翻页搜索完成超时/.test(text);
}

export function zhaopinPageApplySearch(opts) {
  return (async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const store = window.$store;
    if (!store || !store.state || !store.state.search) {
      return { ok: false, reason: '页面缺少智联搜索 Vuex 状态（请先打开智联搜索页 /app/search）' };
    }
    const cond = opts.condition;
    const timeoutMs = Number(opts.timeoutMs) || 45000;
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    try {
      store.commit('search/setIsEverMunualSearch', true);
      store.commit('search/setAutoSearchGrey', false);
      store.commit('search/setActiveJob', opts.activeJob || {});
      store.commit('search/setLastSelectedJob', {});
      store.commit('search/overrideSearchCondition', cond);
    } catch (e) {
      return { ok: false, reason: `写入搜索条件失败：${String(e && e.message || e)}` };
    }
    // 页面部分筛选组件对 store 有 watcher，可能自动触发一次搜索；先让它安静下来。
    await sleep(Math.min(600, Math.max(0, deadline - Date.now())));
    while (Date.now() < deadline && store.state.search.isSearching) await sleep(250);
    await sleep(Math.min(200, Math.max(0, deadline - Date.now())));

    const before = {
      times: store.state.search.searchTimes,
      uuid: store.state.search.uuidForSameConditions,
    };
    try {
      store.dispatch('search/updateSearchCondition', {
        actionType: 'override',
        condition: cond,
        doSearch: true,
      });
    } catch (e) {
      return { ok: false, reason: `触发搜索失败：${String(e && e.message || e)}` };
    }

    let payload = null;
    let lastError = null;
    while (Date.now() < deadline) {
      await sleep(300);
      const s = store.state.search;
      if (s.searchError) lastError = s.searchError;
      const changed = s.searchTimes !== before.times || s.uuidForSameConditions !== before.uuid;
      if (!s.isSearching && changed && s.searchPayload && !s.searchError) {
        payload = s.searchPayload;
        break;
      }
    }
    if (!payload) {
      const s = store.state.search;
      return {
        ok: false,
        reason: `等待智联搜索完成超时${lastError ? `：${JSON.stringify(lastError)}` : ''}`,
        state: {
          isSearching: s.isSearching,
          searchTimes: s.searchTimes,
          searchError: s.searchError,
          stage: s.isSearching ? 'isSearching-stuck' : 'waiting-result',
          timeoutMs,
          elapsedMs: Date.now() - startedAt,
        },
      };
    }
    const expectedList = Array.isArray(store.state.search.searchList)
      ? store.state.search.searchList.length
      : 0;
    const cardDeadline = Math.min(deadline + 5000, Date.now() + 5000);
    for (let i = 0; i < 40 && Date.now() < cardDeadline; i += 1) {
      const cards = document.querySelectorAll('.search-resume-item-wrap').length;
      if ((expectedList === 0 && cards === 0) || (expectedList > 0 && cards >= expectedList)) break;
      await sleep(300);
    }
    await sleep(300);
    const s = store.state.search;
    return {
      ok: true,
      payload: s.searchPayload,
      condition: s.searchCondition,
      total: s.total,
      foundTotal: s.foundTotal,
      searchTimes: s.searchTimes,
      uuid: s.uuidForSameConditions,
      listCount: Array.isArray(s.searchList) ? s.searchList.length : 0,
      cardCount: document.querySelectorAll('.search-resume-item-wrap').length,
    };
  })();
}

export function zhaopinPageGotoPage(opts) {
  return (async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const store = window.$store;
    if (!store || !store.state || !store.state.search) {
      return { ok: false, reason: '页面缺少智联搜索 Vuex 状态（请先打开智联搜索页 /app/search）' };
    }
    const timeoutMs = Number(opts.timeoutMs) || 45000;
    const startedAt = Date.now();
    const deadline = startedAt + timeoutMs;
    const patch = { ...(opts.patch || {}), pageNo: Number(opts.pageNo) || 1 };
    if (opts.pageSize) patch.pageSize = Number(opts.pageSize);
    try {
      store.commit('search/setIsEverMunualSearch', true);
      store.commit('search/setAutoSearchGrey', false);
      const curCond = store.state.search.searchCondition || {};
      const jobVal = curCond.job && curCond.job.value;
      if (!jobVal) {
        store.commit('search/setActiveJob', {});
      } else if (!store.state.search.activeJob || store.state.search.activeJob.jobNumber !== jobVal) {
        store.commit('search/setActiveJob', {
          jobNumber: jobVal,
          jobTitle: (curCond.job && curCond.job.label) || '',
          jobNumbers: [jobVal],
        });
      }
      if (opts.activeJob) store.commit('search/setActiveJob', opts.activeJob);
    } catch (e) {
      return { ok: false, reason: `写入翻页条件失败：${String(e && e.message || e)}` };
    }
    const before = {
      times: store.state.search.searchTimes,
      uuid: store.state.search.uuidForSameConditions,
    };
    try {
      store.dispatch('search/updateSearchCondition', {
        actionType: 'patch',
        condition: patch,
        doSearch: true,
      });
    } catch (e) {
      return { ok: false, reason: `翻页触发搜索失败：${String(e && e.message || e)}` };
    }
    let payload = null;
    let lastError = null;
    while (Date.now() < deadline) {
      await sleep(300);
      const s = store.state.search;
      if (s.searchError) lastError = s.searchError;
      const changed = s.searchTimes !== before.times || s.uuidForSameConditions !== before.uuid;
      if (!s.isSearching && changed && s.searchPayload && !s.searchError) {
        payload = s.searchPayload;
        break;
      }
    }
    if (!payload) {
      const s = store.state.search;
      return {
        ok: false,
        reason: `等待智联翻页搜索完成超时${lastError ? `：${JSON.stringify(lastError)}` : ''}`,
        state: {
          isSearching: s.isSearching,
          searchTimes: s.searchTimes,
          searchError: s.searchError,
          stage: s.isSearching ? 'isSearching-stuck' : 'waiting-result',
          timeoutMs,
          elapsedMs: Date.now() - startedAt,
        },
      };
    }
    const expectedList = Array.isArray(store.state.search.searchList)
      ? store.state.search.searchList.length
      : 0;
    const cardDeadline = Math.min(deadline + 5000, Date.now() + 5000);
    for (let i = 0; i < 40 && Date.now() < cardDeadline; i += 1) {
      const cards = document.querySelectorAll('.search-resume-item-wrap').length;
      if ((expectedList === 0 && cards === 0) || (expectedList > 0 && cards >= expectedList)) break;
      await sleep(300);
    }
    await sleep(300);
    const s = store.state.search;
    return {
      ok: true,
      payload: s.searchPayload,
      condition: s.searchCondition,
      total: s.total,
      foundTotal: s.foundTotal,
      searchTimes: s.searchTimes,
      uuid: s.uuidForSameConditions,
      listCount: Array.isArray(s.searchList) ? s.searchList.length : 0,
      cardCount: document.querySelectorAll('.search-resume-item-wrap').length,
    };
  })();
}

export function zhaopinPageReadSearchInfo() {
  const s = window.$store && window.$store.state && window.$store.state.search;
  if (!s) return null;
  return {
    condition: s.searchCondition,
    payload: s.searchPayload,
    total: s.total,
    foundTotal: s.foundTotal,
    pageNo: s.searchCondition?.pageNo || 1,
    pageSize: s.searchCondition?.pageSize || 20,
  };
}

export function zhaopinPageFindComponentInfo() {
  return {
    hasStore: !!(window.$store && window.$store.state && window.$store.state.search),
  };
}

export function zhaopinPageDismissNoviceGuide() {
  const vis = (e) => e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const poppers = Array.from(document.querySelectorAll('.novice-guide-popper')).filter(vis);
  if (!poppers.length) return { found: false, clicked: false };
  for (const p of poppers) {
    const cands = Array.from(p.querySelectorAll('button, [role="button"], a, span, div'))
      .filter((el) => {
        const t = norm(el.innerText);
        return (t === '全部跳过' || t === '跳过') && vis(el);
      })
      .sort((a, b) => a.children.length - b.children.length);
    if (cands[0]) {
      cands[0].click();
      return { found: true, clicked: true, text: norm(p.innerText).slice(0, 120) };
    }
  }
  return { found: true, clicked: false, text: norm(poppers[0].innerText).slice(0, 120) };
}

export function zhaopinPageJsClickAtPoint(opts) {
  const x = Number(opts && opts.x);
  const y = Number(opts && opts.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, reason: '无效坐标' };
  const el = document.elementFromPoint(x, y);
  if (!el) return { ok: false, reason: 'elementFromPoint 为空' };
  const mk = (type, buttons) => new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    view: typeof window !== 'undefined' ? window : undefined,
    button: 0,
    buttons,
  });
  el.dispatchEvent(mk('mousedown', 1));
  el.dispatchEvent(mk('mouseup', 0));
  el.dispatchEvent(mk('click', 0));
  return { ok: true, tag: el.tagName || '', className: String(el.className || '') };
}

export function zhaopinPageExtractCascaderOptions() {
  const vis = (e) => e && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().height > 0;
  const dlg = Array.from(document.querySelectorAll('.s-dialog')).find(vis);
  if (!dlg) return { ok: false, reason: '未找到地区/类别选择弹窗' };
  const seen = new Set();
  let comp = null;
  for (const e of [dlg, ...dlg.querySelectorAll('*')]) {
    const v = e.__vue__;
    if (!v || seen.has(v)) continue;
    seen.add(v);
    const name = v.$options?.name || v.$options?._componentTag || '';
    if (name === 'SCascader' || name === 's-cascader' || name.toLowerCase() === 'scascader') {
      comp = v;
      break;
    }
  }
  if (!comp) {
    for (const e of [dlg, ...dlg.querySelectorAll('*')]) {
      let v = e.__vue__;
      let depth = 0;
      while (v && depth < 8) {
        const name = v.$options?.name || v.$options?._componentTag || '';
        if (name === 'SCascader' || name === 's-cascader' || name.toLowerCase() === 'scascader') {
          comp = v;
          break;
        }
        v = v.$parent;
        depth += 1;
      }
      if (comp) break;
    }
  }
  if (!comp) return { ok: false, reason: '弹窗内未找到 SCascader 组件' };
  const raw = comp.$props?.options || [];
  const simplify = (nodes, depth = 0, countRef = { n: 0 }) => {
    if (depth > 6 || !Array.isArray(nodes)) return [];
    const out = [];
    for (const n of nodes) {
      if (!n || n.value === undefined || n.value === null) continue;
      if (countRef.n > 20000) break;
      countRef.n += 1;
      const node = { value: n.value, label: String(n.label || '') };
      if (n.fullName) node.fullName = String(n.fullName);
      if (n.regionType) node.regionType = String(n.regionType);
      if (n.extra && typeof n.extra === 'object') {
        node.extra = { level: n.extra.level, shortPinyin: n.extra.shortPinyin };
      }
      if (Array.isArray(n.children) && n.children.length) {
        node.children = simplify(n.children, depth + 1, countRef);
      }
      out.push(node);
    }
    return out;
  };
  return {
    ok: true,
    title: (dlg.innerText || '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 3),
    options: simplify(raw),
  };
}
