import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mapVueItemToHit } from '../job51/src/lib/search-filters.mjs';
import { SEARCH_FORM_SCALAR_DEFAULTS, SEARCH_FORM_ARRAY_DEFAULTS } from '../job51/src/adapters/search-page.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'job51', 'bin', 'job51.mjs');

function runJob51(args) {
  return spawnSync(process.execPath, [BIN, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 20_000,
  });
}

test('job51 search: mapVueItemToHit 输出统一卡片与稳定 ID', () => {
  const sample = {
    userid: '238270831',
    active_type: '1小时内活跃',
    mark_has_transmit: '1',
    from_dssm: '2',
    resumeSlicing: '具备多年研发经验',
    base_info: {
      resume_name: '张先生',
      age: '30',
      area_value: '深圳-南山区',
      top_degree_value: '本科',
      top_school_name: '深圳大学',
      work_year_value: '7年',
    },
    job_intention: {
      expect_work_function_value: '<em>嵌入式</em>工程师',
      expect_job_area_value: '深圳',
      new_expect_salary: '1.5-2万/月',
    },
    work_list: [{
      start_time: '2020.01',
      end_time: '至今',
      company_name: '某科技公司',
      job_name: '<em>嵌入式</em>工程师',
      working_years: '5年',
      work_type_value: '全职',
      work_func_value: '研发',
      industry_tag: [],
    }],
    education_list: [{
      start_time: '2014.09',
      end_time: '2018.07',
      school: '深圳大学',
      major_value: '通信工程',
      degree_value: '本科',
    }],
    label_list: ['急招'],
  };

  const hit = mapVueItemToHit(sample, 1);
  assert.equal(hit.index, 1);
  assert.equal(hit.platform, '51job');
  assert.equal(hit.platformCandidateId, '238270831');
  assert.equal(hit.resumeId, '238270831');
  assert.equal(hit.name, '张先生');
  assert.equal(hit.job, '嵌入式工程师');
  assert.equal(hit.company, '某科技公司');
  assert.equal(hit.city, '深圳-南山区');
  assert.equal(hit.expectCity, '深圳');
  assert.equal(hit.age, '30');
  assert.equal(hit.exp, '7');
  assert.equal(hit.edu, '本科');
  assert.equal(hit.school, '深圳大学');
  assert.equal(hit.active, '1小时内活跃');
  assert.equal(hit.flag, '已转发');
  assert.equal(hit.salary, '1.5-2万/月');
  assert.deepEqual(hit.tags, ['急招']);
  assert.equal(hit.education[0].major, '通信工程');
  assert.equal(hit.work[0].job_name, '嵌入式工程师');
  assert.ok(hit.meta.includes('30岁') && hit.meta.includes('7年') && hit.meta.includes('本科'));
});

test('job51 help/capabilities 暴露新的搜索契约', () => {
  const cap = runJob51(['capabilities']);
  assert.equal(cap.status, 0, cap.stderr);
  const parsed = JSON.parse(cap.stdout);
  assert.match(parsed.commands.search.note, /itemsForShow/);
  assert.match(parsed.commands.search.note, /platformCandidateId/);

  const help = runJob51(['--help']);
  assert.equal(help.status, 0, help.stderr);
  for (const token of ['--city', '--edu', '--exp', '--age', '--active', '--school', '--gender', '--status', '--page', '--json']) {
    assert.match(help.stdout, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(help.stdout, /暂不支持 --position/);
  assert.match(help.stdout, /完整 50 条/);
});

test('job51 search: 参数错误在连接浏览器前以退出码 2 失败', () => {
  const missingKeyword = runJob51(['search', '--city', '深圳', '--json']);
  assert.equal(missingKeyword.status, 2);
  assert.match(missingKeyword.stderr, /需要关键词/);

  const badFlag = runJob51(['search', '关键词', '--unknown', 'x', '--json']);
  assert.equal(badFlag.status, 2);
  assert.match(badFlag.stderr, /未知参数 --unknown/);

  const badActive = runJob51(['search', '关键词', '--active', '今日活跃', '--json']);
  assert.equal(badActive.status, 2);
  assert.match(badActive.stderr, /--active 取值无效.*平台可选/);

  const position = runJob51(['search', '关键词', '--position', '某岗位', '--json']);
  assert.equal(position.status, 2);
  assert.match(position.stderr, /不支持 --position/);
});

test('job51 search: 每次搜索前重置经验/学历等筛选字段，避免跨次残留', () => {
  for (const key of ['degreeFrom', 'degreeTo', 'workYearFrom', 'workYearTo', 'resumeActiveDate', 'sex', 'jobSeekingStatus']) {
    assert.equal(SEARCH_FORM_SCALAR_DEFAULTS[key], '', `应重置 ${key}`);
  }
  assert.deepEqual(SEARCH_FORM_ARRAY_DEFAULTS.age, ['', '']);
  assert.deepEqual(SEARCH_FORM_ARRAY_DEFAULTS.expectJobArea, []);
});
