import test from 'node:test';
import assert from 'node:assert/strict';

import { emptyState, normalize, REPLY_LEAD_ID, REPLY_INSTRUCTION_ID } from '../meme/data.js';
import { DEFAULT_REPLY_PRESET } from '../meme/preset-defaults.js';
import { presetsApp, replyPresetApp } from '../meme/apps/presets.js';

test('默认回复预设与用户导出的「自然发消息」一致', () => {
  const preset = emptyState().settings.reply.presets[0];
  assert.equal(preset.id, 'reply_natural');
  assert.equal(preset.name, '自然发消息');
  assert.equal(preset.items.length, DEFAULT_REPLY_PRESET.items.length);
  assert.equal(preset.groups.length, DEFAULT_REPLY_PRESET.groups.length);
  assert.deepEqual(preset.items.map(item => item.id), DEFAULT_REPLY_PRESET.items.map(item => item.id));
  assert.deepEqual(preset.groups.map(group => group.id), DEFAULT_REPLY_PRESET.groups.map(group => group.id));
  assert.equal(
    preset.items.find(item => item.id === REPLY_LEAD_ID).content,
    DEFAULT_REPLY_PRESET.items.find(item => item.id === REPLY_LEAD_ID).content,
  );
  assert.equal(
    preset.items.find(item => item.id === REPLY_INSTRUCTION_ID).content,
    DEFAULT_REPLY_PRESET.items.find(item => item.id === REPLY_INSTRUCTION_ID).content,
  );
  assert.equal(preset.items.find(item => item.id === 'reply_item_phone_records').enabled, true);
});

test('旧存档归一化后仍是新的 41 条默认预设，不会被旧版条目替换', () => {
  const state = normalize(emptyState());
  const preset = state.settings.reply.presets.find(item => item.id === 'reply_natural');
  assert.ok(preset);
  assert.deepEqual(preset.items.map(item => item.id), DEFAULT_REPLY_PRESET.items.map(item => item.id));
  assert.deepEqual(preset.groups.map(group => group.id), DEFAULT_REPLY_PRESET.groups.map(group => group.id));
});

test('恢复默认条目会恢复新的条目和分组，同时保留当前回复指令正文', () => {
  const state = emptyState();
  const preset = state.settings.reply.presets[0];
  const ctx = {
    state,
    go() {},
    save() {},
    rerender() {},
    toast() {},
    openSheet(sheet) { this.sheet = sheet; },
    ai: { clearPreview() {} },
  };
  presetsApp.handle(ctx, 'reply-open', { id: preset.id });
  preset.items = [{
    id: REPLY_INSTRUCTION_ID,
    label: '回复指令',
    role: 'system',
    content: '用户改过的正文',
    enabled: false,
    deletable: true,
    order: 0,
  }];
  preset.groups = [{ id: 'custom', name: '自定义组', kind: 'chat' }];
  preset.context = { character: false };

  assert.equal(replyPresetApp.handle(ctx, 'reply-item-reset', {}), true);
  assert.match(ctx.sheet.note, /41 条/);
  ctx.sheet.onPick('reset');

  assert.equal(preset.items.length, DEFAULT_REPLY_PRESET.items.length);
  assert.equal(preset.groups.length, DEFAULT_REPLY_PRESET.groups.length);
  const main = preset.items.find(item => item.id === REPLY_INSTRUCTION_ID);
  assert.equal(main.content, '用户改过的正文');
  assert.equal(main.enabled, false);
  assert.equal(preset.context.character, true);
});
