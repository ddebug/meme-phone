import assert from 'node:assert/strict';
import { test, beforeEach, afterEach } from 'node:test';
import { novelaiImage, probeImageApi, __resetHostScriptForTests } from '../meme/host.js';

/* 1×1 PNG base64，模拟酒馆后端返回的图片串 */
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';

function installHost() {
  globalThis.SillyTavern = {
    getContext: () => ({
      getRequestHeaders: () => ({ 'X-CSRF-Token': 'csrf' }),
    }),
  };
}

beforeEach(() => {
  __resetHostScriptForTests();
  installHost();
});

afterEach(() => {
  delete globalThis.SillyTavern;
  delete globalThis.fetch;
  __resetHostScriptForTests();
});

function reply(body, type = 'text/plain', status = 200) {
  return new Response(body, { status, headers: { 'content-type': type } });
}

test('酒馆里有 Key 时走 /api/novelai/generate-image，浏览器不直连 NAI', async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return reply(PNG_B64);
  };
  const out = await novelaiImage({
    url: 'https://image.novelai.net', key: '', model: 'nai-diffusion-4-5-curated',
    width: 832, height: 1216, prompt: 'x',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0], '/api/novelai/generate-image');
  assert.match(out.url, /^data:image\/png;base64,/);
});

test('走后端时带 CSRF 头，请求体只发酒馆认的字段', async () => {
  let seen = null;
  globalThis.fetch = async (url, options) => {
    seen = { url: String(url), options };
    return reply(PNG_B64);
  };
  await novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-4-5-full',
    width: 832, height: 1216, prompt: 'p', negative: 'n', steps: 28, scale: 5,
    sampler: 'k_euler_ancestral', noise: 'karras', seed: 123,
  });
  assert.equal(seen.options.headers['X-CSRF-Token'], 'csrf');
  const body = JSON.parse(seen.options.body);
  assert.equal(body.prompt, 'p');
  assert.equal(body.negative_prompt, 'n');
  assert.equal(body.seed, 123);
  assert.equal('parameters' in body, false);
});

test('酒馆里没存 Key（400）时回退直连，并用插件自己的 Key', async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).startsWith('/api/novelai')) return reply('', 'text/plain', 400);
    return reply(PNG_B64, 'image/png');
  };
  const out = await novelaiImage({
    url: 'https://image.novelai.net', key: 'pst-real', model: 'nai-diffusion-4-full',
    width: 64, height: 64, prompt: 'x',
  });
  assert.equal(calls[0], '/api/novelai/generate-image');
  assert.match(calls[1], /novelai\.net\/ai\/generate-image$/);
  assert.match(out.url, /^data:image\/png;base64,/);
});

test('酒馆没存 Key 且插件也没填 Key 时，报清楚的提示', async () => {
  globalThis.fetch = async () => reply('', 'text/plain', 400);
  await assert.rejects(
    () => novelaiImage({ url: 'https://image.novelai.net', key: '', model: 'nai-diffusion-4-full', width: 64, height: 64, prompt: 'x' }),
    /酒馆里还没存 NovelAI Key/,
  );
});

test('V5 不走酒馆后端（酒馆的请求结构不支持），直接请求事件流端点', async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return reply(PNG_B64, 'image/png');
  };
  await novelaiImage({
    url: 'https://image.novelai.net', key: 'pst-real', model: 'nai-diffusion-5-full',
    width: 64, height: 64, prompt: 'x',
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/ai\/generate-image-stream$/);
});

test('测试连接优先用酒馆后端的订阅状态', async () => {
  let seen = null;
  globalThis.fetch = async (url, options) => {
    seen = { url: String(url), options };
    return reply(JSON.stringify({ tier: 3, active: true }), 'application/json');
  };
  const result = await probeImageApi({ engine: 'novelai', url: 'https://image.novelai.net', key: '' });
  assert.equal(seen.url, '/api/novelai/status');
  assert.equal(result.ok, true);
  assert.match(result.text, /Opus/);
});
