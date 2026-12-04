import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawApp } from '../meme/apps/draw.js';

function baseCtx() {
  const state = { settings: {}, draw: null };
  const ctx = {
    state,
    save: () => Promise.resolve(true),
    rerender: () => { ctx.html = drawApp.render(ctx); },
    toast: () => {},
    go: () => {},
    openSheet: () => {},
    html: '',
  };
  ctx.html = drawApp.render(ctx);
  return ctx;
}

test('出图页只剩方案条、画面、生成和参数', () => {
  const ctx = baseCtx();
  assert.match(ctx.html, /mp-draw-bar/);
  assert.match(ctx.html, /data-act="draw-run"/);
  assert.match(ctx.html, /data-act="draw-prompt"/);
  assert.match(ctx.html, /data-act="draw-tab-config"/);
  assert.doesNotMatch(ctx.html, /data-act="draw-api-new"/);
  assert.doesNotMatch(ctx.html, /data-act="draw-preset-new"/);
});

test('接口与预设收进配置页，返回键先退回出图页', () => {
  const ctx = baseCtx();
  assert.equal(drawApp.handle(ctx, 'draw-tab-config', {}, null), true);
  assert.match(ctx.html, /data-act="draw-api-new"/);
  assert.match(ctx.html, /data-act="draw-preset-new"/);
  assert.doesNotMatch(ctx.html, /data-act="draw-run"/);

  assert.equal(drawApp.handle(ctx, 'back', {}, null), true);
  assert.match(ctx.html, /data-act="draw-run"/);
  assert.doesNotMatch(ctx.html, /data-act="draw-api-new"/);
});

test('出图页按返回交给外壳退出 App', () => {
  const ctx = baseCtx();
  assert.equal(drawApp.handle(ctx, 'back', {}, null), false);
});

test('回桌面会把配置页收起', () => {
  const ctx = baseCtx();
  drawApp.handle(ctx, 'draw-tab-config', {}, null);
  assert.equal(drawApp.handle(ctx, 'home', {}, null), false);
  ctx.rerender();
  assert.match(ctx.html, /data-act="draw-run"/);
});
