import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatInboxSnippet,
  formatInboxTime,
  mapVueInboxItem,
  mapVueInboxItems,
} from '../job51/src/lib/inbox-rows.mjs';

const NOW = new Date(2026, 11, 23, 18, 30, 0);

test('job51 inbox: Vue 会话映射保留未读/已读、姓名、岗位、摘要与时间', () => {
  const raw = {
    cid: 'C2Cc77220337',
    unreadCount: 3,
    nick: '魏以德',
    cName: '魏以德',
    jobName: 'NPI射频测试工程师',
    msgTime: '2026-12-17 11:01:09',
    lastMessage: {
      messageForShow: '您好，我对贵公司的这个职位很感兴趣，希望可以进一步沟通。',
      cloudCustomData: JSON.stringify({ extraInfo: { deliverSend: { data: { messageType: 'greet' } } } }),
      lastTime: 1797476468,
    },
    extraInfo: {},
  };
  const row = mapVueInboxItem(raw, NOW);
  assert.deepEqual(row, {
    cid: 'C2Cc77220337',
    kind: 'chat',
    name: '魏以德',
    job: 'NPI射频测试工程师',
    badge: 3,
    time: '12/17',
    snippet: '[新招呼] 您好，我对贵公司的这个职位很感兴趣，希望可以进一步沟通。',
  });

  const read = mapVueInboxItem({
    cid: 'C2Cc117204336',
    unreadCount: 0,
    cName: '张女士',
    jobName: '内部审计经理',
    msgTime: '2026-12-22 10:06:51',
    lastMessage: { messageForShow: '你好，简历已投递，期待回复~' },
  }, NOW);
  assert.equal(read.kind, 'chat');
  assert.equal(read.badge, 0);
  assert.equal(read.time, '昨天');
  assert.equal(read.snippet, '你好，简历已投递，期待回复~');
});

test('job51 inbox: 平台推荐行映射与去重', () => {
  const talent = mapVueInboxItem({
    cid: '66545013talent',
    unreadCount: 5,
    extraInfo: { cname: '唐先生', jobName: '电装工程师(J10327)' },
    showTimeList: '17:12',
    greetTips: '人才复现：背景高度一致',
  }, NOW);
  assert.deepEqual(talent, {
    cid: '66545013talent',
    kind: 'talent',
    name: '唐先生',
    job: '电装工程师(J10327)',
    badge: 0,
    time: '17:12',
    snippet: '人才复现：背景高度一致',
  });

  const rows = mapVueInboxItems([
    { cid: 'c1', unreadCount: 2, cName: '甲', jobName: '岗位A' },
    { cid: 'c1', unreadCount: 1, cName: '甲2', jobName: '岗位A' },
    { cid: 'c2', unreadCount: 0, cName: '乙', jobName: '岗位B' },
    { cid: 'line-1', unreadCount: 0, cName: '分隔', jobName: '' },
  ], NOW);
  assert.deepEqual(rows.map((r) => r.cid), ['c1', 'c2']);
  assert.equal(rows[0].badge, 2);
  assert.equal(rows[1].badge, 0);
});

test('job51 inbox: 时间与摘要格式', () => {
  assert.equal(formatInboxTime('2026-12-23 18:02:58', null, NOW), '18:02');
  assert.equal(formatInboxTime('2026-12-22 21:13:49', null, NOW), '昨天');
  assert.equal(formatInboxTime('2026-12-17 11:01:09', null, NOW), '12/17');
  assert.equal(formatInboxTime('2025-01-02 11:01:09', null, NOW), '2025-01-02');
  assert.equal(formatInboxTime('', 1797559611, NOW), '12/18');

  assert.equal(formatInboxSnippet({ messageForShow: '[新招呼] 已带前缀', cloudCustomData: JSON.stringify({ deliverSend: { data: { messageType: 'greet' } } }) }), '[新招呼] 已带前缀');
  assert.equal(formatInboxSnippet({ messageForShow: '', text: '兜底文本' }), '兜底文本');
  assert.equal(formatInboxSnippet(null), '');
});
