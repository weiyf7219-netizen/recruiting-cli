import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  buildAgeState,
  buildDefaultCondition,
  buildEducationState,
  buildExperienceState,
  buildSchoolNaturesState,
  describeVueEchoMismatches,
  normalizeOtherChattedState,
  normalizeSelectorState,
  normalizeZhaopinGenderState,
  normalizeZhaopinSalaryState,
  normalizeZhaopinSortState,
  normalizeZhaopinStatusState,
  classifyZhaopinCareerStatus,
  describeZhaopinStatusScope,
  resolveIndustryTree,
  resolveJobTypeTree,
  resolveLanguageSkills,
  resolveRegionTree,
  isSearchTimeoutMessage,
  summarizeExpressionForError,
  zhaopinPageApplySearch,
} from '../zhaopin/lib/search-vue.mjs';
import { normalizeZhaopinExperience } from '../zhaopin/lib/search-filters.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZHAOPIN = path.join(ROOT, 'zhaopin', 'bin', 'zhaopin.mjs');

function runNode(args) {
  return spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
  });
}

test('zhaopin capabilities/help expose Vue-controlled filters and pagination', () => {
  const cap = runNode([ZHAOPIN, 'capabilities']);
  assert.equal(cap.status, 0, cap.stderr);
  const parsed = JSON.parse(cap.stdout);
  const filters = parsed.commands.search.filters;
  for (const f of [
    'city', 'residence', 'hukou', 'gender', 'status', 'salary', 'sort',
    'job-type', 'industry', 'language', 'hide-viewed', 'no-phone',
    'job-kw', 'org-kw', 'school-kw', 'major-kw', 'page', 'page-size', 'pages',
  ]) {
    assert.ok(filters.includes(f), `missing capability filter ${f}`);
  }
  assert.equal(parsed.commands.search.engine, 'vuex');
  assert.match(parsed.commands.search.note, /不限职位/);

  const help = runNode([ZHAOPIN, '--help']);
  assert.equal(help.status, 0, help.stderr);
  for (const token of ['--city', '--gender', '--status', '--salary', '--job-type', '--industry', '--language', '--page', '--page-size', '--pages', '--sort']) {
    assert.match(help.stdout, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('zhaopin 经验新增预设：无经验 / 在校应届 / 毕业年份', () => {
  assert.deepEqual(normalizeZhaopinExperience('无经验'), { mode: 'preset', value: '无经验' });
  assert.deepEqual(normalizeZhaopinExperience('在校/应届生'), { mode: 'preset', value: '在校/应届生' });
  assert.deepEqual(normalizeZhaopinExperience('26年毕业'), { mode: 'preset', value: '26年毕业' });
  assert.deepEqual(normalizeZhaopinExperience('27年毕业'), { mode: 'preset', value: '27年毕业' });
});

test('zhaopin 学历状态：预设 + 自定义区间（含平台无博士预设时的自定义）', () => {
  assert.deepEqual(buildEducationState('本科及以上'), {
    label: '本科及以上', value: '4', realVal: ['4', '3', '10', '1'],
  });
  assert.deepEqual(buildEducationState('博士').realVal, [{ label: '博士', value: '1' }]);
  const custom = buildEducationState('', '大专-本科');
  assert.deepEqual(custom.realVal, [{ label: '大专', value: '5' }, { label: '本科', value: '4' }]);
  assert.equal(custom.value, '999');
  assert.throws(() => buildEducationState('', '本科-大专'), /区间顺序无效/);
});

test('zhaopin 经验/年龄状态：预设、自定义与开放区间', () => {
  assert.deepEqual(buildExperienceState({ mode: 'preset', value: '3-5年' }), [[
    { label: '3年', value: '3' }, { label: '5年', value: '5' },
  ]]);
  assert.equal(buildExperienceState({ mode: 'preset', value: '无经验' })[0][0].value, '0');
  const grad = buildExperienceState({ mode: 'preset', value: '26年毕业' });
  assert.equal(grad[0][0].isGraduation, true);
  assert.equal(grad[0][0].minGraduationYear, 2026);
  assert.deepEqual(buildExperienceState({ mode: 'custom', value: '3-不限' })[0].map((x) => x.value), ['3', '']);
  assert.deepEqual(buildAgeState({ mode: 'custom', value: '40,不限' }), [{ label: '40岁', value: '40' }]);
  assert.deepEqual(buildAgeState({ mode: 'custom', value: '不限,40' }), [
    { label: '16岁', value: '16' }, { label: '40岁', value: '40' },
  ]);
  assert.deepEqual(buildAgeState({ mode: 'custom', value: '25,30' }), [
    { label: '25岁', value: '25' }, { label: '30岁', value: '30' },
  ]);
  assert.deepEqual(buildAgeState({ mode: 'preset', value: '20-25' }), [
    { label: '20岁', value: '20' }, { label: '25岁', value: '25' },
  ]);
  assert.deepEqual(buildAgeState({ mode: 'preset', value: '40以上' }), [{ label: '40岁', value: '40' }]);
});

test('zhaopin 薪资：平台离散档位映射与校验', () => {
  const s = normalizeZhaopinSalaryState('18K-30K');
  assert.deepEqual(s.map((x) => x.label), ['1.8万', '3万']);
  assert.equal(s[0].values.lowerLimit, '18001');
  assert.equal(s[1].values.upperLimit, '30000');
  assert.deepEqual(normalizeZhaopinSalaryState('1万-2万').map((x) => x.label), ['1万', '2万']);
  assert.equal(normalizeZhaopinSalaryState('18-30K')[0].label, '1.8万');
  assert.deepEqual(normalizeZhaopinSalaryState('不限'), []);
  assert.throws(() => normalizeZhaopinSalaryState('3.2万-5万'), /没有对应的平台档位/);
  assert.throws(() => normalizeZhaopinSalaryState('3万-2万'), /下限不能高于上限/);
});

test('zhaopin 其他筛选归一化', () => {
  assert.deepEqual(normalizeZhaopinGenderState('男'), { label: '男', value: '1' });
  assert.equal(normalizeZhaopinGenderState('不限'), null);
  assert.ok(throwsNormalized(() => normalizeZhaopinGenderState('未知')));
  assert.deepEqual(normalizeZhaopinStatusState('在职-正在找工作,在职-看看机会'), [
    { label: '在职-正在找工作', value: '1' },
    { label: '在职-看看机会', value: '4' },
  ]);
  assert.deepEqual(classifyZhaopinCareerStatus('在校-正在找工作'), {
    group: '在职-正在找工作',
    groupValue: '1',
    cardStatuses: ['在职-正在找工作', '在校-正在找工作'],
  });
  assert.equal(classifyZhaopinCareerStatus('离校-正在找工作').group, '离职-正在找工作');
  assert.equal(classifyZhaopinCareerStatus('在校-暂不找工作').groupValue, '3');
  assert.deepEqual(describeZhaopinStatusScope([{ label: '在职-正在找工作', value: '1' }]), [
    {
      label: '在职-正在找工作',
      value: '1',
      cardStatuses: ['在职-正在找工作', '在校-正在找工作'],
    },
  ]);
  assert.equal(normalizeZhaopinSortState('活跃优先').value, 'TIME');
  assert.equal(normalizeZhaopinSortState('relevance').key, 'relevance');
  assert.equal(normalizeSelectorState('includingAvatar', '无照片').value, false);
  assert.equal(normalizeSelectorState('jobHopping', '5年内工作经历<3').value, 1);
  assert.deepEqual(buildSchoolNaturesState('统招,985'), [
    { label: '统招', value: 'UNIFIED' },
    { label: '985', value: 'SCHOOL985' },
  ]);
  assert.equal(normalizeOtherChattedState('30天全部同事未沟通').value, 'THIRTY_DAYS_ALL_JOB_NUMBER_FILTER');
  assert.throws(() => normalizeOtherChattedState('30天当前职位同事未沟通', { hasJob: false }), /需要先指定 --job/);
});

function throwsNormalized(fn) {
  try { fn(); return false; } catch { return true; }
}

test('zhaopin 城市/职位/行业/语言树解析', () => {
  const regionTree = [
    { value: -9999, label: '热门', children: [{ value: 765, label: '深圳', regionType: 'CITY' }] },
    {
      value: 548, label: '广东', regionType: 'PROVINCE', children: [
        { value: 548, label: '全广东' },
        {
          value: 765, label: '深圳', regionType: 'CITY', fullName: '深圳市', children: [
            { value: 765, label: '全深圳' },
            { value: 2041, label: '宝安区', regionType: 'DISTRICT' },
          ],
        },
      ],
    },
  ];
  assert.deepEqual(resolveRegionTree(regionTree, '深圳', { includeRegionType: true }), [
    { value: 765, label: '深圳', regionType: 'CITY' },
  ]);
  assert.deepEqual(resolveRegionTree(regionTree, '宝安'), [
    { value: 2041, label: '宝安区' },
  ]);
  assert.equal(resolveRegionTree(regionTree, '不限').length, 0);

  const jobTree = [
    {
      value: 1000005, label: '电子/电气/通信', children: [
        {
          value: 2000031, label: '电子/硬件开发', children: [
            { value: 2000031, label: '全部' },
            { value: 9000500460000, label: '硬件工程师' },
          ],
        },
      ],
    },
  ];
  assert.deepEqual(resolveJobTypeTree(jobTree, '硬件工程师'), [{ value: 9000500460000, label: '硬件工程师' }]);
  assert.deepEqual(resolveJobTypeTree(jobTree, '电子/硬件开发'), [{ value: 2000031, label: '电子/硬件开发' }]);

  const industryTree = [
    {
      value: 1700000000, label: '电子/通信/半导体', children: [
        { value: 1700000000, label: '全部' },
        { value: 100010000, label: '半导体/芯片' },
      ],
    },
  ];
  assert.deepEqual(resolveIndustryTree(industryTree, '电子/通信/半导体'), [{ value: 1700000000, label: '电子/通信/半导体' }]);
  assert.deepEqual(resolveIndustryTree(industryTree, '半导体/芯片'), [{ value: 100010000, label: '半导体/芯片' }]);

  const langs = [
    {
      value: '1', label: '英语', children: [
        { value: '', label: '无证书要求' },
        { value: '68', label: '全国大学英语六级考试(CET6)' },
      ],
    },
    { value: '4', label: '德语' },
  ];
  assert.deepEqual(resolveLanguageSkills('英语:CET6,德语', langs), [
    { value: '1', label: '英语', children: [{ value: '68', label: '全国大学英语六级考试(CET6)' }] },
    { value: '4', label: '德语' },
  ]);
});

test('zhaopin 请求回显校验：字段匹配与 jobNumber 缺失能识别', () => {
  const cond = buildDefaultCondition({
    job: { label: '硬件工程师（高速数据采集板）', value: 'CC1' },
    keywordTagList: [{ keyword: '硬件工程师' }],
    expectedCityIds: [{ value: 765, label: '深圳', regionType: 'CITY' }],
    educations: buildEducationState('本科及以上'),
    workYears: buildExperienceState({ mode: 'preset', value: '3-5年' }),
    gender: { label: '男', value: '1' },
    filteringChatted: true,
  });
  const payload = {
    keywordIntentions: [{ keyword: '硬件工程师' }],
    expectedCityIds: [765],
    educations: ['4', '3', '10', '1'],
    workYears: [{ minWorkYears: 3, maxWorkYears: 5 }],
    activeTime: 3,
    gender: '1',
    filteringChatted: true,
    filteringRead: false,
    filteringDownloaded: false,
    sort: { type: 'COMPLEX', version: 17 },
    pageNo: 1,
    pageSize: 20,
    filteringOtherChattedType: 'DONT_FILTER',
    matchLatestWorkExperience: false,
    jobNumber: 'CC1',
  };
  assert.deepEqual(describeVueEchoMismatches(cond, payload), []);
  const withoutJob = { ...payload };
  delete withoutJob.jobNumber;
  assert.match(describeVueEchoMismatches(cond, withoutJob).join(';'), /jobNumber/);
  assert.match(
    describeVueEchoMismatches({ ...cond, filteringRead: true }, payload).join(';'),
    /filteringRead/,
  );
});

test('zhaopin search timeout helpers identify recoverable timeout and summarize expression', () => {
  assert.equal(isSearchTimeoutMessage('CDP Runtime.evaluate 超时（45000ms，阶段：search:applyVueState）'), true);
  assert.equal(isSearchTimeoutMessage('等待智联搜索完成超时：{"code":1}'), true);
  assert.equal(isSearchTimeoutMessage('智联搜索请求参数未按预期生效'), false);
  assert.equal(summarizeExpressionForError('   '), '(empty)');
  const longExpr = 'x'.repeat(300);
  const summary = summarizeExpressionForError(longExpr);
  assert.equal(summary.length, 180);
  assert.match(summary, /\.\.\.$/);
});

test('zhaopinPageApplySearch returns structured timeout within deadline when search stays stuck', async () => {
  const prevWindow = globalThis.window;
  const searchState = {
    isSearching: true,
    searchTimes: 0,
    uuidForSameConditions: 'u-1',
    searchPayload: null,
    searchError: null,
  };
  const store = {
    state: { search: searchState },
    commit: () => {},
    dispatch: () => {},
  };
  globalThis.window = { $store: store };
  try {
    const started = Date.now();
    const res = await zhaopinPageApplySearch({ condition: {}, activeJob: {}, timeoutMs: 120 });
    const elapsed = Date.now() - started;
    assert.equal(res.ok, false);
    assert.match(res.reason, /等待智联搜索完成超时/);
    assert.equal(res.state.isSearching, true);
    assert.equal(res.state.stage, 'isSearching-stuck');
    assert.equal(res.state.timeoutMs, 120);
    assert.ok(res.state.elapsedMs >= 120, `elapsedMs=${res.state.elapsedMs}`);
    assert.ok(elapsed < 1500, `elapsed=${elapsed}`);
  } finally {
    if (prevWindow === undefined) delete globalThis.window; else globalThis.window = prevWindow;
  }
});
