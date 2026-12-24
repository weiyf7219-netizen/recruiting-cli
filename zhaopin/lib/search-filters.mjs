/**
 * 智联搜索筛选器参数归一化：
 * 计划只写通用筛选原值（如 本科及以上 / 3年及以上 / 40岁及以下 / 30天内活跃），
 * 这里统一转成智联页面需要的预设档位或自定义区间。
 *
 * 无法识别/有歧义的值直接报错并列出可选值，不猜近似项。
 */

export const ZHAOPIN_DEGREE_OPTIONS = ['大专及以上', '本科及以上', '硕士及以上', '博士'];

export const ZHAOPIN_ACTIVE_OPTIONS = [
  '近1天',
  '近3天',
  '近1周',
  '近1个月',
  '近2个月',
  '近6个月',
  '近1年',
];

export function normalizeZhaopinDegree(raw) {
  const token = String(raw ?? '').trim();
  if (!token || token === '不限') return '';
  const compact = token.replace(/\s+/g, '');
  const alias = {
    '大专': '大专及以上',
    '大专以上': '大专及以上',
    '大专及以上': '大专及以上',
    '本科': '本科及以上',
    '本科以上': '本科及以上',
    '本科及以上': '本科及以上',
    '硕士': '硕士及以上',
    '硕士以上': '硕士及以上',
    '硕士及以上': '硕士及以上',
    '博士': '博士',
    '博士研究生': '博士',
  };
  if (alias[compact]) return alias[compact];
  throw new Error(
    `智联搜索 --edu 取值无效：“${raw}”。可选：${ZHAOPIN_DEGREE_OPTIONS.join('|')}（也接受 大专/本科/硕士）`,
  );
}

/** @returns {{ mode: 'none'|'preset'|'custom', value: string }} */
export function normalizeZhaopinExperience(raw) {
  const token = String(raw ?? '').trim();
  if (!token || token === '不限') return { mode: 'none', value: '' };
  const compact = token.replace(/\s+/g, '').replace(/[～~]/g, '-');

  const preset = {
    '1-3': '1-3年',
    '1-3年': '1-3年',
    '3-5': '3-5年',
    '3-5年': '3-5年',
    '5-10': '5-10年',
    '5-10年': '5-10年',
  };
  if (preset[compact]) return { mode: 'preset', value: preset[compact] };

  const extraPreset = {
    '无经验': '无经验',
    '0': '无经验',
    '在校': '在校/应届生',
    '在校/应届生': '在校/应届生',
    '在校生': '在校/应届生',
    '应届': '在校/应届生',
    '应届生': '在校/应届生',
    '26年毕业': '26年毕业',
    '26届': '26年毕业',
    '2026年毕业': '26年毕业',
    '27年毕业': '27年毕业',
    '27届': '27年毕业',
    '2027年毕业': '27年毕业',
  };
  if (extraPreset[compact]) return { mode: 'preset', value: extraPreset[compact] };

  const atLeast = compact.match(/^(\d{1,2})年?(?:及以上|或以上|以上|\+)$/);
  if (atLeast) {
    const n = Number(atLeast[1]);
    if (!Number.isInteger(n) || n < 0 || n > 60) {
      throw new Error(`智联搜索 --exp 区间无效：“${raw}”（年限应在 0-60 之间）`);
    }
    return { mode: 'custom', value: `${n}-不限` };
  }

  const atMost = compact.match(/^(\d{1,2})年?(?:及以下|以下|以内)$/);
  if (atMost) {
    const n = Number(atMost[1]);
    if (!Number.isInteger(n) || n < 0 || n > 60) {
      throw new Error(`智联搜索 --exp 区间无效：“${raw}”（年限应在 0-60 之间）`);
    }
    return { mode: 'custom', value: `不限-${n}` };
  }

  const range = compact.match(/^(\d{1,2})年?[-至到](\d{1,2})年?$/);
  if (range) {
    const low = Number(range[1]);
    const high = Number(range[2]);
    if (!Number.isInteger(low) || !Number.isInteger(high) || low > high || high > 60) {
      throw new Error(`智联搜索 --exp 区间无效：“${raw}”（应为 低-高，年限 0-60）`);
    }
    const key = `${low}-${high}`;
    if (preset[key]) return { mode: 'preset', value: preset[key] };
    return { mode: 'custom', value: key };
  }

  throw new Error(
    `智联搜索 --exp 取值无效：“${raw}”。可选平台预设：无经验 / 在校/应届生 / 26年毕业 / 27年毕业 / 1-3年 / 3-5年 / 5-10年；也支持区间写法（如 3年及以上、3-8年）`,
  );
}

