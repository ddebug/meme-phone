/**
 * 发送前确认：所有真正出站的模型请求都先经过这里。
 *
 * 只负责两件事：把「将要发出去的内容」摊开给用户看，并等一个明确的确认。
 * 不组装上下文、不改请求参数，取消时只返回 false，由调用方决定怎么退出。
 */

import { esc } from './shell.js';
import { requestStats } from './reply-context.js';
import { countTextTokens } from './host.js';

const ROLE_LABEL = { system: '系统', user: '用户', assistant: '角色' };
let queue = Promise.resolve();

function formatNumber(value) {
  return Number(value || 0).toLocaleString('zh-CN');
}

/** 多个请求同时要确认时排队，避免第二个把第一个的弹层顶掉。 */
export function confirmOutgoingRequest(ctx, payload) {
  if (!ctx || typeof ctx.openSheet !== 'function') return Promise.resolve(true);
  if (ctx.shell?.closed) return Promise.resolve(false);
  if (ctx.state?.settings?.chat?.confirmSend === false) return Promise.resolve(true);
  const task = () => openConfirm(ctx, payload);
  const run = queue.then(task, task);
  queue = run.then(() => undefined, () => undefined);
  return run;
}

async function openConfirm(ctx, payload) {
  /* 关手机时排队还没轮到的那几条，到这里直接按取消收掉，不再往已经销毁的界面里弹 */
  if (ctx?.shell?.closed) return false;
  const info = await describe(payload);
  if (ctx?.shell?.closed) return false;
  return new Promise(resolve => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    try {
      ctx.openSheet({
        kind: 'confirm',
        title: `发送前确认 · ${String(payload.label || '模型请求')}`,
        confirm: payload.kind === 'image' ? '确认出图' : '确认发送',
        render: () => confirmBodyHtml(payload, info),
        onConfirm: () => finish(true),
        onCancel: () => finish(false),
        onClose: () => finish(false),
      });
    } catch {
      /* 弹层打不开就别拦着用户，按放行处理 */
      finish(true);
    }
  });
}

async function describe(payload) {
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const stats = requestStats(messages);
  let total = stats.total;
  let exact = false;
  if (messages.length) {
    /* 真 tokenizer 只算一次总文本；拿不到就退回本地估算，别为每条消息各调一次。 */
    const joined = messages.map(message => String(message.content || '')).join('\n');
    const real = await countTextTokens(joined, 1500);
    if (Number.isFinite(real) && real >= 0) {
      total = Math.round(real + messages.length * 4);
      exact = true;
    }
  }
  return { ...stats, total, exact };
}

function messageHtml(message, index, info) {
  const row = info.rows[index] || {};
  const role = ROLE_LABEL[message.role] || message.role || '消息';
  return `
    <div class="mp-req-msg">
      <div class="mp-req-msg-head">
        <span class="mp-req-role is-${esc(message.role || 'system')}">${esc(role)}</span>
        ${message.source ? `<span class="mp-req-src">${esc(message.source)}</span>` : ''}
        <span class="mp-req-tk">${formatNumber(row.tokens || 0)} tk</span>
      </div>
      <div class="mp-req-text">${esc(message.content)}</div>
    </div>`;
}

function fieldsHtml(fields) {
  const entries = Object.entries(fields || {}).filter(([, value]) => String(value ?? '').trim());
  if (!entries.length) return '';
  return `
    <div class="mp-req-fields">
      ${entries.map(([key, value]) => `
        <div class="mp-req-field"><span>${esc(key)}</span><b>${esc(value)}</b></div>`).join('')}
    </div>`;
}

function confirmBodyHtml(payload, info) {
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  const isImage = payload.kind === 'image';
  const count = isImage ? '1 次出图' : `${messages.length} 条消息`;
  const total = isImage ? '' : `<span class="mp-req-total">${info.exact ? '' : '≈ '}${formatNumber(info.total)} tk</span>`;
  const provider = [payload.provider, payload.endpoint].filter(Boolean).join(' · ');
  const promptRows = isImage ? `
    <div class="mp-req-msg">
      <div class="mp-req-msg-head"><span class="mp-req-role is-user">正面提示词</span></div>
      <div class="mp-req-text">${esc(payload.prompt || '')}</div>
    </div>
    ${payload.negative ? `
    <div class="mp-req-msg">
      <div class="mp-req-msg-head"><span class="mp-req-role is-system">反向提示词</span></div>
      <div class="mp-req-text">${esc(payload.negative)}</div>
    </div>` : ''}` : '';
  const list = isImage ? promptRows : messages.map((message, index) => messageHtml(message, index, info)).join('');
  return `
    <div class="mp-req-sum">
      <span class="mp-req-count">${esc(count)}</span>
      ${total}
      ${payload.model ? `<span class="mp-req-model">${esc(payload.model)}</span>` : ''}
    </div>
    ${provider ? `<div class="mp-req-provider">${esc(provider)}</div>` : ''}
    ${payload.note ? `<div class="mp-req-note">${esc(payload.note)}</div>` : ''}
    ${fieldsHtml(payload.fields)}
    <div class="mp-req-list">${list || '<div class="mp-empty">这次没有要发出去的正文。</div>'}</div>
    <div class="mp-req-foot">${isImage
      ? '取消就完全不发；Key 不在预览里显示。'
      : `tk 为${info.exact ? '酒馆分词器统计' : '本地估算'}（含每条消息 4 tk 开销），实际以接口返回的用量为准。取消就完全不发。`}</div>`;
}
