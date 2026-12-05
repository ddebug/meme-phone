import test from 'node:test';
import assert from 'node:assert/strict';

import { emptyState, chatFor, pushMessage } from '../meme/data.js';
import { applyManualTurn } from '../meme/apps/chat.js';

function fixture() {
  const state = emptyState();
  state.contacts.c1 = { id: 'c1', name: '沈砚', kind: 'char' };
  const chat = chatFor(state, 'c1');
  const pending = pushMessage(state, chat.id, { from: 'me', text: '在吗', pending: true });
  return { state, chat, pending };
}

test('空文本不写入', () => {
  const { state, chat } = fixture();
  const before = chat.messages.length;
  assert.deepEqual(applyManualTurn(state, chat, '   \n ', {}), []);
  assert.equal(chat.messages.length, before);
});

test('一行一个气泡，from 都是 them，并清掉待回', () => {
  const { state, chat, pending } = fixture();
  const added = applyManualTurn(state, chat, '刚到家\n你吃饭了吗', {});
  assert.equal(added.length, 2);
  assert.deepEqual(added.map(message => message.text), ['刚到家', '你吃饭了吗']);
  added.forEach(message => {
    assert.equal(message.from, 'them');
    assert.equal(message.kind, 'text');
    assert.ok(!message.pending);
  });
  const target = chat.messages.find(message => String(message.id) === String(pending.id));
  assert.ok(target && !target.pending, '待回标记被清掉');
  assert.equal(chat.unread, 0);
});

test('带 [消息] 标签时按解析器拆气泡', () => {
  const { state, chat } = fixture();
  const added = applyManualTurn(state, chat, '[消息]第一句\n[消息]第二句', {});
  assert.equal(added.length, 2);
  assert.deepEqual(added.map(message => message.text), ['第一句', '第二句']);
});

test('失败后的 replaceIds 占位气泡会被替换掉', () => {
  const { state, chat } = fixture();
  const ghost = pushMessage(state, chat.id, { from: 'them', kind: 'text', text: ' ', placeholder: true });
  chat.failedTurn = { kind: 'reply', replaceIds: [ghost.id], reason: '断了', at: 1 };
  const added = applyManualTurn(state, chat, '我自己写', {});
  assert.equal(added.length, 1);
  assert.ok(!chat.messages.some(message => String(message.id) === String(ghost.id)), '旧占位没了');
  assert.equal(chat.failedTurn, null);
  assert.equal(chat.messages.at(-1).text, '我自己写');
});

test('没有 chat 时安全返回', () => {
  const { state } = fixture();
  assert.deepEqual(applyManualTurn(state, null, '随便一句', {}), []);
});
