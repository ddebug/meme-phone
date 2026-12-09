import test from 'node:test';
import assert from 'node:assert/strict';

import { emptyState, chatFor, pushMessage, normalizeReplyItems, REPLY_LEAD_ID } from '../meme/data.js';
import { REPLY_LEAD_PROMPT, DEFAULT_REPLY_PRESET } from '../meme/preset-defaults.js';
import { buildReplyMessages, proactiveLead } from '../meme/reply-context.js';

const defaultLead = DEFAULT_REPLY_PRESET.items.find(item => item.id === REPLY_LEAD_ID)?.content || '';

function fixture() {
  const state = emptyState();
  state.contacts.c1 = { id: 'c1', name: '沈砚', kind: 'char' };
  const chat = chatFor(state, 'c1');
  return { state, chat, contact: state.contacts.c1, preset: state.settings.reply.presets[0] };
}

test('场景提示是预设里的普通条目，正文与导出预设一致', () => {
  const { preset } = fixture();
  const lead = preset.items.find(item => item.id === REPLY_LEAD_ID);
  assert.ok(lead, '默认预设包含场景提示条目');
  assert.equal(lead.label, '场景提示');
  assert.equal(lead.content, defaultLead);
  assert.equal(lead.editable, true);
  const defaultLeadItem = DEFAULT_REPLY_PRESET.items.find(item => item.id === REPLY_LEAD_ID);
  assert.equal(lead.deletable, defaultLeadItem.deletable);
  assert.equal(preset.items[0].id, REPLY_LEAD_ID, '场景提示排在第一条');
});

test('普通回复的场景提示来自条目，联系人名字替换 {{char}}', async () => {
  const { state, chat, contact } = fixture();
  pushMessage(state, chat.id, { from: 'me', text: '在吗' });
  const { messages } = await buildReplyMessages(state, chat, contact, { memoryText: '' });
  assert.equal(messages[0].source, '场景提示');
  assert.equal(messages[0].content, defaultLead.replaceAll('{{char}}', contact.name));
  assert.equal(messages.filter(message => message.source === '场景提示').length, 1);
});

test('关掉场景提示条目后，普通回复不再带这句话', async () => {
  const { state, chat, contact, preset } = fixture();
  preset.items.find(item => item.id === REPLY_LEAD_ID).enabled = false;
  const { messages, report } = await buildReplyMessages(state, chat, contact, { memoryText: '' });
  assert.ok(!messages.some(message => message.source === '场景提示'));
  assert.equal(report.items.find(item => item.id === REPLY_LEAD_ID)?.status, 'disabled');
});

test('主动开口顶替场景提示的内容，不会多出一条', async () => {
  const { state, chat, contact } = fixture();
  const lead = proactiveLead(state, contact, chat);
  const { messages } = await buildReplyMessages(state, chat, contact, { memoryText: '', proactive: true, lead });
  const hits = messages.filter(message => message.source === '场景提示');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].content, lead);
});

test('旧预设缺少场景提示时自动补回，顺序仍在最前', () => {
  const items = normalizeReplyItems([
    { id: 'reply_item_main', label: '回复指令', content: '随便聊', order: 0 },
  ], {});
  assert.equal(items[0].id, REPLY_LEAD_ID);
  assert.equal(items[0].content, REPLY_LEAD_PROMPT);
});