/** 平台年龄预设：页面 label -> 页面值/请求区间 */
export const ZHAOPIN_AGE_PRESETS = {
  '20-25': ['20', '25'],
  '25-30': ['25', '30'],
  '30-35': ['30', '35'],
  '35-40': ['35', '40'],
  '40以上': ['40', '不限'],
};

/** @returns {{ mode: 'none'|'preset'|'custom', value: string }} */
export function normalizeZhaopinAge(raw) {
  const token = String(raw ?? '').trim();
  if (!token || token === '不限') return { mode: 'none', value: '' };
  const compact = token.replace(/\s+/g, '').replace(/[～~]/g, '-').replace(/，/g, ',');

  if (compact === '40以上') return { mode: 'preset', value: '40以上' };

  const atMost = compact.match(/^(\d{1,2})岁?(?:及以下|以下|以内)$/);
  if (atMost) {
    const max = Number(atMost[1]);
    if (!Number.isInteger(max) || max < 16 || max > 60) {
      throw new Error(`智联搜索 --age 区间无效：“${raw}”（年龄应在 16-60 之间）`);
    }
    return { mode: 'custom', value: `不限,${max}` };
  }

  const atLeast = compact.match(/^(\d{1,2})岁?(?:及以上|或以上|以上|\+)$/);
  if (atLeast) {
    const min = Number(atLeast[1]);
    if (!Number.isInteger(min) || min < 16 || min > 60) {
      throw new Error(`智联搜索 --age 区间无效：“${raw}”（年龄应在 16-60 之间）`);
    }
    return { mode: 'custom', value: `${min},不限` };
  }

  const range = compact.match(/^(\d{1,2})岁?(?:[-至到]|,)(\d{1,2})岁?$/);
  if (range) {
    const low = Number(range[1]);
    const high = Number(range[2]);
    if (!Number.isInteger(low) || !Number.isInteger(high) || low > high || low < 16 || high > 60) {
      throw new Error(`智联搜索 --age 区间无效：“${raw}”（应为 低-高，年龄 16-60）`);
    }
    const key = `${low}-${high}`;
    if (ZHAOPIN_AGE_PRESETS[key]) return { mode: 'preset', value: key };
    return { mode: 'custom', value: `${low},${high}` };
  }

  throw new Error(
    `智联搜索 --age 取值无效：“${raw}”。支持平台预设 ${Object.keys(ZHAOPIN_AGE_PRESETS).join(' / ')} 或区间写法（如 20-35岁、40岁及以下、40岁以上）`,
  );
}

const ZHAOPIN_ACTIVE_ALIASES = {
  '不限': '不限',
  '近1天': '近1天',
  '近1天活跃': '近1天',
  '1天内活跃': '近1天',
  '1天活跃': '近1天',
  '今日活跃': '近1天',
  '今天活跃': '近1天',
  '刚刚活跃': '近1天',
  '近3天': '近3天',
  '近3天活跃': '近3天',
  '3天内活跃': '近3天',
  '3日内活跃': '近3天',
  '近3日活跃': '近3天',
  '近1周': '近1周',
  '近1周活跃': '近1周',
  '近一周活跃': '近1周',
  '近7天活跃': '近1周',
  '近7日活跃': '近1周',
  '7天内活跃': '近1周',
  '一周内活跃': '近1周',
  '本周活跃': '近1周',
  '近1个月': '近1个月',
  '近1个月活跃': '近1个月',
  '近一个月活跃': '近1个月',
  '近30天活跃': '近1个月',
  '近30日活跃': '近1个月',
  '30天内活跃': '近1个月',
  '30日内活跃': '近1个月',
  '本月活跃': '近1个月',
  '近2个月': '近2个月',
  '近2个月活跃': '近2个月',
  '近6个月': '近6个月',
  '近6个月活跃': '近6个月',
  '半年内活跃': '近6个月',
  '近1年': '近1年',
  '近1年活跃': '近1年',
  '一年内活跃': '近1年',
  '1年内活跃': '近1年',
};

