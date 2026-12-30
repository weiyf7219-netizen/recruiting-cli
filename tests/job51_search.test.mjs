import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSearchRequest,
  normalizeJob51Active,
  normalizeJob51Age,
  normalizeJob51Edu,
  normalizeJob51Exp,
  normalizeJob51Gender,
  normalizeJob51School,
  normalizeJob51Status,
  parseSearchArgs,
} from '../job51/src/lib/search-filters.mjs';

test('job51 search: parseSearchArgs extracts page/filters/keyword and ignores --json', () => {
  assert.deepEqual(parseSearchArgs(['搜索词', '--city', '深圳', '--page', '3', '--json']), {
    page: 3,
    keyword: '搜索词',
    filters: { city: '深圳' },
    position: undefined,
  });
  assert.deepEqual(parseSearchArgs(['--page=2', '搜索词', '--city=深圳']), {
    page: 2,
    keyword: '搜索词',
    filters: { city: '深圳' },
    position: undefined,
  });
  assert.deepEqual(parseSearchArgs(['搜索词']), {
    page: 1,
    keyword: '搜索词',
    filters: {},
    position: undefined,
  });
  assert.deepEqual(parseSearchArgs(['搜索词', '--position', '某岗位']), {
    page: 1,
    keyword: '搜索词',
    filters: {},
    position: '某岗位',
  });
});

test('job51 search: parseSearchArgs rejects invalid --page / unknown flag / missing value', () => {
  assert.throws(() => parseSearchArgs(['搜索词', '--page', '0']), /正整数/);
  assert.throws(() => parseSearchArgs(['搜索词', '--page', 'abc']), /正整数/);
  assert.throws(() => parseSearchArgs(['搜索词', '--page']), /正整数|缺少参数/);
  assert.throws(() => parseSearchArgs(['搜索词', '--unknown', 'x']), /未知参数 --unknown/);
  assert.throws(() => parseSearchArgs(['搜索词', '--city']), /缺少参数/);
  assert.throws(() => parseSearchArgs(['搜索词', '--city=']), /不能为空/);
});

test('job51 search: 学历/经验/年龄归一化与无精确档位提示', () => {
  assert.equal(normalizeJob51Edu('本科'), '本科及以上');
  assert.equal(normalizeJob51Edu('硕士及以上'), '硕士及以上');
  assert.equal(normalizeJob51Edu('博士'), '博士');
  assert.throws(() => normalizeJob51Edu('中专'), /--edu 取值无效.*可选/);

  assert.deepEqual(normalizeJob51Exp('10年以上'), { value: '10年及以上' });
  const exp = normalizeJob51Exp('3年及以上');
  assert.equal(exp.dropped, true);
  assert.ok(exp.warning.includes('3年及以上') && exp.warning.includes('本地硬筛'));
  assert.equal(normalizeJob51Exp('3-8年').dropped, true);
  assert.throws(() => normalizeJob51Exp('很久'), /--exp 取值无效/);

  assert.deepEqual(normalizeJob51Age('25-30'), { value: '25-30岁' });
  assert.deepEqual(normalizeJob51Age('45岁以上'), { value: '45岁及以上' });
  assert.equal(normalizeJob51Age('40岁及以下').dropped, true);
  assert.throws(() => normalizeJob51Age('很久'), /--age 取值无效/);
});

test('job51 search: 活跃度只接受页面真实选项与计划别名', () => {
  assert.equal(normalizeJob51Active('30天内活跃'), '近1个月');
  assert.equal(normalizeJob51Active('近30日活跃'), '近1个月');
  assert.equal(normalizeJob51Active('一周内活跃'), '近1周');
  assert.equal(normalizeJob51Active('近一个月活跃'), '近1个月');
  assert.equal(normalizeJob51Active('近1周'), '近1周');
  assert.equal(normalizeJob51Active('不限'), '');
  assert.throws(() => normalizeJob51Active('今日活跃'), /--active 取值无效.*平台可选/);
  assert.throws(() => normalizeJob51Active('3天内活跃'), /--active 取值无效.*平台可选/);
  assert.throws(() => normalizeJob51Active('随机活跃'), /--active 取值无效/);
  assert.throws(() => normalizeJob51Active(''), /不能为空/);
});

