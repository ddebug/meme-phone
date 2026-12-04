import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  auxSettings, auxPreset, auxPresetFor, auxStatus, auxGenerate, transcriptOf,
  cleanPromptTags, parseAgentAction, summarizeChat, runAgent,
} from '../meme/side-api.js';

function stateWith(auxId = '') {
  return {
    settings: {
      api: {
        activeChat: 'api_chat',
        presets: [
          { id: 'api_chat', name: '聊天用的', engine: 'openai', url: 'https://a.example.com', key: 'k1', model: 'm1' },
          { id: 'api_aux', name: '豆包副 API', engine: 'openai', url: 'https://ark.example.com', key: 'k2', model: 'doubao-x' },
          { id: 'api_tavern', name: '酒馆 API', engine: 'tavern', url: '', key: '', model: '' },
        ],
      },
      aux: { apiId: auxId },
    },
  };
}

test('没指定副 API 时借当前聊天接口', () => {
  const state = stateWith('');
  const { preset, source } = auxPreset(state);
  assert.equal(source, 'chat');
  assert.equal(preset.id, 'api_chat');
});

test('只有酒馆接口时不自动借酒馆当副 API', () => {
  const state = stateWith('');
  state.settings.api.presets = [{ id: 'api_tavern', name: '酒馆 API', engine: 'tavern', url: '', key: '', model: '' }];
  state.settings.api.activeChat = 'api_tavern';
  const { preset, source } = auxPreset(state);
  assert.equal(preset, null);
  assert.equal(source, 'none');
  assert.equal(auxStatus(state).ready, false);
  assert.match(auxStatus(state).text, /设为副 API/);
});

test('指定了副 API 就用那一套，不受聊天接口影响', () => {
  const state = stateWith('api_aux');
  const { preset, source } = auxPreset(state);
  assert.equal(source, 'aux');
  assert.equal(preset.name, '豆包副 API');
  assert.match(auxStatus(state).text, /副 API · 豆包副 API/);
});

test('单个功能可以单独换一套接口，优先于默认副 API', () => {
  const state = stateWith('api_aux');
  state.settings.aux.features = { summary: '', prompt: '', agent: '' };
  state.settings.aux.features.prompt = 'api_chat';
  const prompt = auxPresetFor(state, 'prompt');
  assert.equal(prompt.source, 'feature');
  assert.equal(prompt.preset.id, 'api_chat');
  assert.match(auxStatus(state, 'prompt').text, /写绘图提示词单独指定/);

  const agent = auxPresetFor(state, 'agent');
  assert.equal(agent.source, 'aux');
  assert.equal(agent.preset.id, 'api_aux');
});

test('副 API 缺 Key 时状态标出来，但套用酒馆模型仍算就绪', () => {
  const state = stateWith('api_aux');
  state.settings.api.presets[1].key = '';
  assert.equal(auxStatus(state).ready, false);
  assert.match(auxStatus(state).text, /还缺 Key/);

  const tavern = stateWith('api_tavern');
  assert.equal(auxStatus(tavern).ready, true);
});

test('auxSettings 缺字段就地补齐', () => {
  const state = { settings: {} };
  const aux = auxSettings(state);
  assert.equal(aux.apiId, '');
  assert.deepEqual(aux.features, { summary: '', prompt: '', agent: '' });
  state.settings.aux = { apiId: 42 };
  assert.equal(auxSettings(state).apiId, '');
});

test('auxGenerate 把 preset 原样交给宿主，并返回 trim 后的文本', async () => {
  let seen = null;
  const host = {
    generate: async (payload) => {
      seen = payload;
      return { text: '  总结好了  ' };
    },
  };
  const text = await auxGenerate({ host, preset: { id: 'p1' }, system: 's', prompt: 'p' });
  assert.equal(text, '总结好了');
  assert.equal(seen.preset.id, 'p1');
  assert.equal(seen.system, 's');
  assert.equal(seen.demo, false);
});

test('auxGenerate 超时会中断并报超时', async () => {
  const host = {
    generate: ({ signal }) => new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  };
  await assert.rejects(
    () => auxGenerate({ host, preset: { id: 'p1' }, prompt: 'p', timeoutMs: 20 }),
    /超时/,
  );
});

test('auxGenerate 把宿主的 error 抛出来', async () => {
  const host = { generate: async () => ({ error: '接口返回 401' }) };
  await assert.rejects(() => auxGenerate({ host, preset: { id: 'p1' }, prompt: 'p' }), /401/);
});

test('transcriptOf 只留文字、按角色标注，并截断超长内容', () => {
  const text = transcriptOf([
    { from: 'them', text: '在吗' },
    { from: 'me', text: '在' },
    { from: 'them', text: '   ' },
  ], '小林');
  assert.equal(text, '小林：在吗\n我：在');

  const long = transcriptOf([{ from: 'them', text: 'x'.repeat(50) }], 'TA', 20);
  assert.equal(long.length, 20);
});

test('summarizeChat 空聊天直接报错，不发请求', async () => {
  let called = false;
  const host = { generate: async () => { called = true; return { text: 'x' }; } };
  await assert.rejects(() => summarizeChat({ host, preset: { id: 'p' }, contactName: 'TA', messages: [] }), /没有能总结/);
  assert.equal(called, false);
});

test('cleanPromptTags 去掉代码块、引号、中文逗号', () => {
  assert.equal(
    cleanPromptTags('```\n提示词：1girl,  solo，night\n```'),
    '1girl, solo, night',
  );
});

test('parseAgentAction 容忍前后废话和代码块', () => {
  assert.deepEqual(
    parseAgentAction('好的\n```json\n{"tool":"prompt","args":{"description":"雨夜"}}\n```'),
    { tool: 'prompt', args: { description: '雨夜' } },
  );
  assert.equal(parseAgentAction('没有 JSON'), null);
  assert.equal(parseAgentAction('{"args":{}}'), null);
});

test('runAgent 先调工具、再用工具结果收尾', async () => {
  const replies = [
    '{"tool":"summary","args":{"contact":"小林"}}',
    '{"tool":"reply","args":{"text":"总结好了：你们约了周六"}}',
  ];
  let index = 0;
  const host = { generate: async () => ({ text: replies[index++] }) };
  const used = [];
  const result = await runAgent({
    host,
    preset: { id: 'p' },
    ask: '帮我总结和小林的聊天',
    runTool: async (tool, args) => {
      used.push([tool, args.contact]);
      return '小林：周六见\n我：好';
    },
  });
  assert.equal(result.text, '总结好了：你们约了周六');
  assert.deepEqual(used, [['summary', '小林']]);
  assert.equal(result.steps.length, 1);
  assert.equal(result.steps[0].tool, 'summary');
});

test('runAgent 工具抛错也继续，把失败原因交给模型', async () => {
  const replies = ['{"tool":"open","args":{"app":"nope"}}', '{"tool":"reply","args":{"text":"打不开"}}'];
  let index = 0;
  const host = { generate: async () => ({ text: replies[index++] }) };
  const result = await runAgent({
    host,
    preset: { id: 'p' },
    ask: '打开不存在的东西',
    runTool: async () => { throw new Error('没有这个 App'); },
  });
  assert.equal(result.text, '打不开');
  assert.match(result.steps[0].result, /没有这个 App/);
});
