import test from 'node:test';
import assert from 'node:assert/strict';

import { MAX_CONTEXT_TOKENS, contextBudgetError, requestStats } from '../meme/reply-context.js';

test('上下文上限固定 19 万 tk，没超不拦', () => {
  assert.equal(MAX_CONTEXT_TOKENS, 190000);
  assert.equal(contextBudgetError([]), '');
  assert.equal(contextBudgetError(undefined), '');
  assert.equal(contextBudgetError([{ role: 'user', content: '字'.repeat(1000) }]), '');
});

test('超过 19 万 tk 给出拦截原因，正好卡线不拦', () => {
  const exact = '字'.repeat(MAX_CONTEXT_TOKENS - 4);
  assert.equal(requestStats([{ role: 'user', content: exact }]).total, MAX_CONTEXT_TOKENS);
  assert.equal(contextBudgetError([{ role: 'user', content: exact }]), '');
  const blocked = contextBudgetError([{ role: 'user', content: `${exact}多` }]);
  assert.ok(blocked.includes('19 万'), blocked);
  assert.ok(blocked.includes('已拦截'), blocked);
});

test('prompt 也算进上下文上限', () => {
  const half = '字'.repeat(100000);
  assert.equal(contextBudgetError([], half), '');
  assert.ok(contextBudgetError([{ role: 'user', content: half }], half));
});
