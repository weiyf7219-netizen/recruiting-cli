import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPageArgs, normalizeJob51FilterArgs } from '../job51/src/commands/search.mjs';

test('job51 search: extracts --page and preserves official search arguments', () => {
  assert.deepEqual(extractPageArgs(['搜索词', '--city', '深圳', '--page', '3', '--json']), {
    page: 3,
    args: ['搜索词', '--city', '深圳', '--json'],
  });
  assert.deepEqual(extractPageArgs(['--page=2', '搜索词', '--city=深圳']), {
    page: 2,
    args: ['搜索词', '--city=深圳'],
  });
  assert.deepEqual(extractPageArgs(['搜索词']), { page: 1, args: ['搜索词'] });
});

test('job51 search: rejects invalid --page', () => {
  assert.throws(() => extractPageArgs(['搜索词', '--page', '0']), /正整数/);
  assert.throws(() => extractPageArgs(['搜索词', '--page', 'abc']), /正整数/);
  assert.throws(() => extractPageArgs(['搜索词', '--page']), /正整数/);
});

test('job51 search: 计划写法归一化为官方枚举', () => {
  const r = normalizeJob51FilterArgs(['硬件工程师', '--edu', '本科', '--exp', '10年以上', '--age', '25-30', '--active', '30天内活跃', '--city', '深圳']);
  assert.deepEqual(r.args, ['硬件工程师', '--edu', '本科及以上', '--exp', '10年及以上', '--age', '25-30岁', '--active', '近1个月', '--city', '深圳']);
  assert.deepEqual(r.warnings, []);
  assert.equal(normalizeJob51FilterArgs(['--edu', '硕士及以上']).args[1], '硕士及以上');
  assert.equal(normalizeJob51FilterArgs(['--edu', '博士']).args[1], '博士');
  assert.equal(normalizeJob51FilterArgs(['--age', '45岁以上']).args[1], '45岁及以上');
  assert.equal(normalizeJob51FilterArgs(['--active', '今日活跃']).args[1], '1天内');
  assert.equal(normalizeJob51FilterArgs(['--active', '3天内活跃']).args[1], '3天内');
  assert.equal(normalizeJob51FilterArgs(['--active=近30日活跃']).args[1], '近1个月');
});

test('job51 search: 平台无精确档位的经验/年龄区间自动跳过并提示本地硬筛', () => {
  const exp = normalizeJob51FilterArgs(['硬件工程师', '--exp', '3年及以上', '--city', '深圳']);
  assert.deepEqual(exp.args, ['硬件工程师', '--city', '深圳']);
  assert.ok(exp.warnings.some((w) => w.includes('3年及以上') && w.includes('本地硬筛')));

  const range = normalizeJob51FilterArgs(['--exp', '3-8年', '--age', '40岁及以下', '--active', '30天内活跃']);
  assert.deepEqual(range.args, ['--active', '近1个月']);
  assert.ok(range.warnings.some((w) => w.includes('3-8年')));
  assert.ok(range.warnings.some((w) => w.includes('40岁及以下')));
});

test('job51 search: 无法识别的筛选值报错并列出官方可选值', () => {
  assert.throws(() => normalizeJob51FilterArgs(['--active', '随机活跃']), /--active 取值无效.*可选/);
  assert.throws(() => normalizeJob51FilterArgs(['--edu', '中专']), /--edu 取值无效.*可选/);
  assert.throws(() => normalizeJob51FilterArgs(['--exp', '很久']), /--exp 取值无效.*可选/);
  assert.throws(() => normalizeJob51FilterArgs(['--active']), /缺少参数/);
});
