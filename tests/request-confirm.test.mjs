import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { generate, novelaiImage, setOutgoingConfirm, __resetHostScriptForTests } from '../meme/host.js';
import { confirmOutgoingRequest } from '../meme/request-confirm.js';

const customPreset = {
  engine: 'custom',
  url: 'http://127.0.0.1:8080',
  path: '/v1/chat/completions',
  model: 'm',
  key: 'k',
};

function stubHost() {
  globalThis.SillyTavern = {
    getContext: () => ({
      generateRaw: async () => '酒馆回复',
      getRequestHeaders: () => ({}),
    }),
  };
}

afterEach(() => {
  setOutgoingConfirm(null);
  delete globalThis.SillyTavern;
  delete globalThis.fetch;
  __resetHostScriptForTests();
});

test('文字请求会带着完整正文来确认；点取消就一个请求都不发', async () => {
  stubHost();
  let calls = 0;
  let seen = null;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '不该发出去' } }] }) };
  };
  setOutgoingConfirm(payload => { seen = payload; return false; });

  await assert.rejects(
    () => generate({
      messages: [
        { role: 'system', content: '回复要求' },
        { role: 'user', content: '在吗' },
      ],
      preset: customPreset,
      demo: false,
      label: '聊天回复',
    }),
    /已取消这次发送/,
  );
  assert.equal(calls, 0);
  assert.equal(seen.kind, 'text');
  assert.equal(seen.label, '聊天回复');
  assert.equal(seen.note, undefined);
  assert.equal(seen.messages.length, 2);
  assert.equal(seen.messages[1].content, '在吗');
  assert.match(seen.provider, /自定义接口/);
});

test('确认之后才真的把请求发出去', async () => {
  stubHost();
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '好的' } }] }) };
  };
  setOutgoingConfirm(async () => true);

  const result = await generate({
    messages: [{ role: 'user', content: '你好' }],
    preset: customPreset,
    demo: false,
  });
  assert.equal(result.text, '好的');
  assert.equal(calls, 1);
});

test('出图同样先确认；取消就不自检也不发 POST', async () => {
  let calls = 0;
  let seen = null;
  globalThis.fetch = async () => { calls += 1; return new Response('', { status: 200 }); };
  setOutgoingConfirm(payload => { seen = payload; return false; });

  await assert.rejects(
    () => novelaiImage({
      url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-4-full',
      width: 64, height: 64, prompt: '1girl, solo', negative: 'lowres', preflight: true,
    }),
    /已取消这次发送/,
  );
  assert.equal(calls, 0);
  assert.equal(seen.kind, 'image');
  assert.match(seen.prompt, /1girl/);
  assert.equal(seen.fields.尺寸, '64×64');
});

test('确认弹层：确认返回 true，取消返回 false；关掉开关直接放行', async () => {
  const sheets = [];
  const ctx = {
    state: { settings: { chat: {} } },
    openSheet: sheet => sheets.push(sheet),
    toast: () => {},
  };
  const pending = confirmOutgoingRequest(ctx, {
    kind: 'text', label: '聊天回复', provider: '酒馆', messages: [{ role: 'user', content: 'hi' }],
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(sheets.length, 1);
  assert.match(sheets[0].title, /发送前确认/);
  sheets[0].onConfirm();
  assert.equal(await pending, true);

  const denied = confirmOutgoingRequest(ctx, {
    kind: 'text', label: '聊天回复', messages: [{ role: 'user', content: 'hi' }],
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  sheets[1].onClose();
  assert.equal(await denied, false);

  ctx.state.settings.chat.confirmSend = false;
  assert.equal(await confirmOutgoingRequest(ctx, { kind: 'text', messages: [] }), true);
  assert.equal(sheets.length, 2);
});

test('关手机后，排队中的确认直接按取消，不再弹层', async () => {
  const sheets = [];
  const ctx = {
    state: { settings: { chat: {} } },
    shell: { closed: false },
    openSheet: sheet => sheets.push(sheet),
  };
  const first = confirmOutgoingRequest(ctx, {
    kind: 'text', messages: [{ role: 'user', content: '第一条' }],
  });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(sheets.length, 1);

  const second = confirmOutgoingRequest(ctx, {
    kind: 'text', messages: [{ role: 'user', content: '第二条' }],
  });
  ctx.shell.closed = true;
  sheets[0].onClose();

  assert.equal(await first, false);
  assert.equal(await second, false);
  assert.equal(sheets.length, 1);
});
