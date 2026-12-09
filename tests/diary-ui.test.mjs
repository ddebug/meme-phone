import assert from 'node:assert/strict';
import { test } from 'node:test';

import { threadDiaryApp } from '../meme/apps/diary.js';

const DAY = '2026-12-07';

function makeState({ count = 70, entry = null, extraDays = [] } = {}) {
  const at0 = new Date(`${DAY}T10:00:00`).getTime();
  const messages = Array.from({ length: count }, (_, i) => ({
    id: `m${i}`, from: i % 2 ? 'me' : 'them', text: `第${i}句`, at: at0 + i * 60000, kind: 'text',
  }));
  for (const extra of extraDays) {
    const start = new Date(`${extra}T10:00:00`).getTime();
    for (let i = 0; i < 30; i += 1) {
      messages.push({ id: `${extra}_${i}`, from: i % 2 ? 'me' : 'them', text: `另${i}句`, at: start + i * 60000, kind: 'text' });
    }
  }
  messages.sort((a, b) => a.at - b.at);
  return {
    contacts: { c1: { id: 'c1', name: '沈砚' } },
    chats: { ch1: { id: 'ch1', contactId: 'c1', name: '沈砚', messages, createdAt: messages[0].at, updatedAt: messages.at(-1).at } },
    settings: { user: { name: '我' }, api: {} },
    diary: {
      enabled: true, pastOnly: true, prompt: '写日记', entries: {},
      contacts: { c1: entry ? { [DAY]: entry } : {} },
    },
  };
}

function makeCtx(state, overrides = {}) {
  return {
    state,
    shell: {},
    save: () => Promise.resolve(),
    rerender: () => {},
    toast: () => {},
    openSheet: () => {},
    ai: { diaryBatch: async () => JSON.stringify({ entries: [] }) },
    ...overrides,
  };
}

test('角色日记页只留日历，条数只在标题出现一次，日记 tk 有固定位置', () => {
  const state = makeState({ count: 70 });
  const html = threadDiaryApp.render(makeCtx(state), { contactId: 'c1' });
  assert.ok(!html.includes('mp-td-list'));
  assert.ok(!html.includes('按日期整理'));
  assert.equal((html.match(/70 条/g) || []).length, 1);
  assert.ok(html.includes('日记还没写'));
  assert.match(html, /data-act="td-generate-one"/);
});

test('有日记时显示日记约多少 tk', () => {
  const state = makeState({ count: 70, entry: { key: DAY, text: '今天聊了很久。'.repeat(20), tags: ['沈砚'], auto: true, contactId: 'c1', createdAt: 0 } });
  const html = threadDiaryApp.render(makeCtx(state), { contactId: 'c1' });
  assert.match(html, /原文约 [\d.]+k? tk · 日记约 \d+ tk/);
});

test('点「整理这一天」会真的发出这一次请求', async () => {
  const state = makeState({ count: 70 });
  const calls = [];
  const ctx = makeCtx(state, {
    ai: {
      diaryBatch: async (_ctx, payload) => {
        calls.push(payload.dates);
        return JSON.stringify({ entries: [{ date: DAY, content: '写好了' }] });
      },
    },
  });
  assert.equal(threadDiaryApp.handle(ctx, 'td-generate-one', { contact: 'c1', date: DAY }, null), true);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(calls, [[DAY]]);
});

test('「全部待整理」会带上所有待整理日期', async () => {
  const state = makeState({ count: 70, extraDays: ['2026-12-06'] });
  const calls = [];
  const ctx = makeCtx(state, {
    ai: {
      diaryBatch: async (_ctx, payload) => {
        calls.push(payload.dates);
        return JSON.stringify({ entries: payload.dates.map(date => ({ date, content: '写好了' })) });
      },
    },
  });
  assert.equal(threadDiaryApp.handle(ctx, 'td-generate-pending', { contact: 'c1' }, null), true);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], ['2026-12-06', DAY]);
});
