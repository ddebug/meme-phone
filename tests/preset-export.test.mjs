import test from 'node:test';
import assert from 'node:assert/strict';

import { emptyState, replyPresetsOf } from '../meme/data.js';
import { presetExportPayload, normalizeImportedPreset } from '../meme/apps/presets.js';

function defaultPreset() {
  return replyPresetsOf(emptyState())[0];
}

test('导出的单套预设带版本标记和可读字段', () => {
  const preset = defaultPreset();
  const payload = presetExportPayload(preset);
  assert.equal(payload.kind, 'meme-phone-reply-preset');
  assert.equal(payload.version, 1);
  assert.equal(payload.name, preset.name);
  assert.ok(payload.items.length > 10, '条目都带出来');
  assert.ok(payload.items.every(item => typeof item.id === 'string' && typeof item.label === 'string'));
});

test('导出的预设能被导入器原样吃回去', () => {
  const preset = defaultPreset();
  const payload = presetExportPayload(preset);
  const imported = normalizeImportedPreset(payload, 0, new Set());
  assert.equal(imported.items.length, payload.items.length);
  assert.deepEqual(imported.items.map(item => item.id), payload.items.map(item => item.id));
  assert.deepEqual(imported.items.map(item => item.content), payload.items.map(item => item.content));
  assert.deepEqual(imported.items.map(item => item.enabled), payload.items.map(item => item.enabled));
  assert.deepEqual(imported.groups, preset.groups);
});
