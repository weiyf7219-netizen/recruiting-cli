/**
 * 51job 搜索筛选归一化与结果卡片映射（纯函数，不碰浏览器）。
 *
 * 平台选项来自前程人才搜索页当前实际控件：
 *  学历：不限 / 大专及以上 / 本科及以上 / 硕士及以上 / 博士
 *  经验：不限 / 无经验 / 1-3年 / 3-5年 / 5-10年 / 10年及以上
 *  年龄：不限 / 22岁及以下 / 22-25岁 / 25-30岁 / 30-35岁 / 35-45岁 / 45岁及以上
 *  活跃：近1周 / 近2周 / 近1个月 / 近2个月 / 近6个月 / 近1年 / 1年及以上
 *        （页面没有「不限」，未显式设置时平台默认按「近1年」筛选）
 */

const compactFilter = (v) => String(v ?? '').trim().replace(/\s+/g, '');
const dropResult = (warning) => ({ dropped: true, value: '', warning });

function splitTokens(raw) {
  return String(raw ?? '')
    .split(/[,，、;；]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const JOB51_EDU_OPTIONS = ['不限', '大专及以上', '本科及以上', '硕士及以上', '博士'];
export const JOB51_EXP_OPTIONS = ['不限', '无经验', '1-3年', '3-5年', '5-10年', '10年及以上'];
export const JOB51_AGE_OPTIONS = ['不限', '22岁及以下', '22-25岁', '25-30岁', '30-35岁', '35-45岁', '45岁及以上'];
export const JOB51_ACTIVE_OPTIONS = ['近1周', '近2周', '近1个月', '近2个月', '近6个月', '近1年', '1年及以上'];
export const JOB51_SCHOOL_OPTIONS = ['全日制', '985', '211', '双一流', '留学经历', '在校生'];
export const JOB51_STATUS_OPTIONS = ['不限', '离职-周内到岗', '在职-月内到岗', '在职-观望机会'];
export const JOB51_GENDER_OPTIONS = ['不限', '男', '女'];

export const JOB51_EDU_CODES = {
  '不限': { degreeFrom: '', degreeTo: '' },
  '大专及以上': { degreeFrom: '5', degreeTo: '99' },
  '本科及以上': { degreeFrom: '6', degreeTo: '99' },
  '硕士及以上': { degreeFrom: '7', degreeTo: '99' },
  '博士': { degreeFrom: '8', degreeTo: '99' },
};

export const JOB51_EXP_CODES = {
  '无经验': { workYearFrom: '0', workYearTo: '0' },
  '1-3年': { workYearFrom: '1', workYearTo: '3' },
  '3-5年': { workYearFrom: '3', workYearTo: '5' },
  '5-10年': { workYearFrom: '5', workYearTo: '10' },
  '10年及以上': { workYearFrom: '10', workYearTo: '' },
};

export const JOB51_AGE_CODES = {
  '22岁及以下': { ageFrom: '', ageTo: '22' },
  '22-25岁': { ageFrom: '22', ageTo: '25' },
  '25-30岁': { ageFrom: '25', ageTo: '30' },
  '30-35岁': { ageFrom: '30', ageTo: '35' },
  '35-45岁': { ageFrom: '35', ageTo: '45' },
  '45岁及以上': { ageFrom: '45', ageTo: '' },
};

export const JOB51_SCHOOL_CODES = {
  '全日制': '5',
  '985': '2',
  '211': '3',
  '双一流': '4',
  '留学经历': '6',
  '在校生': '1',
};

export const JOB51_STATUS_CODES = {
  '离职-周内到岗': '1',
  '在职-月内到岗': '2',
  '在职-观望机会': '3',
};

export const JOB51_GENDER_CODES = {
  '男': '0',
  '女': '1',
};

export const JOB51_ACTIVE_CODES = {
  '近1周': '1',
  '近2周': '2',
  '近1个月': '3',
  '近2个月': '4',
  '近6个月': '5',
  '近1年': '6',
  '1年及以上': '7',
};

const ACTIVE_ALIAS_GROUPS = {
  '近1周': ['近1周', '近1周活跃', '近一周活跃', '一周内活跃', '本周活跃', '近7天活跃', '近7日活跃', '7天内活跃', '7日内活跃', '1周内'],
  '近2周': ['近2周', '近2周活跃', '两周内活跃', '近14天活跃', '14天内活跃', '2周内'],
  '近1个月': ['近1个月', '近1个月活跃', '近一个月活跃', '近30天活跃', '近30日活跃', '30天内活跃', '30日内活跃', '本月活跃', '1个月内活跃', '1个月内'],
  '近2个月': ['近2个月', '近2个月活跃', '两个月内活跃', '近60天活跃', '60天内活跃', '2个月内'],
  '近6个月': ['近6个月', '近6个月活跃', '半年内活跃', '近180天活跃', '180天内活跃', '6个月内'],
  '近1年': ['近1年', '近1年活跃', '近一年活跃', '一年内活跃', '1年内活跃', '近365天活跃', '365天内活跃'],
  '1年及以上': ['1年及以上', '1年以上', '1年或以上', '一年及以上', '一年以上'],
};

const JOB51_ACTIVE_ALIASES = {};
for (const [label, aliases] of Object.entries(ACTIVE_ALIAS_GROUPS)) {
  JOB51_ACTIVE_ALIASES[compactFilter(label)] = label;
  for (const a of aliases) JOB51_ACTIVE_ALIASES[compactFilter(a)] = label;
}

export function normalizeJob51Edu(raw) {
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

export function normalizeJob51Exp(raw) {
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

export function normalizeJob51Age(raw) {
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

export function normalizeJob51Active(raw) {
  const compact = compactFilter(raw);
  if (!compact) throw new Error('51job --active 不能为空');
  if (compact === '不限') return '';
  const mapped = JOB51_ACTIVE_ALIASES[compact];
  if (mapped) return mapped;
  throw new Error(`51job --active 取值无效：“${raw}”。平台可选：${JOB51_ACTIVE_OPTIONS.join('|')}（也接受 30天内活跃→近1个月、一周内活跃→近1周 等计划写法）`);
}

export function normalizeJob51School(raw) {
  const tokens = splitTokens(raw);
  if (!tokens.length) throw new Error('51job --school 不能为空');
  if (tokens.includes('不限')) {
    if (tokens.length > 1) throw new Error('51job --school 中「不限」不能与其他值同时使用');
    return [];
  }
  const alias = { '统招': '全日制', '全日制统招': '全日制' };
  const codes = [];
  for (const tok of tokens) {
    const label = alias[tok] || tok;
    if (!JOB51_SCHOOL_CODES[label]) {
      throw new Error(`51job --school 取值无效：“${tok}”。可选：${JOB51_SCHOOL_OPTIONS.join('|')}`);
    }
    const code = JOB51_SCHOOL_CODES[label];
    if (!codes.includes(code)) codes.push(code);
  }
  return codes;
}

export function normalizeJob51Gender(raw) {
  const token = String(raw ?? '').trim();
  if (!token) throw new Error('51job --gender 不能为空');
  if (token === '不限') return '';
  const map = { '男': '0', '男性': '0', '女': '1', '女性': '1' };
  if (map[token] !== undefined) return map[token];
  throw new Error(`51job --gender 取值无效：“${raw}”。可选：${JOB51_GENDER_OPTIONS.join('|')}`);
}

export function normalizeJob51Status(raw) {
  const token = String(raw ?? '').trim();
  if (!token) throw new Error('51job --status 不能为空');
  if (token === '不限') return '';
  const map = {
    '离职-周内到岗': '1',
    '在职-月内到岗': '2',
    '在职-观望机会': '3',
  };
  if (map[token]) return map[token];
  throw new Error(`51job --status 取值无效：“${raw}”。可选：${JOB51_STATUS_OPTIONS.join('|')}`);
}

const VALUE_FLAGS = new Set([
  'city', 'residence', 'edu', 'exp', 'age', 'active', 'school', 'gender', 'status',
  'industry', 'func', 'work-industry', 'work-func', 'salary', 'position', 'page', 'pages',
]);

/**
 * 解析 search 子命令参数；返回 { page, keyword, filters, position }。
 * filters 保留用户原值，归一化在 buildSearchRequest 里做。
 */
export function parseSearchArgs(rawArgs = []) {
  const filters = {};
  const positionals = [];
  let pageRaw;
  let pagesRaw;
  let position;
  for (let i = 0; i < rawArgs.length; i += 1) {
    const a = rawArgs[i];
    if (typeof a !== 'string') continue;
    if (a === '--json') continue;
    if (!a.startsWith('--')) { positionals.push(a); continue; }
    const eq = a.indexOf('=');
    const flag = eq >= 0 ? a.slice(2, eq) : a.slice(2);
    if (flag === 'json') continue;
    if (!VALUE_FLAGS.has(flag)) {
      throw new Error(`未知参数 --${flag}。可用：--city --residence --edu --exp --age --active --school --gender --status --industry --func --work-industry --work-func --salary --position --page --pages`);
    }
    let value;
    if (eq >= 0) {
      value = a.slice(eq + 1);
    } else {
      const next = rawArgs[i + 1];
      if (next === undefined || (typeof next === 'string' && next.startsWith('--'))) throw new Error(`--${flag} 缺少参数`);
      value = next;
      i += 1;
    }
    if (String(value) === '') throw new Error(`--${flag} 不能为空`);
    if (flag === 'page') pageRaw = value;
    else if (flag === 'pages') pagesRaw = value;
    else if (flag === 'position') position = value;
    else filters[flag] = value;
  }
  let page = 1;
  if (pageRaw !== undefined) {
    page = Number(pageRaw);
    if (!Number.isInteger(page) || page < 1) throw new Error('--page 必须是正整数');
  }
  let pages;
  if (pagesRaw !== undefined) {
    pages = Number(pagesRaw);
    if (!Number.isInteger(pages) || pages < 1) throw new Error('--pages 必须是正整数');
  }
  return {
    page,
    keyword: positionals.join(' ').trim(),
    filters,
    position,
    ...(pages !== undefined ? { pages } : {}),
  };
}

/**
 * 把用户参数归一化成搜索页可执行的 spec，并返回 appliedFilters / warnings。
 * spec.filters 里的字段已经映射为页面字段值：
 *  edu -> {degreeFrom,degreeTo}  exp -> {workYearFrom,workYearTo}  age -> {ageFrom,ageTo}
 *  active -> 页面 code  school -> code 数组  gender/status -> 页面 code
 *  city/residence/industry/workIndustry/func/workFunc -> 原始名称数组，由页面按页面字典解析
 */
export function buildSearchRequest({ keyword = '', page = 1, filters = {}, position } = {}) {
  const warnings = [];
  const specFilters = {};
  const appliedFilters = {};
  const jobScope = position == null ? '' : String(position).trim();

  if (!keyword) throw new Error('51job search 需要关键词（--position 只用于限定职位范围，不能单独使用）');

  if (filters.city !== undefined) {
    const tokens = splitTokens(filters.city);
    if (!tokens.length) throw new Error('51job --city 不能为空');
    specFilters.city = tokens;
    appliedFilters.city = tokens.join(',');
  }
  if (filters.residence !== undefined) {
    const tokens = splitTokens(filters.residence);
    if (!tokens.length) throw new Error('51job --residence 不能为空');
    specFilters.residence = tokens;
    appliedFilters.residence = tokens.join(',');
  }
  if (filters.edu !== undefined) {
    const edu = normalizeJob51Edu(filters.edu);
    if (edu !== '不限') {
      specFilters.edu = JOB51_EDU_CODES[edu];
      appliedFilters.edu = edu;
    }
  }
  if (filters.exp !== undefined) {
    const r = normalizeJob51Exp(filters.exp);
    if (r.dropped) warnings.push(r.warning);
    else if (r.value !== '不限') {
      specFilters.exp = JOB51_EXP_CODES[r.value];
      appliedFilters.exp = r.value;
    }
  }
  if (filters.age !== undefined) {
    const r = normalizeJob51Age(filters.age);
    if (r.dropped) warnings.push(r.warning);
    else if (r.value !== '不限') {
      specFilters.age = JOB51_AGE_CODES[r.value];
      appliedFilters.age = r.value;
    }
  }
  if (filters.school !== undefined) {
    const codes = normalizeJob51School(filters.school);
    if (codes.length) {
      specFilters.school = codes;
      appliedFilters.school = filters.school;
    }
  }
  if (filters.gender !== undefined) {
    const code = normalizeJob51Gender(filters.gender);
    if (code) {
      specFilters.gender = code;
      appliedFilters.gender = String(filters.gender).trim();
    }
  }
  if (filters.status !== undefined) {
    const code = normalizeJob51Status(filters.status);
    if (code) {
      specFilters.status = code;
      appliedFilters.status = String(filters.status).trim();
    }
  }
  if (filters.active !== undefined) {
    const active = normalizeJob51Active(filters.active);
    if (active) {
      specFilters.active = JOB51_ACTIVE_CODES[active];
      appliedFilters.active = active;
    } else {
      appliedFilters.active = '近1年（平台默认）';
      warnings.push('51job 活跃度没有「不限」选项，未显式设置，平台默认按「近1年」筛选');
    }
  } else {
    appliedFilters.active = '近1年（平台默认）';
  }

  for (const [flag, specKey, appliedKey] of [
    ['industry', 'industry', 'industry'],
    ['func', 'func', 'func'],
    ['work-industry', 'workIndustry', 'workIndustry'],
    ['work-func', 'workFunc', 'workFunc'],
  ]) {
    if (filters[flag] === undefined) continue;
    const tokens = splitTokens(filters[flag]);
    if (!tokens.length) throw new Error(`51job --${flag} 不能为空`);
    specFilters[specKey] = tokens;
    appliedFilters[appliedKey] = tokens.join(',');
  }

  if (filters.salary !== undefined) {
    warnings.push('51job 期望月薪在页面是固定档位，未传给平台，请用本地硬筛');
  }

  return {
    spec: { keyword, page, filters: specFilters, position: jobScope || undefined },
    appliedFilters: jobScope ? { ...appliedFilters, position: jobScope } : appliedFilters,
    warnings,
  };
}

const stripTags = (v) => String(v ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim();
const cleanText = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function parseYears(base) {
  const raw = cleanText(base.work_year_value || base.work_year);
  const m = raw.match(/(\d{1,2})/);
  return m ? m[1] : undefined;
}

/**
 * 把搜索页 Vue itemsForShow 的原始项映射成统一卡片。
 */
export function mapVueItemToHit(item, index = 1) {
  const it = item || {};
  const base = it.base_info || {};
  const ji = it.job_intention || {};
  const works = Array.isArray(it.work_list) ? it.work_list : [];
  const edus = Array.isArray(it.education_list) ? it.education_list : [];
  const name = cleanText(base.resume_name);
  const job = stripTags(ji.expect_work_function_value || ji.expect_work_function || '');
  const company = stripTags(works[0] && works[0].company_name ? works[0].company_name : '');
  const city = cleanText(base.area_value || '');
  const active = cleanText(it.active_type || '');
  const age = cleanText(base.age || '');
  const exp = parseYears(base);
  const edu = cleanText(base.top_degree_value || '');
  const school = cleanText(base.top_school_name || '');
  const salary = cleanText(ji.new_expect_salary || ji.expect_salary || '');
  const expectCity = cleanText(ji.expect_job_area_value || '');
  const flag = String(it.mark_has_transmit || '') === '1' ? '已转发' : undefined;
  const tags = Array.isArray(it.label_list) ? it.label_list.map((t) => stripTags(t)).filter(Boolean) : [];
  const meta = [
    city,
    age ? `${age}岁` : '',
    exp ? `${exp}年` : '',
    edu,
    active,
    flag || '',
    salary,
  ].filter(Boolean).join(' | ');

  const userId = it.userid == null ? '' : String(it.userid);
  return {
    index,
    platform: '51job',
    platformCandidateId: userId || undefined,
    resumeId: userId || undefined,
    name: name || undefined,
    job: job || undefined,
    company: company || undefined,
    meta,
    salary: salary || undefined,
    city: city || undefined,
    expectCity: expectCity || undefined,
    active: active || undefined,
    flag,
    age: age || undefined,
    exp,
    edu: edu || undefined,
    school: school || undefined,
    tags,
    summary: cleanText(it.resumeSlicing || '') || undefined,
    education: edus.map((e) => ({
      start_time: e.start_time || '',
      end_time: e.end_time || '',
      school: cleanText(e.school || ''),
      major: cleanText(e.major_value || e.major || ''),
      degree: cleanText(e.degree_value || e.degree || ''),
      school_top_label: cleanText(e.school_top_label || ''),
    })),
    work: works.map((w) => ({
      start_time: w.start_time || '',
      end_time: w.end_time || '',
      company_name: stripTags(w.company_name || ''),
      job_name: stripTags(w.job_name || ''),
      working_years: cleanText(w.working_years || ''),
      work_type: cleanText(w.work_type_value || ''),
      work_func: stripTags(w.work_func_value || ''),
      industry: stripTags(w.industry_tag && w.industry_tag[0] ? w.industry_tag[0] : ''),
    })),
  };
}