test('job51 search: 学校性质/性别/求职状态归一化', () => {
  assert.deepEqual(normalizeJob51School('211,双一流'), ['3', '4']);
  assert.deepEqual(normalizeJob51School('全日制'), ['5']);
  assert.deepEqual(normalizeJob51School('不限'), []);
  assert.throws(() => normalizeJob51School('985,不限'), /不能与其他值/);
  assert.throws(() => normalizeJob51School('名头'), /--school 取值无效/);

  assert.equal(normalizeJob51Gender('男'), '0');
  assert.equal(normalizeJob51Gender('女性'), '1');
  assert.equal(normalizeJob51Gender('不限'), '');
  assert.throws(() => normalizeJob51Gender('未知'), /--gender 取值无效/);

  assert.equal(normalizeJob51Status('在职-月内到岗'), '2');
  assert.equal(normalizeJob51Status('不限'), '');
  assert.throws(() => normalizeJob51Status('随便'), /--status 取值无效/);
});

test('job51 search: buildSearchRequest 生成页面 spec 与 appliedFilters/warnings', () => {
  const built = buildSearchRequest({
    keyword: '工程师',
    page: 2,
    filters: {
      city: '深圳,广州',
      edu: '本科',
      exp: '3年及以上',
      age: '40岁及以下',
      active: '一周内活跃',
      school: '211',
      gender: '女',
      status: '在职-月内到岗',
      func: '通信/电子',
      'work-industry': '电子/半导体/集成电路',
      salary: '20-30K',
    },
  });
  assert.equal(built.spec.keyword, '工程师');
  assert.equal(built.spec.page, 2);
  assert.deepEqual(built.spec.filters.city, ['深圳', '广州']);
  assert.deepEqual(built.spec.filters.edu, { degreeFrom: '6', degreeTo: '99' });
  assert.equal(built.spec.filters.exp, undefined);
  assert.equal(built.spec.filters.age, undefined);
  assert.ok(built.warnings.some((w) => w.includes('3年及以上')));
  assert.ok(built.warnings.some((w) => w.includes('40岁及以下')));
  assert.ok(built.warnings.some((w) => w.includes('期望月薪')));
  assert.equal(built.spec.filters.active, '1');
  assert.deepEqual(built.spec.filters.school, ['3']);
  assert.equal(built.spec.filters.gender, '1');
  assert.equal(built.spec.filters.status, '2');
  assert.deepEqual(built.spec.filters.func, ['通信/电子']);
  assert.deepEqual(built.spec.filters.workIndustry, ['电子/半导体/集成电路']);
  assert.equal(built.appliedFilters.active, '近1周');
  assert.equal(built.appliedFilters.edu, '本科及以上');
  assert.equal(built.appliedFilters.city, '深圳,广州');
});

test('job51 search: 博士走页面学历区间 8-99；未传活跃度时标注平台默认近1年', () => {
  const built = buildSearchRequest({ keyword: 'x', filters: { edu: '博士' } });
  assert.deepEqual(built.spec.filters.edu, { degreeFrom: '8', degreeTo: '99' });
  assert.equal(built.appliedFilters.active, '近1年（平台默认）');
  assert.equal(built.warnings.length, 0);
  const noKeyword = buildSearchRequest({ keyword: 'x', filters: { active: '不限' } });
  assert.equal(noKeyword.spec.filters.active, undefined);
  assert.ok(noKeyword.warnings.some((w) => w.includes('没有「不限」')));
});

test('job51 search: 缺少关键词抛错', () => {
  assert.throws(() => buildSearchRequest({ keyword: '', filters: { city: '深圳' } }), /需要关键词/);
});

test('job51 search: --position 进入 spec/appliedFilters，必须配合关键词', () => {
  const built = buildSearchRequest({ keyword: 'FPGA', position: 'FPGA工程师(J10329)', filters: { city: '深圳' } });
  assert.equal(built.spec.position, 'FPGA工程师(J10329)');
  assert.equal(built.appliedFilters.position, 'FPGA工程师(J10329)');
  assert.deepEqual(built.spec.filters.city, ['深圳']);

  const byId = buildSearchRequest({ keyword: '审计', position: '173721185' });
  assert.equal(byId.spec.position, '173721185');

  const noPos = buildSearchRequest({ keyword: 'x' });
  assert.equal(noPos.spec.position, undefined);
  assert.equal(noPos.appliedFilters.position, undefined);

  assert.throws(() => buildSearchRequest({ keyword: '', position: 'FPGA工程师(J10329)' }), /需要关键词/);
});
