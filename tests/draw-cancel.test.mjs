import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawApp } from '../meme/apps/draw.js';

function readyCtx() {
  const state = { settings: {}, draw: null };
  const toasts = [];
  const ctx = {
    state,
    _toasts: toasts,
    save: () => Promise.resolve(true),
    rerender() { ctx.html = drawApp.render(ctx); },
    toast(message) { toasts.push(message); },
    go: () => {},
    openSheet: () => {},
    html: '',
  };
  ctx.html = drawApp.render(ctx);
  ctx.state.settings.image.presets[0].key = 'pst-test';
  ctx.state.draw.lastPrompt = '1girl';
  ctx.rerender();
  return ctx;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test('取消后界面立刻退出生成中，不等卡住的请求回来', async () => {
  const oldFetch = globalThis.fetch;
  let aborts = 0;
  /* 模拟系统层卡死：收到 abort 也不 reject，晚一点才回一个响应 */
  globalThis.fetch = (url, options = {}) => new Promise(resolve => {
    options.signal?.addEventListener('abort', () => { aborts += 1; });
    setTimeout(() => resolve(new Response('', { status: 200 })), 120);
  });
  try {
    const ctx = readyCtx();
    assert.equal(drawApp.handle(ctx, 'draw-run', {}, null), true);
    assert.match(ctx.html, /生成中… 点一下取消/);
    /* 等请求真的发出去（中间还有一层发送前确认的异步放行），再点取消 */
    await sleep(10);
    assert.equal(ctx.state.draw.busy, true);

    assert.equal(drawApp.handle(ctx, 'draw-run', {}, null), true);
    assert.doesNotMatch(ctx.html, /生成中/);
    assert.match(ctx.html, /生成一张/);
    assert.ok(aborts >= 1);
    assert.ok(ctx._toasts.includes('已取消这次生成'));

    await sleep(180);
    assert.doesNotMatch(ctx.html, /生成中/);
    assert.equal(ctx.state.draw.busy, false);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('取消不会把「已取消」当成失败横幅留在页面上', async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = (url, options = {}) => new Promise((resolve, reject) => {
    options.signal?.addEventListener('abort', () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      reject(error);
    });
  });
  try {
    const ctx = readyCtx();
    drawApp.handle(ctx, 'draw-run', {}, null);
    drawApp.handle(ctx, 'draw-run', {}, null);
    await sleep(30);
    assert.doesNotMatch(ctx.html, /mp-draw-error/);
    assert.doesNotMatch(ctx.html, /生成中/);
    assert.equal(ctx.state.draw.busy, false);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('存档里残留的 busy 进页面就清掉，不假装还在生成', () => {
  const ctx = readyCtx();
  ctx.state.draw.busy = true;
  ctx.rerender();
  assert.match(ctx.html, /生成一张/);
  assert.doesNotMatch(ctx.html, /生成中/);
});

test('落盘快照不带 busy', async () => {
  const oldStorage = globalThis.localStorage;
  const memory = new Map();
  globalThis.localStorage = {
    getItem: key => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => memory.set(key, String(value)),
  };
  try {
    const { createStore } = await import('../meme/store.js');
    const store = createStore({ useLocalStorage: true });
    store.replace({ draw: { busy: true, history: [] }, settings: {} });
    await store.flush();
    const saved = JSON.parse(memory.get('meme-phone-state'));
    assert.equal(saved.meme.draw.busy, undefined);
    assert.deepEqual(saved.meme.draw.history, []);
  } finally {
    if (oldStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = oldStorage;
  }
});