export function normalizeZhaopinActive(raw) {
  const token = String(raw ?? '').trim();
  if (!token) return '近3天';
  const compact = token.replace(/\s+/g, '');
  const mapped = ZHAOPIN_ACTIVE_ALIASES[compact];
  if (mapped) return mapped;
  throw new Error(
    `智联搜索 --active 取值无效：“${raw}”。可选：不限|${ZHAOPIN_ACTIVE_OPTIONS.join('|')}（也接受 30天内活跃/今日活跃 等计划写法）`,
  );
}

function normalizeCustomRange(raw, kind) {
  const token = String(raw ?? '').trim();
  if (!token) return '';
  if (kind === 'exp') {
    const compact = token.replace(/\s+/g, '').replace(/[～~]/g, '-');
    const m = compact.match(/^(\d{1,2})年?(?:[-至到]|,)(\d{1,2}|不限)年?$/);
    if (!m) throw new Error(`智联搜索 --exp-custom 格式无效：“${raw}”。应写为 3-8 或 3-不限`);
    if (m[2] === '不限') return `${Number(m[1])}-不限`;
    const low = Number(m[1]);
    const high = Number(m[2]);
    if (!Number.isInteger(low) || !Number.isInteger(high) || low > high) {
      throw new Error(`智联搜索 --exp-custom 区间无效：“${raw}”`);
    }
    return `${low}-${high}`;
  }
  const compact = token.replace(/\s+/g, '').replace(/[～~]/g, '-').replace(/，/g, ',');
  const m = compact.match(/^(\d{1,2}|不限)(?:岁)?(?:[-至到]|,)(\d{1,2}|不限)(?:岁)?$/);
  if (!m) throw new Error(`智联搜索 --age-custom 格式无效：“${raw}”。应写为 25,35 或 不限,40`);
  const lowRaw = m[1] === '不限' ? 0 : Number(m[1]);
  const highRaw = m[2] === '不限' ? 99 : Number(m[2]);
  if (!Number.isInteger(lowRaw) || !Number.isInteger(highRaw) || lowRaw > highRaw) {
    throw new Error(`智联搜索 --age-custom 区间无效：“${raw}”`);
  }
  return `${m[1] === '不限' ? '不限' : lowRaw},${m[2] === '不限' ? '不限' : highRaw}`;
}

/**
 * 合并 `--edu/--exp/--age/--active` 与显式 `--exp-custom/--age-custom`。
 * 返回给搜索流程直接使用的字段；active 始终有值（默认 近3天）。
 */
export function resolveZhaopinSearchFilters(input = {}) {
  const expRaw = String(input.exp ?? '').trim();
  const expCustomRaw = String(input.expCustom ?? '').trim();
  const ageRaw = String(input.age ?? '').trim();
  const ageCustomRaw = String(input.ageCustom ?? '').trim();
  if (expRaw && expCustomRaw) {
    throw new Error('智联搜索 --exp 与 --exp-custom 只能传一个');
  }
  if (ageRaw && ageCustomRaw) {
    throw new Error('智联搜索 --age 与 --age-custom 只能传一个');
  }

  const exp = expCustomRaw
    ? { mode: 'custom', value: normalizeCustomRange(expCustomRaw, 'exp') }
    : normalizeZhaopinExperience(expRaw);
  const age = ageCustomRaw
    ? { mode: 'custom', value: normalizeCustomRange(ageCustomRaw, 'age') }
    : normalizeZhaopinAge(ageRaw);

  return {
    edu: normalizeZhaopinDegree(input.edu),
    exp,
    age,
    active: normalizeZhaopinActive(input.active),
  };
}
