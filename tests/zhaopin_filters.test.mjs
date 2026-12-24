import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeZhaopinDegree,
  normalizeZhaopinExperience,
  normalizeZhaopinAge,
  normalizeZhaopinActive,
  resolveZhaopinSearchFilters,
} from '../zhaopin/lib/search-filters.mjs';

test('zhaopin 学历：计划写法归一化为平台下拉文案', () => {
  assert.equal(normalizeZhaopinDegree(''), '');
  assert.equal(normalizeZhaopinDegree('不限'), '');
  assert.equal(normalizeZhaopinDegree('本科'), '本科及以上');
  assert.equal(normalizeZhaopinDegree('本科及以上'), '本科及以上');
  assert.equal(normalizeZhaopinDegree('硕士及以上'), '硕士及以上');
  assert.equal(normalizeZhaopinDegree('大专'), '大专及以上');
  assert.equal(normalizeZhaopinDegree('博士'), '博士');
  assert.throws(() => normalizeZhaopinDegree('中专'), /--edu 取值无效.*可选/);
});

test('zhaopin 经验：预设档位与自定义区间自动分流', () => {
  assert.deepEqual(normalizeZhaopinExperience('1-3年'), { mode: 'preset', value: '1-3年' });
  assert.deepEqual(normalizeZhaopinExperience('3-5年'), { mode: 'preset', value: '3-5年' });
  assert.deepEqual(normalizeZhaopinExperience('5-10年'), { mode: 'preset', value: '5-10年' });
  assert.deepEqual(normalizeZhaopinExperience('3年及以上'), { mode: 'custom', value: '3-不限' });
  assert.deepEqual(normalizeZhaopinExperience('10年以上'), { mode: 'custom', value: '10-不限' });
  assert.deepEqual(normalizeZhaopinExperience('3-8年'), { mode: 'custom', value: '3-8' });
  assert.deepEqual(normalizeZhaopinExperience('3年以下'), { mode: 'custom', value: '不限-3' });
  assert.deepEqual(normalizeZhaopinExperience('不限'), { mode: 'none', value: '' });
  assert.throws(() => normalizeZhaopinExperience('很久'), /--exp 取值无效/);
});

test('zhaopin 年龄：预设保留 preset，其他写法自动转自定义区间', () => {
  assert.deepEqual(normalizeZhaopinAge('20-25'), { mode: 'preset', value: '20-25' });
  assert.deepEqual(normalizeZhaopinAge('25-30'), { mode: 'preset', value: '25-30' });
  assert.deepEqual(normalizeZhaopinAge('30-35岁'), { mode: 'preset', value: '30-35' });
  assert.deepEqual(normalizeZhaopinAge('35-40'), { mode: 'preset', value: '35-40' });
  assert.deepEqual(normalizeZhaopinAge('40以上'), { mode: 'preset', value: '40以上' });
  assert.deepEqual(normalizeZhaopinAge('40岁及以下'), { mode: 'custom', value: '不限,40' });
  assert.deepEqual(normalizeZhaopinAge('40岁以上'), { mode: 'custom', value: '40,不限' });
  assert.deepEqual(normalizeZhaopinAge('20-35'), { mode: 'custom', value: '20,35' });
  assert.deepEqual(normalizeZhaopinAge('20-35岁'), { mode: 'custom', value: '20,35' });
  assert.deepEqual(normalizeZhaopinAge('25，30岁'), { mode: 'preset', value: '25-30' });
  assert.deepEqual(normalizeZhaopinAge('不限'), { mode: 'none', value: '' });
  assert.throws(() => normalizeZhaopinAge('中年'), /--age 取值无效/);
});

test('zhaopin 活跃度：计划写法映射到平台下拉', () => {
  assert.equal(normalizeZhaopinActive(''), '近3天');
  assert.equal(normalizeZhaopinActive('30天内活跃'), '近1个月');
  assert.equal(normalizeZhaopinActive('近30日活跃'), '近1个月');
  assert.equal(normalizeZhaopinActive('今日活跃'), '近1天');
  assert.equal(normalizeZhaopinActive('3天内活跃'), '近3天');
  assert.equal(normalizeZhaopinActive('7天内活跃'), '近1周');
  assert.equal(normalizeZhaopinActive('近2个月活跃'), '近2个月');
  assert.equal(normalizeZhaopinActive('近1年活跃'), '近1年');
  assert.equal(normalizeZhaopinActive('不限'), '不限');
  assert.throws(() => normalizeZhaopinActive('随机活跃'), /--active 取值无效.*可选/);
});

test('zhaopin 组合：计划原值一次解析，含默认活跃度与互斥校验', () => {
  const f = resolveZhaopinSearchFilters({
    edu: '本科',
    exp: '3年及以上',
    age: '40岁及以下',
    active: '',
  });
  assert.equal(f.edu, '本科及以上');
  assert.deepEqual(f.exp, { mode: 'custom', value: '3-不限' });
  assert.deepEqual(f.age, { mode: 'custom', value: '不限,40' });
  assert.equal(f.active, '近3天');

  const explicit = resolveZhaopinSearchFilters({
    expCustom: '3-8',
    ageCustom: '25,35',
    active: '30天内活跃',
  });
  assert.deepEqual(explicit.exp, { mode: 'custom', value: '3-8' });
  assert.deepEqual(explicit.age, { mode: 'custom', value: '25,35' });
  assert.equal(explicit.active, '近1个月');

  assert.throws(() => resolveZhaopinSearchFilters({ exp: '3年及以上', expCustom: '3-8' }), /只能传一个/);
  assert.throws(() => resolveZhaopinSearchFilters({ age: '40岁及以下', ageCustom: '不限,40' }), /只能传一个/);
});
