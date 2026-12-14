import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractSourceOption,
  inferTotal,
  makeEnvelope,
  mapExitCode,
  parseJsonOutput,
  stripEnvelopeFlags,
  translateNameFlag,
} from '../channel/lib/core.mjs';

test('channel envelope has stable shape', () => {
  const ok = makeEnvelope({ channel: '51job', action: 'inbox', data: [], meta: { total: 0 } });
  assert.deepEqual(Object.keys(ok), ['schemaVersion', 'ok', 'channel', 'action', 'data', 'meta', 'error']);
  assert.equal(ok.ok, true);
  assert.equal(ok.error, null);
  const bad = makeEnvelope({ channel: 'zhaopin', action: 'scan', error: { code: 1 } });
  assert.equal(bad.ok, false);
});

test('parseJsonOutput tolerates leading/trailing logs', () => {
  assert.deepEqual(parseJsonOutput('[{"a":1}]'), [{ a: 1 }]);
  assert.deepEqual(parseJsonOutput('log line\n{"ok":true}\n'), { ok: true });
  assert.equal(parseJsonOutput('not json'), undefined);
});

test('exit code mapping supports job51 selector and zhaopin 0-7', () => {
  assert.equal(mapExitCode('job51', 3), 6);
  assert.equal(mapExitCode('job51', 2), 2);
  assert.equal(mapExitCode('51job', 1), 1);
  assert.equal(mapExitCode('zhaopin', 5), 5);
  assert.equal(mapExitCode('zhaopin', 99), 1);
});

test('stripEnvelopeFlags removes only control flags', () => {
  assert.deepEqual(stripEnvelopeFlags(['--unread', '--json', '--max-rows', '50', '--envelope']), [
    '--unread',
    '--max-rows',
    '50',
  ]);
});

test('inferTotal handles arrays and 51job search shape', () => {
  assert.equal(inferTotal([1, 2]), 2);
  assert.equal(inferTotal({ count: 30, hits: [1, 2] }), 30);
  assert.equal(inferTotal({ hits: [1, 2, 3] }), 3);
  assert.equal(inferTotal({}), null);
});

test('translateNameFlag converts --name to positional for 51job detail commands', () => {
  assert.deepEqual(translateNameFlag(['--name', '张三', '--strict']), ['张三', '--strict']);
  assert.deepEqual(translateNameFlag(['--name=张三', '--strict']), ['张三', '--strict']);
  assert.deepEqual(translateNameFlag(['--resume-id', 'r1']), ['--resume-id', 'r1']);
});

test('extractSourceOption defaults to chat and accepts --source=search', () => {
  assert.deepEqual(extractSourceOption(['--name', '张三']), { source: 'chat', args: ['--name', '张三'] });
  assert.deepEqual(extractSourceOption(['--source', 'search', '--name', '张三']), {
    source: 'search',
    args: ['--name', '张三'],
  });
  assert.deepEqual(extractSourceOption(['--source=search', '--name', '张三']), {
    source: 'search',
    args: ['--name', '张三'],
  });
});
