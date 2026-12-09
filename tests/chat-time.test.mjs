import test from 'node:test';
import assert from 'node:assert/strict';

import { emptyState, chatFor, pushMessage } from '../meme/data.js';
import { threadApp } from '../meme/apps/chat.js';

function render(messages) {
  const state = emptyState();
  state.contacts.c1 = { id: 'c1', name: '沈砚', kind: 'char' };
  const chat = chatFor(state, 'c1');
  for (const message of messages) pushMessage(state, chat.id, message);
  const ctx = {
    state,
    shell: { quote: {}, live: { inputValue: '' }, msgWindow: {}, subOpen: {} },
    world: {},
    save() {},
    go() {},
    toast() {},
    rerender() {},
  };
  return threadApp.render(ctx, { chatId: chat.id });
}

function metas(html) {
  return html.match(/<div class="mp-msg-meta">[\s\S]*?<\/div>/g) || [];
}

test('聊天时间：自己发的第一条消息气泡下面也显示时间', () => {
  const base = Date.now() - 3600_000;
  const html = render([
    { from: 'me', text: '第一条', at: base },
    { from: 'me', text: '第二条', at: base + 60_000 },
  ]);
  const list = metas(html);
  assert.equal(list.length, 2);
  for (const meta of list) assert.match(meta, /\d{2}:\d{2}/);
  assert.doesNotMatch(html, /class="mp-time"/, '自己不重复插居中时间');
});

test('聊天时间：对方消息段首仍保留居中时间，气泡下不重复', () => {
  const base = Date.now() - 3600_000;
  const html = render([
    { from: 'them', text: '对方第一条', at: base },
    { from: 'me', text: '我的一条', at: base + 60_000 },
  ]);
  assert.match(html, /<div class="mp-time">\d{2}:\d{2}<\/div>/);
  const list = metas(html);
  assert.equal(list.length, 2);
  assert.doesNotMatch(list[0], /\d{2}:\d{2}/);
  assert.match(list[1], /\d{2}:\d{2}/);
});
