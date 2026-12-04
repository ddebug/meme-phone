/**
 * meme-phone · 助手
 *
 * 内置 agent 的落地页：调副 API，能总结聊天、写绘图提示词、打开 App，再把结果说回来。
 * 对话存在 state.assistant.messages 里，跟手机一起备份；busy 只在内存，不进存档。
 */

import { icon } from '../icons.js';
import { esc } from '../shell.js';
import { contactsOf, chatFor, newId } from '../data.js';
import { auxStatus, summarizeChat, writePrompt, runAgent } from '../side-api.js';
import { openAuxPicker } from './aux-picker.js';

let busy = false;
let lastError = '';

function assistantOf(state) {
  if (!state.assistant || typeof state.assistant !== 'object') state.assistant = { messages: [] };
  if (!Array.isArray(state.assistant.messages)) state.assistant.messages = [];
  return state.assistant;
}

const OPENABLE = {
  draw: { view: 'app-draw', name: '绘图' },
  chat: { view: 'app-chat', name: '聊天' },
  api: { view: 'app-api', name: '接口' },
  games: { view: 'app-games', name: '游戏' },
  settings: { view: 'app-settings', name: '设置' },
  contacts: { view: 'app-contacts', name: '通讯录' },
  music: { view: 'app-music', name: '音乐' },
  memory: { view: 'app-memory-presets', name: '记忆' },
};

function findContact(state, name) {
  const wanted = String(name || '').trim().toLowerCase();
  if (!wanted) return null;
  return contactsOf(state).find(item => String(item.name || '').toLowerCase() === wanted)
    || contactsOf(state).find(item => String(item.name || '').toLowerCase().includes(wanted))
    || contactsOf(state).find(item => wanted.includes(String(item.name || '').toLowerCase()))
    || null;
}

function rowsHtml(state) {
  const log = assistantOf(state).messages.slice(-40);
  if (!log.length) {
    return `<div class="mp-empty" style="padding:18px 0">问问它：总结和某个人的聊天、把一句中文改成绘图提示词，或者让它打开某个 App。</div>`;
  }
  return log.map(item => {
    const mine = item.role === 'user';
    const steps = Array.isArray(item.steps) && item.steps.length
      ? `<div class="mp-api-field-hint">${item.steps.map(step => `调了 ${esc(step.tool)}${step.args?.contact ? ` · ${esc(step.args.contact)}` : ''}`).join('；')}</div>`
      : '';
    return `
      <div class="mp-msg${mine ? ' me' : ''}">
        <div class="mp-msg-body">
          <div class="mp-bubble">${esc(item.text || '')}</div>
          ${steps}
        </div>
      </div>`;
  }).join('');
}

function render(ctx) {
  const status = auxStatus(ctx.state, 'agent');
  const log = assistantOf(ctx.state);
  const names = contactsOf(ctx.state).map(item => item.name).filter(Boolean).slice(0, 8);
  const head = `
    <div class="mp-thread-head">
      <button class="mp-back" data-act="back" type="button">${icon('back')}</button>
      <div class="mp-avatar" style="display:grid;place-items:center">${icon('spark')}</div>
      <div style="flex:1;min-width:0">
        <div class="mp-thread-name">助手</div>
        <div class="mp-thread-status"><span class="mp-dot"></span>${status.ready ? '副 API 就绪' : '还没配好副 API'}</div>
      </div>
      <button class="mp-icon-btn" data-act="as-clear" type="button" aria-label="清空对话">${icon('trash')}</button>
    </div>`;

  const apiCard = `
    <div class="mp-api-scheme" style="margin:10px 0 6px">
      <div class="mp-api-sec-head is-inside">
        <div class="mp-api-sec-copy">
          <div class="mp-api-scheme-kicker">副 API</div>
          <div class="mp-api-sec-sub">${esc(status.text)}</div>
        </div>
        <button class="mp-api-more-btn" data-act="as-open-api" type="button">去接口${icon('chevron')}</button>
      </div>
      ${names.length ? `<div class="mp-api-field-hint">能总结：${esc(names.join('、'))}</div>` : ''}
      <button class="mp-api-more-btn" data-act="as-aux" type="button">换接口：${esc(status.preset?.name || '没配副 API')}${icon('chevron')}</button>
    </div>`;

  const error = lastError ? `<div class="mp-composer-tip is-error">${esc(lastError)}</div>` : '';
  const typing = busy ? `<div class="mp-msg mp-msg-typing"><div class="mp-msg-body"><div class="mp-typing"><i></i><i></i><i></i></div></div></div>` : '';

  return `
    <div class="mp-thread">
      ${head}
      <div class="mp-messages" id="mpAsMessages">
        ${apiCard}
        ${rowsHtml(ctx.state)}
        ${typing}
      </div>
      <div class="mp-composer">
        ${error}
        <div class="mp-composer-row">
          <div class="mp-compose-box">
            <textarea class="mp-compose-input" rows="1" placeholder="让助手做点什么…" aria-label="给助手发消息"
              enterkeyhint="send" autocomplete="off" spellcheck="false" maxlength="1200"></textarea>
            <button class="mp-send is-on" data-act="as-send" type="button" aria-label="发送" ${busy ? 'disabled' : ''}>
              <span class="mp-send-now">${icon('send')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>`;
}

