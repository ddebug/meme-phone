import assert from 'node:assert/strict';
import { test, beforeEach, afterEach } from 'node:test';
import { novelaiImage, probeImageApi, __resetHostScriptForTests } from '../meme/host.js';

/* 1×1 PNG base64，模拟 NAI 直连返回的图片串 */
const PNG_B64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=';

/* 故意装一个「酒馆在线且存了 Key」的环境：出图也不许借它 */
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

test('有酒馆上下文也不打 /api/novelai，直接用插件自己的 Key 请求 NAI', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return reply(PNG_B64, 'image/png');
  };
  const out = await novelaiImage({
    url: 'https://image.novelai.net', key: 'pst-own-key', model: 'nai-diffusion-4-5-curated',
    width: 832, height: 1216, prompt: 'x',
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://image.novelai.net/ai/generate-image');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer pst-own-key');
  assert.match(out.url, /^data:image\/png;base64,/);
});

test('插件没填 Key 时直接报错，不去借酒馆里存的那把', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return reply(PNG_B64, 'image/png');
  };
  await assert.rejects(
    () => novelaiImage({ url: 'https://image.novelai.net', key: '', model: 'nai-diffusion-4-full', width: 64, height: 64, prompt: 'x' }),
    /先填 NovelAI 的 Key/,
  );
  assert.equal(called, false);
});

test('测试连接用插件自己的 Key 请求 /user/subscription，不走酒馆 status', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return reply(JSON.stringify({ tier: 3, active: true }), 'application/json');
  };
  const result = await probeImageApi({ engine: 'novelai', url: 'https://image.novelai.net', key: 'pst-own-key' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://image.novelai.net/user/subscription');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer pst-own-key');
  assert.equal(result.ok, true);
  assert.match(result.text, /Opus/);
});

test('测试连接没填 Key 时报错，没发请求', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return reply('{}', 'application/json');
  };
  await assert.rejects(
    () => probeImageApi({ engine: 'novelai', url: 'https://image.novelai.net', key: '' }),
    /先填 NovelAI Key/,
  );
  assert.equal(called, false);
});

test('V5 依旧直接请求事件流端点', async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return reply(PNG_B64, 'image/png');
  };
  await novelaiImage({
    url: 'https://image.novelai.net', key: 'pst-own-key', model: 'nai-diffusion-5-full',
    width: 64, height: 64, prompt: 'x',
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/ai\/generate-image-stream$/);
});

test('出图前先自检连通性，连不上就不发 POST', async () => {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET' });
    throw new Error('Failed to fetch');
  };
  await assert.rejects(
    () => novelaiImage({
      url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-4-full',
      width: 64, height: 64, prompt: 'x', preflight: true,
    }),
    /连不上 https:\/\/image\.novelai\.net/,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
});

test('自检通过后才发真正的出图请求', async () => {
  const calls = [];
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || 'GET' });
    if ((options.method || 'GET') === 'GET') return new Response('', { status: 200 });
    return reply(PNG_B64, 'image/png');
  };
  const out = await novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-4-full',
    width: 64, height: 64, prompt: 'x', preflight: true,
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[1].method, 'POST');
  assert.match(out.url, /^data:image\/png;base64,/);
});

test('取消生成会中止请求，不再重试', async () => {
  let calls = 0;
  globalThis.fetch = (url, options = {}) => new Promise((resolve, reject) => {
    calls += 1;
    options.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const controller = new AbortController();
  const pending = novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-4-full',
    width: 64, height: 64, prompt: 'x', signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(pending, /已取消生成/);
  assert.equal(calls, 1);
});

test('自检阶段点取消也立刻结束，不发 POST', async () => {
  let posts = 0;
  globalThis.fetch = (url, options = {}) => new Promise((resolve, reject) => {
    if ((options.method || 'GET') === 'POST') posts += 1;
    options.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const controller = new AbortController();
  const pending = novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-4-full',
    width: 64, height: 64, prompt: 'x', preflight: true, signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(pending, /已取消生成/);
  assert.equal(posts, 0);
});

test('响应头到了但图没传完，取消也能马上结束', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    headers: new Headers({ 'content-type': 'image/png' }),
    arrayBuffer: () => new Promise(() => {}),
    text: async () => '',
  });
  const controller = new AbortController();
  const pending = novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-4-full',
    width: 64, height: 64, prompt: 'x', signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 10);
  await assert.rejects(pending, /已取消生成/);
});
