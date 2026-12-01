import test from 'node:test';
import assert from 'node:assert/strict';

import { emptyState, chatFor, pushMessage, behaviorAllowed, replyItemsFor } from '../meme/data.js';
import { buildReplyMessages } from '../meme/reply-context.js';

function fixture() {
  const state = emptyState();
  state.contacts.c1 = { id: 'c1', name: '沈砚', kind: 'char' };
  const chat = chatFor(state, 'c1');
  pushMessage(state, chat.id, { from: 'me', text: '在吗' });
  return { state, chat, contact: state.contacts.c1, preset: state.settings.reply.presets[0] };
}

function itemOf(preset, id) {
  return preset.items.find(item => item.id === id);
}

test('行为标签都是预设条目，默认只开约定计划和改个签', async () => {
  const { state, chat, contact, preset } = fixture();
  const ids = ['transfer', 'redpacket', 'membership', 'plan', 'friend', 'signature']
    .map(key => `reply_item_behavior_${key}`);
  ids.forEach(id => assert.ok(itemOf(preset, id), `${id} 在预设里`));
  assert.deepEqual(behaviorAllowed(state, chat), {
    transfer: false, redpacket: false, membership: false, plan: true, friend: false, signature: true,
  });
  const { messages } = await buildReplyMessages(state, chat, contact, { memoryText: '' });
  const text = messages.map(message => message.content).join('\n');
  assert.ok(text.includes('[约定计划]一句话标题'), '开着的计划标签进上下文');
  assert.ok(!text.includes('[转账]金额|留言'), '关着的转账标签不进上下文');
});

test('打开行为条目后标签才会进上下文，解析也才放行', async () => {
  const { state, chat, contact, preset } = fixture();
  itemOf(preset, 'reply_item_behavior_transfer').enabled = true;
  assert.equal(behaviorAllowed(state, chat).transfer, true);
  const { messages } = await buildReplyMessages(state, chat, contact, { memoryText: '' });
  assert.ok(messages.map(message => message.content).join('\n').includes('[转账]金额|留言'));
});

test('时间说明和表情包说明是独立条目，关掉后数据还在、提醒消失', async () => {
  const { state, chat, contact, preset } = fixture();
  state.emoji = [{ id: 'e1', name: '抱抱', char: '🫂' }];
  itemOf(preset, 'reply_item_time_note').enabled = false;
  itemOf(preset, 'reply_item_emoji_note').enabled = false;
  const { messages } = await buildReplyMessages(state, chat, contact, { memoryText: '' });
  const text = messages.map(message => message.content).join('\n');
  assert.ok(text.includes('【时间信息】'), '时间数据还在');
  assert.ok(!text.includes('角色的手机能看到当前时间'), '时间说明条目关掉后不再出现');
  assert.ok(text.includes('抱抱（🫂）'), '表情数据还在');
  assert.ok(!text.includes('不要编造表情库'), '表情说明条目关掉后不再出现');
});

test('小剧场按当前类型只注入一条类型条目加协议，其余条目不进上下文', async () => {
  const { state, chat, contact, preset } = fixture();
  const { messages } = await buildReplyMessages(state, chat, contact, { memoryText: '', theaterKind: 'meta' });
  const theater = messages.filter(message => message.source.startsWith('小剧场'));
  assert.deepEqual(theater.map(message => message.source), ['小剧场 · Meta', '小剧场 · 输出协议']);
  assert.ok(theater[0].content.includes('吐槽'));
  assert.ok(theater[1].content.includes('「Meta」'));
});

test('关掉小剧场类型条目后，这一轮不再带类型要求但协议还在', async () => {
  const { state, chat, contact, preset } = fixture();
  itemOf(preset, 'reply_item_theater_daily').enabled = false;
  const { messages, report } = await buildReplyMessages(state, chat, contact, { memoryText: '', theaterKind: 'daily' });
  assert.ok(!messages.some(message => message.source === '小剧场 · 日常'));
  assert.ok(messages.some(message => message.source === '小剧场 · 输出协议'));
  assert.equal(report.items.find(item => item.id === 'reply_item_theater_daily')?.status, 'disabled');
});

test('不写小剧场时，四种类型和协议都标成这轮不用', async () => {
  const { state, chat, contact } = fixture();
  const { messages, report } = await buildReplyMessages(state, chat, contact, { memoryText: '' });
  assert.ok(!messages.some(message => message.source.startsWith('小剧场')));
  ['reply_item_theater_daily', 'reply_item_theater_meta', 'reply_item_theater_dream', 'reply_item_theater_nsfw', 'reply_item_theater_protocol']
    .forEach(id => assert.equal(report.items.find(item => item.id === id)?.status, 'theater-idle'));
});

test('旧预设升级时补齐行为、说明和小剧场条目', () => {
  const { preset } = fixture();
  const ids = replyItemsFor({ ...emptyState(), settings: { reply: { presets: [preset] } } }, null).map(item => item.id);
  ['reply_item_behavior_plan', 'reply_item_time_note', 'reply_item_emoji_note', 'reply_item_theater_protocol']
    .forEach(id => assert.ok(ids.includes(id), `${id} 已补齐`));
});
