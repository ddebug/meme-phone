import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
import { novelaiImage, decodeImagePayload } from '../meme/host.js';

/* 1×1 PNG，模拟 FINAL 事件里的裸图二进制。 */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64',
);

afterEach(() => {
  delete globalThis.fetch;
});

/* ---- 测试用的最小 msgpack 编码（只覆盖事件流用到的类型） ---- */
function encStr(value) {
  const bytes = new TextEncoder().encode(value);
  return [0xa0 | bytes.length, ...bytes];
}

function encBin(bytes) {
  return [0xc4, bytes.length, ...bytes];
}

function encUint(value) {
  return [0xcc, value];
}

function encMap(pairs) {
  const body = pairs.flatMap(([key, value]) => [...encStr(key), ...value]);
  return [0x80 | pairs.length, ...body];
}

/* 4 字节大端长度前缀 + 单条 msgpack 消息 */
function encFrame(message) {
  const len = message.length;
  return [(len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...message];
}

function reply(body, type = 'application/msgpack', status = 200) {
  return new Response(Buffer.from(body), { status, headers: { 'content-type': type } });
}

function lastFetch() {
  let captured = null;
  globalThis.fetch = async (url, options) => {
    captured = { url, options };
    return reply(PNG, 'image/png');
  };
  return () => captured;
}

test('事件流 msgpack 响应：取 FINAL 裸图解成 PNG data URL', async () => {
  const event = encMap([
    ['event_type', encStr('final')],
    ['image', encBin([...PNG])],
    ['step_ix', encUint(0)],
    ['samp_ix', encUint(0)],
    ['gen_id', encStr('g1')],
  ]);
  const buffer = Uint8Array.from(encFrame(event)).buffer;
  const { url } = await decodeImagePayload(buffer, 'application/msgpack', 'NovelAI');
  assert.match(url, /^data:image\/png;base64,/);
});

test('V5 模型打到 generate-image-stream 端点', async () => {
  const capture = lastFetch();
  await novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-5-full',
    width: 64, height: 64, prompt: 'x',
  });
  const fetched = capture();
  assert.match(fetched.url, /\/ai\/generate-image-stream$/);
});

test('V4.5 模型走 ZIP 端点（与酒馆同款，不带 stream 字段）', async () => {
  let captured = null;
  globalThis.fetch = async (url, options) => { captured = { url, options }; return reply(PNG, 'image/png'); };
  await novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-4-5-curated',
    width: 64, height: 64, prompt: 'x',
  });
  assert.match(captured.url, /\/ai\/generate-image$/);
  assert.equal('stream' in JSON.parse(captured.options.body).parameters, false);
});

test('V3 模型走同步 ZIP 端点，且请求体不带 stream 字段', async () => {
  let captured = null;
  globalThis.fetch = async (url, options) => { captured = { url, options }; return reply(PNG, 'image/png'); };
  await novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-3',
    width: 64, height: 64, prompt: 'x',
  });
  assert.match(captured.url, /\/ai\/generate-image$/);
  const body = JSON.parse(captured.options.body);
  assert.equal('stream' in body.parameters, false);
});

test('V5 请求体带 stream: msgpack，V3/V4 不带', async () => {
  let captured = null;
  globalThis.fetch = async (url, options) => { captured = { url, options }; return reply(PNG, 'image/png'); };
  await novelaiImage({
    url: 'https://image.novelai.net', key: 'k', model: 'nai-diffusion-5-full',
    width: 64, height: 64, prompt: 'x',
  });
  assert.equal(JSON.parse(captured.options.body).parameters.stream, 'msgpack');
});