function scrollBottom(ctx) {
  const box = ctx.shell?.root?.querySelector('#mpAsMessages');
  if (box) box.scrollTop = box.scrollHeight;
}

async function send(ctx, text) {
  const ask = String(text || '').trim();
  if (!ask || busy) return;
  const log = assistantOf(ctx.state);
  const { preset } = auxStatus(ctx.state, 'agent');
  log.messages.push({ id: newId('as'), role: 'user', text: ask.slice(0, 1200), at: Date.now() });
  if (log.messages.length > 80) log.messages = log.messages.slice(-80);
  busy = true;
  lastError = '';
  ctx.save();
  ctx.rerender();
  scrollBottom(ctx);

  const names = contactsOf(ctx.state).map(item => item.name).filter(Boolean);
  try {
    const result = await runAgent({
      host: ctx.host,
      preset,
      ask,
      context: names.length ? `这台手机的联系人：${names.join('、')}。总结时 contact 直接用这里的名字。` : '这台手机还没有联系人。',
      history: log.messages.slice(0, -1).map(item => ({ role: item.role, text: item.text })),
      runTool: async (tool, args) => {
        if (tool === 'summary') {
          const contact = findContact(ctx.state, args.contact || args.name || args.who);
          if (!contact) return names.length ? `没找到这个人，现有联系人：${names.join('、')}` : '手机里还没有联系人';
          const chat = chatFor(ctx.state, contact.id);
          const text = await summarizeChat({
            host: ctx.host,
            preset,
            contactName: contact.name,
            messages: chat?.messages || [],
          });
          return `和「${contact.name}」的聊天总结：\n${text}`;
        }
        if (tool === 'prompt') {
          return await writePrompt({ host: ctx.host, preset, description: args.description || args.text || '' });
        }
        if (tool === 'open') {
          const key = String(args.app || '').replace(/^app-/, '');
          const target = OPENABLE[key];
          if (!target) return `没有「${key}」这个 App，能打开：${Object.keys(OPENABLE).join('、')}`;
          ctx.go(target.view);
          return `已打开${target.name}`;
        }
        return `没有「${tool}」这个工具，可用：summary / prompt / open / reply`;
      },
    });
    log.messages.push({ id: newId('as'), role: 'assistant', text: result.text, steps: result.steps, at: Date.now() });
  } catch (error) {
    lastError = error?.message || '副 API 没接通';
    log.messages.push({ id: newId('as'), role: 'assistant', text: `没做成：${lastError}`, at: Date.now() });
  } finally {
    busy = false;
    ctx.save();
    ctx.rerender();
    scrollBottom(ctx);
  }
}

export const assistantApp = {
  id: 'assistant',
  name: '助手',
  icon: 'spark',
  render,
  handle(ctx, act, data, event) {
    if (act === 'as-send') {
      const input = event?.target?.closest('.mp-composer')?.querySelector('textarea');
      const text = String(input?.value || '');
      if (input) input.value = '';
      send(ctx, text);
      return true;
    }
    if (act === 'as-clear') {
      ctx.openSheet({
        title: '清空和助手的对话？',
        items: [{ label: '清空', value: 'clear', icon: 'trash', danger: true }],
        onPick: () => {
          assistantOf(ctx.state).messages = [];
          lastError = '';
          ctx.save();
          ctx.rerender();
        },
      });
      return true;
    }
    if (act === 'as-aux') {
      openAuxPicker(ctx, 'agent', () => ctx.rerender());
      return true;
    }
    if (act === 'as-open-api') {
      ctx.go('app-api');
      return true;
    }
    return false;
  },
};
