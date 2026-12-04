import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auxPickLabel, openAuxPicker, openAuxDefaultPicker } from '../meme/apps/aux-picker.js';

function baseState() {
  return {
    settings: {
      api: {
        activeChat: 'api_chat',
        presets: [
          { id: 'api_chat', name: '聊天接口', engine: 'openai', url: 'https://chat.example.com/v1', key: 'k', model: 'm' },
          { id: 'api_aux', name: '豆包副 API', engine: 'openai', url: 'https://ark.example.com/api/v3', key: 'k2', model: 'ep-x' },
        ],
      },
      aux: { apiId: 'api_aux', features: { summary: '', prompt: 'api_chat', agent: '' } },
    },
  };
}

function fakeCtx(state) {
  const seen = { sheets: [] };
  return {
    state,
    seen,
    save: () => Promise.resolve(true),
    rerender: () => {},
    toast: () => {},
    openSheet: sheet => { seen.sheets.push(sheet); },
  };
}

test('功能没单独指定时显示跟随默认', () => {
  const state = baseState();
  assert.equal(auxPickLabel(state, 'summary'), '跟随默认 · 豆包副 API');
  assert.equal(auxPickLabel(state, 'prompt'), '聊天接口');
});

test('点一项就写进 features 并回调', () => {
  const state = baseState();
  const ctx = fakeCtx(state);
  let done = null;
  openAuxPicker(ctx, 'summary', value => { done = value; });
  assert.equal(ctx.seen.sheets.length, 1);
  assert.match(ctx.seen.sheets[0].title, /总结聊天/);
  ctx.seen.sheets[0].onPick('api_chat');
  assert.equal(state.settings.aux.features.summary, 'api_chat');
  assert.equal(done, 'api_chat');
});

test('选「跟随默认」把功能项清空', () => {
  const state = baseState();
  const ctx = fakeCtx(state);
  openAuxPicker(ctx, 'prompt');
  ctx.seen.sheets[0].onPick('');
  assert.equal(state.settings.aux.features.prompt, '');
  assert.equal(auxPickLabel(state, 'prompt'), '跟随默认 · 豆包副 API');
});

test('默认副 API 也能改', () => {
  const state = baseState();
  const ctx = fakeCtx(state);
  openAuxDefaultPicker(ctx);
  ctx.seen.sheets[0].onPick('api_chat');
  assert.equal(state.settings.aux.apiId, 'api_chat');
  assert.equal(auxPickLabel(state, 'agent'), '跟随默认 · 聊天接口');
});

test('未知功能不弹面板', () => {
  const ctx = fakeCtx(baseState());
  assert.equal(openAuxPicker(ctx, 'nope'), false);
  assert.equal(ctx.seen.sheets.length, 0);
});
