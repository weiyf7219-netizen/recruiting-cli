import test from 'node:test';
import assert from 'node:assert/strict';
import { selectListRows } from '../job51/src/commands/inbox.mjs';

test('job51 inbox list: full rows keep cid/kind and do not open browser', () => {
  const rows = [
    { cid: 'c1', kind: 'chat', name: '张三', job: '岗位A', badge: 2, time: '10:00', snippet: '你好', extra: 'drop' },
    { cid: 'c2', kind: 'chat', name: '李四', job: '岗位B', badge: 0, time: '09:00', snippet: '已读' },
    { cid: 't1talent', kind: 'talent', name: '推荐', job: '岗位C', badge: 0, time: '08:00', snippet: '推荐' },
  ];
  const all = selectListRows(rows);
  assert.equal(all.length, 3);
  assert.deepEqual(Object.keys(all[0]).sort(), ['badge', 'cid', 'job', 'kind', 'name', 'snippet', 'time']);
  assert.equal(all[0].cid, 'c1');
  assert.equal(all[0].extra, undefined);
});

test('job51 inbox list: --unread only keeps unread chat rows', () => {
  const rows = [
    { cid: 'c1', kind: 'chat', name: '张三', job: '岗位A', badge: 2, time: '10:00', snippet: '你好' },
    { cid: 'c2', kind: 'chat', name: '李四', job: '岗位B', badge: 0, time: '09:00', snippet: '已读' },
    { cid: 't1talent', kind: 'talent', name: '推荐', job: '岗位C', badge: 1, time: '08:00', snippet: '推荐' },
  ];
  const unread = selectListRows(rows, { unread: true });
  assert.equal(unread.length, 1);
  assert.equal(unread[0].cid, 'c1');
});

