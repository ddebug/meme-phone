import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assistantApp } from '../meme/apps/assistant.js';

function baseState() {
  return {
    contacts: [],
    chats: {},
    settings: {
      api: { activeChat: 'api_a', presets: [{ id: 'api_a', name: '副 API', engine: 'openai', url: 'https://x', key: 'k', model: 'm' }] },
      aux: { apiId: 'api_a' },
    },
    assistant: { messages: [] },
  };
}

function baseCtx(state, host) {
  return {
    state,
    host,
    shell: { root: null },
    save: () => Promise.resolve(true),
    rerender: () => {},
    toast: () => {},
    go: () => {},
    openSheet: () => {},
  };
}

test('助手页能渲染出副 API 状态和输入框', () => {
  const state = baseState();
  const html = assistantApp.render(baseCtx(state, {}));
  assert.match(html, /助手/);
  assert.match(html, /副 API/);
  assert.match(html, /data-act="as-send"/);
});

test('点「去接口」跳到接口页', () => {
  const state = baseState();
  let went = '';
  const ctx = { ...baseCtx(state, {}), go: view => { went = view; } };
  assert.equal(assistantApp.handle(ctx, 'as-open-api', {}, null), true);
  assert.equal(went, 'app-api');
});

test('发一句话：先落用户消息，再把助手回复写进存档', async () => {
  const state = baseState();
  const ctx = baseCtx(state, { generate: async () => ({ text: '{"tool":"reply","args":{"text":"在的"}}' }) });
  const fakeEvent = { target: { closest: () => ({ querySelector: () => ({ value: '在吗' }) }) } };
  assert.equal(assistantApp.handle(ctx, 'as-send', {}, fakeEvent), true);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(state.assistant.messages.length, 2);
  assert.equal(state.assistant.messages[0].text, '在吗');
  assert.equal(state.assistant.messages[1].text, '在的');
});

test('副 API 报错时把原因写进对话，不吞掉', async () => {
  const state = baseState();
  const ctx = baseCtx(state, { generate: async () => ({ error: '接口返回 401' }) });
  const fakeEvent = { target: { closest: () => ({ querySelector: () => ({ value: '试试' }) }) } };
  assistantApp.handle(ctx, 'as-send', {}, fakeEvent);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(state.assistant.messages.length, 2);
  assert.match(state.assistant.messages[1].text, /401/);
});
