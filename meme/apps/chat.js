/**
 * meme-phone · 聊天
 * 两个页面：会话列表（app-chat）与单人会话（thread）。
 */

import { icon } from '../icons.js';
import {
  chatsOf, chatById, lastMessage, contactById, pushMessage, chatFor, contactsOf,
  wakeAllowed, messagePreview, addExtrasEntry, theaterKindFor, THEATER_KINDS, theaterKindById,
  apiPresetsOf, memoryPresetsOf, memoryPresetFor,
  replyPresetsOf, replyPresetFor, replyContextFor, normalizeReplyItems,
  chatHistoryFor, effectiveTavernHistory, pendingUserMessages, pendingUserCount, clearPendingMessages,
  behaviorAllowed,
} from '../data.js';
import { memoryEffectiveSummary, memoryPresetTitle } from '../memory.js';
import { diaryDayStatuses, diaryFingerprint, diaryNeedsWrite, diaryParamsFingerprint, diaryRoleEntries } from '../diary.js';
import { requestStats, estimateTokens, proactiveLead, serializeMessage, MAX_CONTEXT_TOKENS } from '../reply-context.js';
import { createChatExport, parseChatTransferText, mergeChatHistory, mergeDiaryEntries, MAX_CHAT_TRANSFER_BYTES } from '../chat-transfer.js';
import { avatarHtml, chatAvatarHtml, copyText, esc, shortText, timeText } from '../shell.js';
import { isWorldChat, storyDateOf } from '../world.js';
import { auxStatus, summarizeChat } from '../side-api.js';
import { openAuxPicker } from './aux-picker.js';
import { renderBehaviorBubble, isSystemBehavior, parseBehaviorReply } from '../behavior.js';
import {
  applyBehaviorMessage, appointmentByMessage, respondAppointment, completeAppointment,
  respondFriendRequest, friendRequests, walletBalance, refundTransfer, revokeMembership,
  cancelAppointment,
} from '../behavior-domains.js';

const REPLY_POOL = {
  沈砚: ['到楼下了，风比刚才小一点。', '你先忙，我在便利店坐着。', '记得吃点东西，别又是咖啡。', '刚看到你窗户还亮着。', '我先不催你了。\n[潜台词]其实我还在楼下等着。\n[心里]她要是再忙一个小时，我就把这份饭团先吃掉。'],
  江迟: ['那首歌我存下来了。', '下次你在车上再放一次。', '今天听了一下午，副歌有点上头。'],
  林小满: ['雨好像小了一点。', '你带伞了吗。', '我这边刚停，云还很厚。'],
  顾南风: ['书店这本我觉得你会喜欢。', '封面是深蓝色的，摸起来有点粗。', '要给你留着吗。'],
};

/* 输入栏加号：和 acsus 一样在当前页面展开工具面板，不再弹一层列表。 */
const COMPOSER_PLUS_ITEMS = [
  { value: 'photo', label: '照片', icon: 'image' },
  { value: 'emoji', label: '表情', icon: 'smile' },
  { value: 'poke', label: '戳一戳', icon: 'spark' },
  { value: 'quote', label: '引用', icon: 'reply' },
  { value: 'transfer', label: '转账', icon: 'transfer' },
  { value: 'redpacket', label: '红包', icon: 'wallet' },
  { value: 'plan', label: '约定', icon: 'plan' },
  { value: 'membership', label: '送会员', icon: 'spark' },
  { value: 'theater', label: '剧场设置', icon: 'theater' },
  { value: 'extra', label: '存剧场', icon: 'bookmark' },
  { value: 'manual', label: '代写一条', icon: 'edit' },
];

function poolFor(contact) {
  return REPLY_POOL[contact?.name] || ['嗯，我在。', '刚看到消息。', '你说吧，我听着。'];
}

function pick(list) { return list[Math.floor(Math.random() * list.length)]; }

/** 设置里不显示「默认 / 跟随」这类占位名，直接给真正生效的名字。 */
function settingName(name, fallback) {
  const raw = String(name || '').trim();
  if (!raw || ['默认', '默认方案', '默认回复方式', '跟随', '自动'].includes(raw)) return fallback;
  return raw;
}

/* --------------------------------------------------------- 请求调试栏 */

let activeThreadId = '';

/* 聊天一页渲染多少条：只影响屏幕，不影响发给模型的历史条数。 */
export const THREAD_PAGE = 80;

/** 取聊天要渲染的那一页；返回起始下标和可见消息。 */
export function threadWindow(messages, shown = THREAD_PAGE) {
  const list = Array.isArray(messages) ? messages : [];
  const page = Math.max(1, Number(shown) || THREAD_PAGE);
  const startIndex = Math.max(0, list.length - page);
  return { startIndex, visible: list.slice(startIndex) };
}
let debugPendingKey = '';
let debugSeq = 0;

/* --------------------------------------------------------- 生成任务控制器
 * 发送 / 主动开口 / 重生成共用：每个会话同一时刻只允许一个有效生成任务，
 * 其他会话不被全局锁阻塞。任务冻结会话身份与状态代次，提交前后都再校验。
 * 停止按钮会先 abort 当前信号；自定义接口能真正掐断 fetch，酒馆 quiet prompt
 * 没有取消入口时只丢弃晚到的结果，不把假回复写进聊天。 */
const activeGenerations = new Map(); // chatId -> { reqId, epoch, kind, done, cancelReason, abort }
let generationSeq = 0;

export function startGeneration(ctx, chatId, kind) {
  const existing = activeGenerations.get(chatId);
  if (existing && !existing.done) return null;
  const task = {
    reqId: `g${++generationSeq}`, epoch: ctx.epoch(), kind, done: false, cancelReason: '',
    abort: typeof AbortController === 'function' ? new AbortController() : null,
  };
  activeGenerations.set(chatId, task);
  return task;
}

export function generationValid(ctx, task, chatId) {
  if (!task || task.done) return false;
  if (task.cancelReason) return false;                 // 已取消：晚到的结果一律不写
  if (task.epoch !== ctx.epoch()) return false;        // 导入 / 清空已整份替换状态
  const chat = chatById(ctx.state, chatId);
  return Boolean(chat);                                // 会话已被删除
}

/** 释放这一轮申请的常亮额度：生成结束 / 取消 / 关手机都要走到。 */
function releaseTaskWake(task) {
  if (!task || !task.releaseWake) return;
  try { task.releaseWake(); } catch { /* 平台没接就跳过 */ }
  task.releaseWake = null;
}

export function finishGeneration(chatId) {
  const task = activeGenerations.get(chatId);
  if (task) {
    task.done = true;
    releaseTaskWake(task);
    activeGenerations.delete(chatId);
  }
}

/** 取消会话上的在途任务：先 abort 可中止的请求，再让晚到的结果失效。 */
export function cancelGeneration(chatId, reason = 'state-replaced') {
  const task = activeGenerations.get(chatId);
  if (task) {
    task.cancelReason = reason;
    task.abort?.abort?.();
    task.done = true;
    releaseTaskWake(task);
    activeGenerations.delete(chatId);
  }
}

/** 仅供测试：清空在途任务表。 */
export function __resetGenerationsForTests() {
  activeGenerations.clear();
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

/* 找出一条消息所属的完整角色轮次（多气泡整轮）。返回带索引的消息数组。 */
export function turnMessages(chat, message) {
  const messages = chat.messages || [];
  const index = messages.findIndex(item => item.id === message.id);
  if (index < 0) return [];
  const turnId = message.turnId;
  if (turnId) {
    const group = messages
      .map((item, i) => ({ item, i }))
      .filter(entry => entry.item.turnId === turnId && entry.item.from === 'them');
    if (group.length) return group;
  }
  /* 老存档没有 turnId：回退到「上一条 me/system 之后的连续 them 段」。 */
  let start = index;
  while (start - 1 >= 0 && messages[start - 1].from === 'them') start -= 1;
  const group = [];
  for (let i = start; i <= index; i += 1) {
    if (messages[i].from === 'them') group.push({ item: messages[i], i });
  }
  return group;
}

/* 心理活动按「一轮回复」生成一次，存在这轮第一条气泡上；
   同一轮里点任何一条气泡的头像，都看这一轮那一条心理活动。 */
export function mindForMessage(chat, message) {
  if (!message || message.from !== 'them') return '';
  const own = String(message.inner || '').trim();
  if (own) return own;
  const group = turnMessages(chat, message);
  const hit = group.find(entry => String(entry.item.inner || '').trim());
  return hit ? String(hit.item.inner).trim() : '';
}


function debugEnabled(ctx) {
  /* 默认关着，想要的人自己去设置里打开（老存档里写着开的仍然开） */
  return ctx.state.settings?.chat?.debugBar === true;
}

function debugKey(ctx, chat) {
  const last = chat.messages?.[chat.messages.length - 1];
  return [
    chat.id,
    chat.messages?.length || 0,
    last?.id || '',
    (ctx.state.extrasOn || []).includes(String(chat.contactId)) ? 'theater' : 'plain',
    ctx.state.settings?.api?.activeChat || '',
    replyPresetFor(ctx.state, chat)?.id || '',
    JSON.stringify(chat.history || {}),
    (ctx.state.diary?.enabled !== false ? 'diaryon' : 'diaryoff') + ':' + diaryFingerprint(ctx.state.diary?.contacts?.[chat.contactId] || {}),
    diaryParamsFingerprint(ctx.state, chat),
    ctx.state.settings?.memory?.activeId || '',
    ctx.state.settings?.memory?.readMode || '',
    wakeAllowed(ctx.state, chat) ? 'wake' : 'nowake',
  ].join('|');
}

function debugMode(ctx, chat, pendingCount = pendingUserCount(chat)) {
  if (pendingCount > 0) return 'reply';
  return wakeAllowed(ctx.state, chat) ? 'proactive' : 'none';
}

/** 在缓存的 base 上补这一轮；只看已经发出去（待回）的消息，不跟着输入框里的草稿算。 */
function debugMessages(ctx, chat, contact, cache) {
  const pending = pendingUserMessages(chat);
  const mode = debugMode(ctx, chat, pending.length);
  const messages = (cache.messages || []).map(message => ({ ...message }));
  if (mode === 'proactive') {
    const lead = proactiveLead(ctx.state, contact, chat);
    const index = messages.findIndex(message => message.source === '场景提示');
    if (index >= 0) messages[index] = { ...messages[index], content: lead };
    else messages.push({ role: 'system', content: lead, source: '场景提示' });
    messages.push({ role: 'user', content: '（现在没有新消息，主动开启聊天，按回复预设的格式发送。）', source: '主动消息占位' });
  } else if (mode === 'reply') {
    const who = ctx.state.settings?.user?.name || '我';
    const parts = pending.map(message => ({ message, text: serializeMessage(message) })).filter(item => item.text);
    parts.forEach((item, index) => {
      const stamp = item.message.at ? `[${timeText(item.message.at)}] ` : '';
      messages.push({
        role: 'user',
        content: `${index === 0 ? `${who}：` : ''}${stamp}${item.text}`,
        source: '最后一条聊天',
      });
    });
  }
  return { mode, messages };
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('zh-CN');
}

function debugGroupHtml(group) {
  return `
    <div class="mp-debug-group">
      <span class="mp-debug-dot mp-debug-dot-${group.key}"></span>
      <span class="mp-debug-group-name">${esc(group.label)}</span>
      <span class="mp-debug-group-meta">${formatNumber(group.chars)} 字</span>
      <span class="mp-debug-num">${formatNumber(group.tokens)} tk</span>
    </div>`;
}

function debugPanelHtml(ctx, chat, contact, cache) {
  const { mode, messages } = debugMessages(ctx, chat, contact, cache);
  const stats = requestStats(messages);
  const skipped = (cache.report?.items || []).filter(item => item.status !== 'injected');
  const want = mode === 'proactive' ? '主动开口' : mode === 'reply' ? '这一轮' : '基础上下文';
  const groups = stats.groups;
  const total = stats.total || 1;
  const bars = groups.map(group => `<span class="mp-debug-seg mp-debug-seg-${group.key}" style="width:${Math.max(2, Math.round(group.tokens / total * 100))}%"></span>`).join('');
  const report = cache.report || {};
  const budget = report.charBudget ? `${formatNumber(report.charUsed || 0)} / ${formatNumber(report.charBudget)} 字` : '';
  const inputWarn = report.overLimitInput ? '<div class="mp-composer-tip is-error">当前这条消息过长，建议缩短后再发送。</div>' : '';
  const budgetWarn = !report.overLimitInput && report.overBudget ? '<div class="mp-composer-tip is-error">整套上下文已超出预算，部分条目可能不会注入。</div>' : '';
  const preset = cache.replyPreset?.name || '回复预设';
  const model = cache.model;
  const modelName = model ? `${model.name || model.model || '当前接口'}${model.model && model.name ? ` · ${model.model}` : ''}` : '酒馆 API';

  return `
    <div class="mp-debug-panel">
      <div class="mp-debug-summary">
        <div class="mp-debug-summary-main">${want} · ≈ ${formatNumber(stats.total)} tk${budget ? ` · 上下文 ${budget}` : ''}</div>
        <div class="mp-debug-model">${esc(modelName)} · ${esc(preset)}</div>
      </div>
      <div class="mp-debug-share" aria-hidden="true">${bars || '<span class="mp-debug-seg mp-debug-seg-empty" style="width:100%"></span>'}</div>
      ${inputWarn}${budgetWarn}
      <div class="mp-debug-list">${groups.map(debugGroupHtml).join('') || '<div class="mp-debug-empty">这一轮没有可发送的消息。</div>'}</div>
      ${skipped.length ? `
      <details class="mp-debug-more">
        <summary>未进入这一次</summary>
        ${skipped.map(item => `<div class="mp-debug-skip"><span>${esc(item.label || '条目')}</span><small>${esc(item.reason || item.status || '')}</small></div>`).join('')}
      </details>` : ''}
      <div class="mp-debug-foot">token 数为预估值，实际以模型分词与接口计费为准；单次请求上限 ${Math.round(MAX_CONTEXT_TOKENS / 10000)} 万 tk，超了直接拦截不发。${mode === 'none' ? ' 空发送已关闭，这里只显示基础上下文。' : ''}</div>
    </div>`;
}

function debugBarHtml(ctx, chat, contact) {
  if (!debugEnabled(ctx)) return '';
  const cache = ctx.shell.debugPreview;
  const open = Boolean(ctx.shell.debugOpen?.[chat.id]);
  const ready = cache?.chatId === chat.id && Array.isArray(cache.messages) && cache.key === debugKey(ctx, chat);
  const loading = !ready;
  let head = '统计中…';
  let mode = '';
  if (ready) {
    const built = debugMessages(ctx, chat, contact, cache);
    const stats = requestStats(built.messages);
    mode = built.mode;
    head = mode === 'none' ? '输入后统计' : `≈ ${formatNumber(stats.total)} tk`;
  } else if (cache?.chatId === chat.id && cache.error) {
    head = '统计失败';
  }
  return `
    <div class="mp-debug${open ? ' is-open' : ''}${loading ? ' is-loading' : ''}${mode === 'proactive' ? ' is-proactive' : ''}">
      <button class="mp-debug-head" data-act="debug-toggle" data-chat="${chat.id}" type="button" aria-expanded="${open ? 'true' : 'false'}">
        <span class="mp-debug-title">${mode === 'proactive' ? '主动开口' : '请求预览'}</span>
        <span class="mp-debug-tk" data-debug-tk>${head}</span>
        <span class="mp-debug-caret">${icon('chevron')}</span>
      </button>
      ${open && ready ? debugPanelHtml(ctx, chat, contact, cache) : ''}
      ${open && !ready ? `<div class="mp-debug-panel"><div class="mp-debug-empty">${cache?.error ? `统计失败：${esc(cache.error)}` : '正在读这一轮的上下文…'}</div>${cache?.error ? `<button class="mp-debug-retry" data-act="debug-refresh" data-chat="${chat.id}" type="button">重新统计</button>` : ''}</div>` : ''}
    </div>`;
}

function ensureDebugPreview(ctx, chat, contact) {
  if (!debugEnabled(ctx)) return;
  const key = debugKey(ctx, chat);
  const cache = ctx.shell.debugPreview;
  if (cache?.chatId === chat.id && cache.key === key) return;
  if (debugPendingKey === key) return;
  debugPendingKey = key;
  const seq = ++debugSeq;
  setTimeout(async () => {
    try {
      const value = await ctx.ai.preview(chat, contact);
      if (seq !== debugSeq || activeThreadId !== chat.id) return;
      ctx.shell.debugPreview = { chatId: chat.id, ...value, key };
    } catch (error) {
      if (seq !== debugSeq || activeThreadId !== chat.id) return;
      ctx.shell.debugPreview = { chatId: chat.id, key, error: String(error?.message || error || '统计失败') };
    } finally {
      if (debugPendingKey === key) debugPendingKey = '';
      if (activeThreadId === chat.id && ctx.shell.root?.querySelector?.('.mp-thread')) ctx.rerender();
    }
  }, 180);
}

/* 聊天设置页：行样式沿用全局设置页，不另造一套 */
function chatSetRow(chatId, { iconName, title, sub, act, toggle, value, danger, kind }) {
  return `
    <button class="mp-set-row${danger ? ' is-danger' : ''}" data-act="${act}" data-chat="${esc(chatId)}"${kind ? ` data-kind="${esc(kind)}"` : ''} type="button">
      <span class="mp-set-ico">${icon(iconName)}</span>
      <span class="mp-set-name">${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      ${toggle !== undefined
        ? `<span class="mp-switch${toggle ? ' on' : ''}"></span>`
        : value ? `<span class="mp-set-value">${esc(value)}</span>` : ''}
      ${toggle === undefined ? `<span style="color:var(--text-4)">${icon('chevron')}</span>` : ''}
    </button>`;
}

/* 历史条数的显示口径：0 表示全部。 */
function phoneCountLabelFor(limit) {
  const count = Number(limit);
  return Number.isFinite(count) && count > 0 ? `${count} 条` : '全部';
}

/* 数字设置行：直接填数字，change 时立即保存，交互对齐 acsus 的聊天设置。 */
function chatNumberRow(chatId, { iconName, title, sub, act, value, placeholder, min = 1, max = 50 }) {
  const maxAttr = max ? ` max="${max}"` : '';
  return `
    <label class="mp-set-row mp-set-row-number">
      <span class="mp-set-ico">${icon(iconName)}</span>
      <span class="mp-set-name">${esc(title)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>
      <input class="mp-set-number" type="number" inputmode="numeric"
        min="${min}"${maxAttr} step="1"
        value="${esc(value)}" placeholder="${esc(placeholder)}"
        data-act="${act}" data-chat="${esc(chatId)}" aria-label="${esc(title)}">
    </label>`;
}

function saveMessageExtra(ctx, chat, contact, message) {
  const list = (ctx.state.extras[chat.contactId] = ctx.state.extras[chat.contactId] || []);
  const item = {
    id: 'x' + Date.now().toString(36),
    title: (message.text || '这一条').slice(0, 12),
    kind: theaterKindFor(ctx.state),
    sections: [{ title: '原文', content: message.text || '' }],
    date: new Date(message.at || Date.now()).toLocaleDateString('sv-SE'),
    lines: [message.text || ''],
    messageId: message.id,
    chatId: chat.id,
  };
  list.unshift(item);
  ctx.save();
  return item;
}

function openMessageExtra(ctx, chat, contact, message) {
  const extras = (ctx.state.extras[chat.contactId] || [])
    .filter(item => item.messageId === message.id);
  if (extras.length === 1) {
    ctx.go('extra-detail', { contactId: chat.contactId, extraId: extras[0].id });
    return;
  }
  if (extras.length > 1) {
    ctx.openSheet({
      title: '这条消息的小剧场',
      items: extras.map(item => ({ label: item.title, value: item.id, icon: 'theater' })),
      onPick: (value) => ctx.go('extra-detail', { contactId: chat.contactId, extraId: value }),
    });
    return;
  }
  ctx.openSheet({
    title: '这条消息还没有小剧场',
    items: [
      { label: '把这条存成小剧场', value: 'save', icon: 'theater' },
      { label: '看 TA 的全部小剧场', value: 'all', icon: 'book' },
    ],
    onPick: (value) => {
      if (value === 'save') {
        const item = saveMessageExtra(ctx, chat, contact, message);
        ctx.toast('已存进小剧场');
        ctx.go('extra-detail', { contactId: chat.contactId, extraId: item.id });
      }
      if (value === 'all') ctx.go('app-extras', { contactId: chat.contactId });
    },
  });
}

function mindPanelHtml(ctx, chat, contact, message) {
  const inner = mindForMessage(chat, message);
  const subtext = String(message.subtext || '').trim();
  const name = contact?.name || 'TA';
  return `
    <div class="mp-mind">
      <div class="mp-mind-head">
        ${avatarHtml(contact?.name, contact?.avatar)}
        <div class="mp-mind-head-main">
          <div class="mp-mind-name">${esc(name)} · 这次回复背后</div>
          <div class="mp-mind-time">${esc(timeText(message.at || Date.now()))}</div>
        </div>
      </div>
      <div class="mp-mind-block">
        <div class="mp-mind-label">${icon('eye')}<span>心理活动</span></div>
        <div class="mp-mind-text${inner ? '' : ' is-empty'}">${esc(inner || '这一轮没有写心理活动；下一轮可以让 TA 把这次回消息时的反应写出来。')}</div>
      </div>
      ${subtext ? `
      <div class="mp-mind-block is-sub">
        <div class="mp-mind-label">${icon('eye-off')}<span>潜台词</span></div>
        <div class="mp-mind-text">${esc(subtext)}</div>
      </div>` : ''}
      <div class="mp-mind-actions">
        <button class="mp-mini-btn plain" data-act="mind-extra" data-chat="${esc(chat.id)}" data-msg="${esc(message.id)}" type="button">${icon('theater')}这条的小剧场</button>
        ${String(message.text || '').trim() ? `<button class="mp-mini-btn plain" data-act="mind-save-extra" data-chat="${esc(chat.id)}" data-msg="${esc(message.id)}" type="button">${icon('bookmark')}存成小剧场</button>` : ''}
      </div>
    </div>`;
}

function openMindSheet(ctx, chat, contact, message) {
  ctx.openSheet({
    kind: 'panel',
    title: '',
    doneLabel: '收起',
    render: () => mindPanelHtml(ctx, chat, contact, message),
  });
}

function theaterPanelHtml(ctx, chat) {
  const state = ctx.state;
  const currentId = chat?.contactId ? String(chat.contactId) : '';
  const current = contactById(state, currentId);
  const on = new Set(Array.isArray(state.extrasOn) ? state.extrasOn.map(String) : []);
  const kind = theaterKindById(theaterKindFor(state));
  const currentOn = current ? on.has(current.id) : false;

  const typeButtons = THEATER_KINDS.map(item => {
    const badge = item.gate ? '<span class="mp-extra-kind-badge">18+</span>' : '';
    return `
      <button class="mp-extra-kind mp-theater-type is-${item.id}${kind.id === item.id ? ' on' : ''}" data-act="theater-kind" data-kind="${item.id}" type="button">
        ${badge}<span class="mp-extra-kind-label">${esc(item.label)}</span>
      </button>`;
  }).join('');

  const currentRow = current
    ? `
      <button class="mp-theater-row is-current" data-act="theater-toggle" data-contact="${esc(current.id)}" type="button">
        ${chatAvatarHtml(current)}
        <div class="mp-theater-row-main">
          <div class="mp-theater-row-name">这轮带小剧场</div>
          <div class="mp-theater-row-sub">${currentOn ? `会带 ${esc(kind.label)} 小剧场` : '当前角色只聊天'}</div>
        </div>
        <span class="mp-switch${currentOn ? ' on' : ''}"></span>
      </button>`
    : '<div class="mp-empty">这个会话没有关联角色。</div>';

  return `
    <div class="mp-theater-panel">
      <div class="mp-theater-head">
        <div>
          <div class="mp-theater-title">小剧场</div>
          <div class="mp-theater-sub">只控制当前角色这一轮带不带；内容只进小剧场 App，不显示在聊天里。</div>
        </div>
      </div>

      <div class="mp-theater-section">
        <div class="mp-theater-section-head">
          <span>写哪种</span>
          <span>${esc(kind.sub)}</span>
        </div>
        <div class="mp-theater-types">${typeButtons}</div>
      </div>

      <div class="mp-theater-now">${currentRow}</div>

      <div class="mp-theater-foot">
        <button class="mp-theater-link" data-act="theater-app" data-chat="${chat?.id || ''}" type="button">${icon('theater')}打开小剧场 App</button>
      </div>
    </div>`;
}

function openTheaterSheet(ctx, chat) {
  ctx.openSheet({
    kind: 'panel',
    title: '',
    doneLabel: '完成',
    render: () => theaterPanelHtml(ctx, chat),
  });
}

function settingsBody(ctx, chatId) {
  const state = ctx.state;
  const chat = chatById(state, chatId);
  if (!chat) return `<div class="mp-page-body"><div class="mp-empty">这个会话已经不在了。</div></div>`;
  const contact = contactById(state, chat.contactId);
  const card = (state.characters || []).find(item => item.name === contact?.name);
  const count = chat.messages?.length || 0;
  const mode = contact?.kind === 'group' ? '群聊' : contact?.kind === 'char' ? '酒馆角色' : '单聊';
  const status = [mode, `${count} 条消息`, chat.pinned ? '置顶' : '', chat.muted ? '免打扰' : ''].filter(Boolean).join(' · ');
  const diaryStatuses = diaryDayStatuses(state, chat);
  const diaryWritten = diaryStatuses.filter(item => String(item.entry?.text || '').trim()).length;
  const diaryPending = diaryStatuses.filter(diaryNeedsWrite).length;
  const diarySub = diaryWritten
    ? `${diaryWritten} 天已写${diaryPending ? ` · ${diaryPending} 天待整理` : ''}`
    : '按天记录这个角色和你的聊天';
  const presets = apiPresetsOf(state);
  const ownPreset = presets.find(item => item.id === chat.llmPresetId) || null;
  const globalPreset = presets.find(item => item.id === state.settings.api?.activeChat) || presets[0] || null;
  const activePreset = ownPreset || globalPreset;
  const llmName = settingName(activePreset?.name, '酒馆 API');
  const llmSub = [activePreset?.model, activePreset?.url].filter(Boolean).join(' · ') || '借酒馆自己的模型';
  const memoryPresets = memoryPresetsOf(state);
  const ownMemory = memoryPresets.find(item => item.id === chat.memoryPresetId) || null;
  const globalMemory = memoryPresetFor(state, null);
  const activeMemory = ownMemory || globalMemory;
  const memoryName = memoryPresetTitle(activeMemory);
  const memorySub = memoryEffectiveSummary(state, chat.contactId, activeMemory);
  const replyPresets = replyPresetsOf(state);
  const ownReply = replyPresets.find(item => item.id === chat.replyPresetId) || null;
  const globalReply = replyPresetFor(state, null);
  const activeReply = ownReply || globalReply;
  const replyName = settingName(activeReply?.name, '自然发消息');
  const replyItems = normalizeReplyItems(activeReply?.items, activeReply?.context);
  const replyItemCount = replyItems.filter(item => item.kind === 'chat').length;
  const replyAppCount = replyItems.filter(item => item.kind === 'app').length;
  const injectedCount = replyItems.filter(item => item.kind === 'context' && item.enabled).length;
  const replySub = `${replyItemCount} 条聊天提示${replyAppCount ? ` · ${replyAppCount} 条其他软件` : ''} · ${injectedCount ? `注入 ${injectedCount} 段` : '不注入上下文'}`;
  const historyConfig = chatHistoryFor(chat);
  const tavern = effectiveTavernHistory(state, chat, memoryPresetFor(state, chat));
  const tavernFloorLabel = tavern.floors > 0 ? `${tavern.floors} 层原文` : '全部原文';
  const tavernValue = tavern.mode === 'summary'
    ? '全部总结'
    : tavern.mode === 'recent' ? (tavern.floors > 0 ? `最近 ${tavern.floors} 层原文` : '全部原文')
      : `总结优先 · ${tavern.floors > 0 ? `${tavern.floors} 层原文` : '全部原文'}`;
  const phoneFollowLimit = replyContextFor(state, chat).historyLimit;
  const phoneCount = historyConfig.phoneLimit > 0 ? historyConfig.phoneLimit : phoneFollowLimit;
  const phoneCountLabel = phoneCount > 0 ? `${phoneCount} 条` : '全部';
  const tavernSub = '只改这个角色 · 设置读取方式和层数';
  const tavernFloorSub = [
    '最近原文层数',
    tavern.mode === 'summary' ? '现在读全部总结，层数暂不生效' : `现在按 ${tavernFloorLabel} 读`,
    '填数字后会切到最近原文',
  ].join(' · ');
  const phoneNumberSub = [
    '最近几条 · 0 = 全部',
    `现在读 ${phoneCountLabel}`,
    '只改这个角色',
  ].join(' · ');

  return `
    <div class="mp-page-body">

      <div class="mp-chat-set-head">
        ${avatarHtml(contact?.name || '?', contact?.avatar)}
        <div class="mp-chat-set-main">
          <div class="mp-chat-set-name">${esc(contact?.name || '这个会话')}</div>
          <div class="mp-chat-set-sub">${esc(status)}</div>
        </div>
        ${chat.pinned ? `<span class="mp-pill">置顶</span>` : ''}
      </div>

      <div class="mp-group" style="margin-top:16px">
        <div class="mp-group-label">聊天</div>
        <div class="mp-group-box">
          ${chatSetRow(chat.id, { iconName: 'pin', title: '置顶聊天', sub: chat.pinned ? '已固定在会话列表最上面' : '让这个会话排在前面', act: 'ts-toggle-pin', toggle: chat.pinned })}
          ${chatSetRow(chat.id, { iconName: 'bell', title: '消息免打扰', sub: chat.muted ? '新消息不显示未读角标' : '这个会话的新消息照常计数', act: 'ts-toggle-mute', toggle: chat.muted })}
        </div>
      </div>

      ${isWorldChat(chat) ? `
      <div class="mp-group">
        <div class="mp-group-label">同层小手机</div>
        <div class="mp-group-box">
          ${chatSetRow(chat.id, {
            iconName: 'chat-world',
            title: '写回酒馆聊天记录',
            sub: chat.world.syncEnabled === false
              ? '只在手机里保留，不再往酒馆追加隐藏楼层'
              : '每轮结束写回绑定的那份酒馆聊天',
            act: 'ts-toggle-world-sync',
            toggle: chat.world.syncEnabled !== false,
          })}
        </div>
      </div>` : ''}

      <div class="mp-group">
        <div class="mp-group-label">日记</div>
        <div class="mp-group-box">
          ${chatSetRow(chat.id, { iconName: 'diary', title: 'TA 的日记', sub: diarySub, act: 'ts-diary' })}
        </div>
      </div>

      <div class="mp-group">
        <div class="mp-group-label">模型</div>
        <div class="mp-group-box">
          ${chatSetRow(chat.id, {
            iconName: 'spark', title: '这个聊天的 LLM',
            sub: llmSub, act: 'ts-llm', value: llmName,
          })}
        </div>
      </div>

      <div class="mp-group">
        <div class="mp-group-label">回复</div>
        <div class="mp-group-box">
          ${chatSetRow(chat.id, {
            iconName: 'reply', title: '回复预设',
            sub: `${replySub} · 行为标签、小剧场也在预设里开关`, act: 'ts-reply', value: replyName,
          })}
        </div>
      </div>

      <div class="mp-group">
        <div class="mp-group-label">上下文</div>
        <div class="mp-group-box">
          ${chatSetRow(chat.id, {
            iconName: 'clock', title: '历史酒馆消息',
            sub: `全部总结或最近几层原文 · ${tavernSub}`, act: 'ts-tavern-history', value: tavernValue,
          })}
          ${chatNumberRow(chat.id, {
            iconName: 'book', title: '酒馆原文层数',
            sub: tavernFloorSub, act: 'ts-tavern-floors',
            value: historyConfig.tavernFloors || (tavern.mode === 'summary' ? '' : tavern.floors),
            placeholder: tavern.mode === 'summary' ? '未使用' : String(tavern.floors),
          })}
          ${chatNumberRow(chat.id, {
            iconName: 'chat', title: '历史小手机消息',
            sub: phoneNumberSub, act: 'ts-phone-history',
            value: historyConfig.phoneLimit || (phoneFollowLimit > 0 ? phoneFollowLimit : ''),
            placeholder: phoneFollowLimit > 0 ? String(phoneFollowLimit) : '0 = 全部', min: 0, max: null,
          })}
          ${chatSetRow(chat.id, {
            iconName: 'book', title: '酒馆记忆方案',
            sub: memorySub, act: 'ts-memory', value: memoryName,
          })}
        </div>
      </div>

      <div class="mp-group">
        <div class="mp-group-label">这个角色</div>
        <div class="mp-group-box">
          ${card
            ? chatSetRow(chat.id, { iconName: 'contacts', title: '角色设定与世界书', sub: '角色卡正文只读；世界书开关会写回酒馆，影响所有会话', act: 'ts-open-character' })
            : chatSetRow(chat.id, { iconName: 'search', title: '去查角色', sub: '还没同步这张角色卡', act: 'ts-open-characters' })}
          ${chatSetRow(chat.id, { iconName: 'theater', title: '看 TA 的小剧场', sub: '这个角色存下来的片段', act: 'ts-extras' })}
        </div>
      </div>

      <div class="mp-group">
        <div class="mp-group-label">记录</div>
        <div class="mp-group-box">
          ${chatSetRow(chat.id, { iconName: 'download', title: '导出这段聊天', sub: '存成 json；换手机或导入别的会话时用', act: 'ts-export-chat' })}
          ${chatSetRow(chat.id, { iconName: 'upload', title: '导入聊天记录', sub: '合并到这段聊天，重复消息自动跳过；只带正文，excluded 之类标记不识别', act: 'ts-import-chat' })}
          ${chatSetRow(chat.id, { iconName: 'trash', title: '清空这个会话的消息', sub: '只删聊天记录，联系人和角色卡都还在', act: 'ts-clear', danger: true })}
          ${chatSetRow(chat.id, { iconName: 'trash', title: '删除这个会话', sub: '连同会话设置一起删掉', act: 'ts-delete', danger: true })}
        </div>
      </div>
    </div>`;
}


/* ------------------------------------------------------ 会话列表 */

function listBody(ctx, mode = 'meta') {
  const state = ctx.state;
  const worldMode = mode === 'world';
  const chats = chatsOf(state).filter(chat => {
    if (!chat.messages.length && !chat.unread && !isWorldChat(chat)) return false;
    return worldMode ? isWorldChat(chat) : !isWorldChat(chat);
  });

  const rows = chats.map(chat => {
    const contact = contactById(state, chat.contactId);
    if (!contact) return '';
    const message = lastMessage(chat);
    const preview = message
      ? `${message.from === 'me' ? '我：' : ''}${messagePreview(message)}`
      : (worldMode ? '这条聊天还空着，先开口吧。' : '还没有消息，说点什么吧。');
    const sub = worldMode
      ? `《${esc(chat.world.chatFile || '未命名聊天')}》 · ${esc(storyDateOf(chat))}`
      : esc(preview);
    return `
      <button class="mp-row${worldMode ? ' is-world' : ''}" data-act="open-thread" data-chat="${chat.id}" data-hold="chat-menu" type="button">
        ${avatarHtml(contact.name, contact.avatar)}
        <div class="mp-row-main">
          <div class="mp-row-name">
            ${esc(contact.name)}
            ${worldMode ? '<span class="mp-pill world">同层小手机</span>' : ''}
            ${chat.pinned ? `<span class="mp-pill plain">${icon('pin')}</span>` : ''}
            ${contact.kind === 'group' ? '<span class="mp-pill plain">群</span>' : ''}
          </div>
          <div class="mp-row-sub">${sub}</div>
        </div>
        <div class="mp-row-side">
          <span>${chat.updatedAt ? shortText(chat.updatedAt) : ''}</span>
          ${chat.unread && !chat.muted ? `<span class="mp-badge-count">${chat.unread > 99 ? '99+' : chat.unread}</span>` : ''}
        </div>
      </button>`;
  }).join('');

  if (worldMode) {
    return `
      <div class="mp-page-body">
        <div class="mp-world-app-head">
          <div>
            <div class="mp-world-app-title">同层小手机</div>
            <div class="mp-world-app-sub">只连着酒馆里那几段聊天</div>
          </div>
          <button class="mp-icon-btn" data-act="world-new" type="button" aria-label="从当前酒馆聊天新建">${icon('plus')}</button>
        </div>
        ${rows || '<div class="mp-empty">还没有对应的同层小手机。<br>在酒馆打开一段聊天后，点右上角 + 新建。</div>'}
      </div>`;
  }

  return `
    <div class="mp-page-body">
      <div style="display:flex;align-items:center;gap:8px;margin-top:2px">
        <span style="flex:1"></span>
        <button class="mp-icon-btn" data-act="chat-new" type="button" aria-label="新建会话">${icon('plus')}</button>
      </div>
      ${rows || '<div class="mp-empty">还没有会话。<br>先去「通讯录」把角色加进来。</div>'}
    </div>`;
}

/* --------------------------------------------------------- 会话页 */

function threadBody(ctx, chatId) {
  activeThreadId = chatId;
  const state = ctx.state;
  const chat = chatById(state, chatId);
  if (!chat) {
    activeThreadId = '';
    return `${nav(ctx)}<div class="mp-page-body"><div class="mp-empty">这个会话已经不在了。</div></div>`;
  }
  const contact = contactById(state, chat.contactId);
  if (isWorldChat(chat)) ctx.world?.flush?.(chat);
  const messages = chat.messages || [];
  const quote = ctx.shell.quote?.[chatId] || null;
  const pendingMessages = pendingUserMessages(chat);
  const waiting = pendingMessages.length;
  const busyTask = activeGenerations.get(chat.id);
  const busy = Boolean(busyTask && !busyTask.done);
  const hasDraft = Boolean(String(ctx.shell.live.inputValue || '').trim());
  const sendState = busy ? 'is-stop' : (hasDraft ? 'is-text' : (waiting ? 'is-request' : 'is-wake'));
  const sendAct = busy ? 'stop-generation' : 'send';
  const sendTitle = busy
    ? '停止这次生成'
    : (waiting ? `让 TA 回这 ${waiting} 条` : '发送');

  /* 显示窗口：只渲染最近一页，往上翻再加载更早的。
     注意这里只管屏幕上的 DOM 数量，发给模型的历史仍按上下文预算从完整 messages 里取。 */
  const PAGE = THREAD_PAGE;
  if (!ctx.shell.msgWindow) ctx.shell.msgWindow = {};
  const shown = Math.max(PAGE, Number(ctx.shell.msgWindow[chatId]) || PAGE);
  const { startIndex, visible } = threadWindow(messages, shown);

  const blocks = [];
  /* 多选态：整页共用一份，输入区要据此换成工具条 */
  const selecting = selectState(ctx, chat);
  if (startIndex > 0) {
    blocks.push(`<button class="mp-msg-more" data-act="load-older" data-chat="${chat.id}" type="button">加载更早的 ${startIndex} 条</button>`);
  }
  let lastAt = startIndex > 0 ? (messages[startIndex - 1]?.at || 0) : 0;
  const speakerName = (message) => {
    const speaker = message.speaker ? contactById(state, message.speaker) : null;
    return speaker?.name || contact?.name || 'TA';
  };
  for (const message of visible) {
    const startGroup = message.at - lastAt > 30 * 60 * 1000;
    if (message.kind === 'system' || message.from === 'system' || message.kind === 'recalled' || message.kind === 'poke' || isSystemBehavior(message)) {
      if (startGroup) {
        blocks.push(`<div class="mp-time">${timeText(message.at)}</div>`);
        lastAt = message.at;
      }
      if (message.kind === 'recalled') {
        blocks.push(`<div class="mp-sys is-recall">${message.from === 'me' ? '你撤回了一条消息' : `${esc(speakerName(message))}撤回了一条消息`}</div>`);
      } else if (message.kind === 'poke') {
        blocks.push(`<div class="mp-sys is-poke">${message.from === 'me' ? `你拍了拍「${esc(contact?.name || 'TA')}」` : `「${esc(contact?.name || 'TA')}」拍了拍你`}</div>`);
      } else if (isSystemBehavior(message)) {
        blocks.push(renderBehaviorBubble(message, { chatId: chat.id, contact }));
      } else {
        blocks.push(`<div class="mp-sys">${esc(message.text)}</div>`);
      }
      continue;
    }
    const me = message.from === 'me';
    if (startGroup) {
      /* 自己发的消息把时间放在气泡下面，不再单独插一条居中时间，避免同一个时间出现两次 */
      if (!me) blocks.push(`<div class="mp-time">${timeText(message.at)}</div>`);
      lastAt = message.at;
    }
    const speaker = message.speaker ? contactById(state, message.speaker) : null;
    const mind = me ? '' : mindForMessage(chat, message);
    const picked = selecting ? selecting.ids.includes(message.id) : false;
    const behaviorBubble = renderBehaviorBubble(message, { chatId: chat.id, contact });
    const bubble = behaviorBubble || (message.image
      ? `<button class="mp-bubble mp-bubble-photo" data-act="view-photo" data-chat="${chat.id}" data-msg="${message.id}" type="button"><img src="${esc(message.image)}" alt="照片"></button>`
      : message.emoji
        ? `<div class="mp-bubble mp-bubble-emoji">${esc(message.emoji)}</div>`
        : message.forward
          ? `<div class="mp-bubble mp-bubble-forward"><div class="mp-forward-head">${icon('forward')}<span>转发的消息</span></div><div class="mp-forward-text">${esc(message.forward.text || '')}</div>${message.forward.from ? `<div class="mp-forward-src">来自 ${esc(message.forward.from)}</div>` : ''}</div>`
          : `<div class="mp-bubble">${esc(message.text)}</div>`);
    /* 潜台词默认收着，点小眼睛才在气泡下面展开；开关只存在这次浏览里，不写存档。 */
    const subOpen = Boolean(ctx.shell.subOpen?.[`${chat.id}:${message.id}`]);
    const subHtml = message.subtext && subOpen
      ? `<div class="mp-subtext"><span class="mp-subtext-label">潜台词</span><span class="mp-subtext-text">${esc(message.subtext)}</span></div>`
      : '';
    const subToggle = message.subtext
      ? `<button class="mp-eye${subOpen ? ' on' : ''}" data-act="toggle-subtext" data-chat="${chat.id}" data-msg="${message.id}" type="button" aria-pressed="${subOpen ? 'true' : 'false'}" aria-label="${subOpen ? '收起潜台词' : '看这条的潜台词'}">${icon(subOpen ? 'eye-off' : 'eye')}<span>潜台词</span></button>`
      : '';
    /* 译文挂在气泡下面，和潜台词同一套排版；长按可以再翻一次 / 收起 */
    const translation = String(message.translation || '').trim()
      ? `<div class="mp-translation"><span class="mp-translation-label">译文</span><span class="mp-translation-text">${esc(message.translation)}</span></div>`
      : '';
    blocks.push(`
      <div class="mp-msg${me ? ' me' : ''}${picked ? ' is-selected' : ''}" ${selecting ? 'data-act="sel-row"' : 'data-hold="message-menu"'} data-chat="${chat.id}" data-msg="${message.id}">
        ${selecting ? `<span class="mp-sel-dot${picked ? ' is-on' : ''}" aria-hidden="true"></span>` : ''}
        ${me
          ? avatarHtml(state.settings.user.name, state.settings.user.avatar)
          : `<button class="mp-avatar-btn${mind ? ' has-mind' : ''}" data-act="avatar-mind" data-chat="${chat.id}" data-msg="${message.id}" type="button" aria-label="看 TA 的心理活动"><span class="mp-avatar-wrap">${avatarHtml(speaker?.name || contact?.name, speaker?.avatar || contact?.avatar)}${mind ? '<i class="mp-avatar-mind" aria-hidden="true"></i>' : ''}</span></button>`}
        <div class="mp-msg-body">
          ${message.quote ? `<div class="mp-quote-line">${icon('reply')}<span>${esc(message.quote.text)}</span></div>` : ''}
          ${bubble}
          ${translation}
          ${subHtml}
          <div class="mp-msg-meta">
            ${message.proactive ? '<span class="mp-tag-proactive">主动开口</span>' : ''}
            ${subToggle}
            ${speaker ? `<span>${esc(speaker.name)}</span>` : ''}
            <span>${startGroup && !me ? '' : timeText(message.at)}${message.edited ? ' · 已编辑' : ''}</span>
          </div>
        </div>
      </div>`);
  }

  if (chat.typing) {
    blocks.push(`<div class="mp-msg mp-msg-typing">${avatarHtml(contact?.name, contact?.avatar)}<div class="mp-msg-body"><div class="mp-typing"><i></i><i></i><i></i></div></div></div>`);
  }

  ensureDebugPreview(ctx, chat, contact);
  const debugBar = debugBarHtml(ctx, chat, contact);

  return `
    <div class="mp-thread">
      <div class="mp-thread-head">
        <button class="mp-back" data-act="back" type="button">${icon('back')}</button>
        ${avatarHtml(contact?.name, contact?.avatar)}
        <div style="flex:1;min-width:0">
          <div class="mp-thread-name">${esc(contact?.name || '')}</div>
          <div class="mp-thread-status">${isWorldChat(chat)
            ? `<button class="mp-thread-world" data-act="world-date" data-chat="${chat.id}" type="button" title="改剧情日期">${icon('book')}<span>同层小手机 · ${esc(storyDateOf(chat))}</span></button><span class="mp-thread-file">《${esc(chat.world.chatFile || '未命名聊天')}》</span>`
            : `<span class="mp-dot"></span>${esc(contact?.signature || '在线')}`}</div>
        </div>
        <button class="mp-icon-btn" data-act="thread-settings" data-chat="${chat.id}" type="button" aria-label="聊天设置">${icon('settings')}</button>
      </div>
      <div class="mp-messages" id="mpMessages">${blocks.join('')}</div>
      <div class="mp-composer">
        ${debugBar}
        ${behaviorFormHtml(ctx, chat)}
        ${quote ? `
        <div class="mp-quote-chip">
          <span style="color:var(--accent-deep)">${icon('reply')}</span>
          <span class="mp-quote-chip-text">${esc(quote.text)}</span>
          <button class="mp-sq-btn" data-act="clear-quote" data-chat="${chat.id}" type="button" style="width:26px;height:26px">${icon('close')}</button>
        </div>` : ''}
        ${chat.failedTurn ? `<div class="mp-composer-tip is-error">${esc(chat.failedTurn.reason || '这一轮没接通')} <button class="mp-mini-btn" data-act="retry-turn" data-chat="${chat.id}" type="button">重试</button> <button class="mp-mini-btn" data-act="write-turn" data-chat="${chat.id}" type="button">手动写一条</button></div>` : ''}
        ${selecting ? selectBarHtml(chat, selecting) : composerPlusHtml(ctx, chat)}
        ${selecting ? '' : `
        <div class="mp-composer-row">
          <button class="mp-plus-toggle${ctx.shell.plusOpen === chat.id ? ' is-open' : ''}" data-act="composer-plus" data-chat="${chat.id}" type="button" aria-label="更多功能" title="更多功能" aria-expanded="${ctx.shell.plusOpen === chat.id}" aria-controls="mpComposerPlus">
            ${icon('plus')}
          </button>
          <div class="mp-compose-box">
            <textarea class="mp-compose-input" rows="1" placeholder="发消息…" aria-label="输入消息"
              enterkeyhint="send" autocomplete="off" autocorrect="off" autocapitalize="sentences"
              spellcheck="false" maxlength="2000">${esc(ctx.shell.live.inputValue || '')}</textarea>
            <button class="mp-send ${sendState}" data-act="${sendAct}" data-chat="${chat.id}" data-busy="${busy ? '1' : '0'}" data-pending="${waiting}" type="button" aria-label="${esc(sendTitle)}" title="${esc(sendTitle)}">
              <span class="mp-send-wake">${icon('spark')}</span>
              <span class="mp-send-now">${icon('send')}</span>
              <span class="mp-send-stop">${icon('stop')}</span>
            </button>
          </div>
        </div>`}
        <input id="mpMsgPhoto" type="file" accept="image/*" data-chat="${chat.id}" style="position:absolute;left:-9999px;top:0;width:1px;height:1px;opacity:0">
      </div>
    </div>`;
}

/* 多选：只对当前会话生效，切换会话 / 返回时自动作废，不写进存档 */
function selectState(ctx, chat) {
  const select = ctx.shell.select;
  if (!select || select.chatId !== chat.id) return null;
  const live = new Set((chat.messages || []).map(item => item.id));
  select.ids = (select.ids || []).filter(id => live.has(id));
  return select;
}

function selectBarHtml(chat, selecting) {
  const count = selecting.ids.length;
  return `
    <div class="mp-select-bar">
      <span class="mp-select-count">已选 ${count} 条</span>
      <button class="mp-mini-btn plain" data-act="sel-cancel" data-chat="${esc(chat.id)}" type="button">退出</button>
      <button class="mp-mini-btn plain" data-act="sel-forward" data-chat="${esc(chat.id)}" type="button">${icon('forward')}转发</button>
      <button class="mp-mini-btn" data-act="sel-delete" data-chat="${esc(chat.id)}" type="button">${icon('trash')}删除</button>
    </div>`;
}

function composerPlusHtml(ctx, chat) {
  if (ctx.shell.plusOpen !== chat.id) return '';
  const items = COMPOSER_PLUS_ITEMS;
  return `
    <div class="mp-plus-panel" id="mpComposerPlus" role="group" aria-label="聊天工具">
      <div class="mp-plus-head">
        <span>加点什么</span>
        <button class="mp-plus-close" data-act="composer-plus-close" data-chat="${chat.id}" type="button" aria-label="收起工具">${icon('close')}</button>
      </div>
      <div class="mp-plus-grid">
        ${items.map(item => `
          <button class="mp-plus-item" data-act="composer-plus-pick" data-chat="${chat.id}" data-value="${item.value}" type="button">
            ${icon(item.icon)}<span>${item.label}</span>
          </button>`).join('')}
      </div>
    </div>`;
}

function behaviorFormHtml(ctx, chat) {
  const form = ctx.shell.behaviorForm;
  if (!form || form.chatId !== chat.id) return '';
  const kind = form.kind;
  if (kind === 'transfer' || kind === 'redpacket') {
    return `
      <div class="mp-behavior-form">
        <div class="mp-behavior-form-head"><span>${kind === 'redpacket' ? '红包' : '转账'} · 余额 ¥${walletBalance(ctx.state).toFixed(2)}</span><button class="mp-sq-btn" data-act="behavior-form-cancel" data-chat="${chat.id}" type="button" aria-label="收起">${icon('close')}</button></div>
        <input id="mpBehaviorAmount" class="mp-behavior-input" type="text" inputmode="decimal" placeholder="金额" aria-label="金额">
        <input id="mpBehaviorNote" class="mp-behavior-input" type="text" maxlength="80" placeholder="留言（可不写）" aria-label="留言">
        <div class="mp-behavior-actions">
          <button class="mp-mini-btn plain" data-act="behavior-form-cancel" data-chat="${chat.id}" type="button">取消</button>
          <button class="mp-mini-btn" data-act="behavior-form-send" data-chat="${chat.id}" data-kind="${kind}" type="button">发送</button>
        </div>
      </div>`;
  }
  if (kind === 'plan') {
    return `
      <div class="mp-behavior-form">
        <div class="mp-behavior-form-head"><span>约定计划</span><button class="mp-sq-btn" data-act="behavior-form-cancel" data-chat="${chat.id}" type="button" aria-label="收起">${icon('close')}</button></div>
        <input id="mpBehaviorTitle" class="mp-behavior-input" type="text" maxlength="80" placeholder="比如：周末一起去看海" aria-label="计划">
        <div class="mp-behavior-actions">
          <button class="mp-mini-btn plain" data-act="behavior-form-cancel" data-chat="${chat.id}" type="button">取消</button>
          <button class="mp-mini-btn" data-act="behavior-form-send" data-chat="${chat.id}" data-kind="plan" type="button">发起</button>
        </div>
      </div>`;
  }
  if (kind === 'membership') {
    return `
      <div class="mp-behavior-form">
        <div class="mp-behavior-form-head"><span>送会员</span><button class="mp-sq-btn" data-act="behavior-form-cancel" data-chat="${chat.id}" type="button" aria-label="收起">${icon('close')}</button></div>
        <div class="mp-behavior-form-row">
          <select id="mpBehaviorMemberType" class="mp-behavior-input">
            <option value="vip">VIP</option>
            <option value="svip">SVIP</option>
          </select>
          <select id="mpBehaviorMemberMonths" class="mp-behavior-input">
            <option value="1">1 个月</option>
            <option value="12">12 个月</option>
          </select>
        </div>
        <div class="mp-behavior-hint">会从钱包余额扣除，赠送记录会写进收支。</div>
        <div class="mp-behavior-actions">
          <button class="mp-mini-btn plain" data-act="behavior-form-cancel" data-chat="${chat.id}" type="button">取消</button>
          <button class="mp-mini-btn" data-act="behavior-form-send" data-chat="${chat.id}" data-kind="membership" type="button">赠送</button>
        </div>
      </div>`;
  }
  return '';
}

function nav(ctx, right = '') {
  return `<div class="mp-nav"><button class="mp-back" data-act="back" type="button">${icon('back')}</button><span style="flex:1"></span>${right}</div>`;
}/* --------------------------------------------------------- 发送逻辑 */

function scrollToBottom(ctx) {
  const box = ctx.shell.root.querySelector('.mp-messages');
  if (box) box.scrollTop = box.scrollHeight;
  ctx.shell.scroller = null;
}

function stopGeneration(ctx, chatId) {
  const chat = chatById(ctx.state, chatId);
  const task = activeGenerations.get(chatId);
  if (!task || task.done) { ctx.toast('这条会话现在没有在生成'); return; }
  cancelGeneration(chatId, 'user-stop');
  if (chat) setTyping(ctx, chat, false);
  ctx.rerender();
  ctx.toast('已停止，结果不会写回');
}

function doSend(ctx, chatId) {
  const input = ctx.shell.root.querySelector('.mp-compose-box textarea');
  const text = (input?.value || '').trim();
  const chat = chatById(ctx.state, chatId);
  if (!chat) return;
  const contact = contactById(ctx.state, chat.contactId);

  /* 生成中再点一次按钮就是停止；输入框里没发出去的字留在原处。 */
  const busy = activeGenerations.get(chatId);
  if (busy && !busy.done) { stopGeneration(ctx, chatId); return; }

  if (!text) {
    ctx.shell.plusOpen = '';
    const pending = pendingUserMessages(chat);
    ctx.rerender();
    /* 有待回消息：纸飞机统一请求一次；没有才走主动开口。 */
    if (pending.length) runGeneration(ctx, chat, contact, { kind: 'reply' });
    else runGeneration(ctx, chat, contact, { kind: 'proactive' });
    return;
  }

  /* 第一步只暂存，不请求模型；可以连续发多条，最后再点纸飞机。 */
  pushMessage(ctx.state, chatId, { from: 'me', text, quote: ctx.shell.quote?.[chatId] || null, pending: true });
  chat.draft = '';
  chat.unread = 0;
  if (ctx.shell.quote) delete ctx.shell.quote[chatId];
  ctx.shell.plusOpen = '';
  ctx.shell.live = { inputValue: '', focus: true };
  ctx.save();
  ctx.rerender();
  scrollToBottom(ctx);
  const waiting = pendingUserCount(chat);
  ctx.toast(waiting > 1 ? `已发出 ${waiting} 条` : '已发出');
}

function composerAction(ctx, chatId, value) {
  const chat = chatById(ctx.state, chatId);
  if (!chat) return;
  ctx.shell.plusOpen = '';

  if (value === 'manual') {
    openManualTurn(ctx, chat);
    ctx.rerender();
    return;
  }

  if (value === 'photo') {
    const picker = ctx.shell.root.querySelector('#mpMsgPhoto');
    if (picker) {
      try { picker.click(); } catch (error) { ctx.toast('相册打不开，换一张试试'); }
    } else {
      ctx.toast('相册没准备好，再点一次');
    }
    ctx.rerender();
    return;
  }

  if (value === 'emoji') {
    const list = Array.isArray(ctx.state.emoji) ? ctx.state.emoji : [];
    ctx.openSheet({
      title: '发哪个表情',
      items: list.slice(0, 12).map(item => ({ label: `${item.char} ${item.name || ''}`.trim(), value: item.char, note: '点上就发出去' })),
      onPick: (char) => {
        if (!char) return;
        pushMessage(ctx.state, chat.id, { from: 'me', kind: 'emoji', emoji: char, text: char, pending: true });
        chat.unread = 0;
        ctx.save();
        ctx.rerender();
        scrollToBottom(ctx);
        ctx.toast('表情已发出');
      },
    });
    return;
  }

  if (value === 'poke') {
    pushMessage(ctx.state, chat.id, { from: 'me', kind: 'poke', text: '' });
    ctx.save();
    ctx.rerender();
    scrollToBottom(ctx);
    return;
  }

  if (value === 'transfer' || value === 'redpacket') {
    ctx.shell.behaviorForm = { chatId, kind: value };
    ctx.rerender();
    return;
  }

  if (value === 'plan') {
    ctx.shell.behaviorForm = { chatId, kind: 'plan' };
    ctx.rerender();
    return;
  }

  if (value === 'membership') {
    ctx.shell.behaviorForm = { chatId, kind: 'membership' };
    ctx.rerender();
    return;
  }

  if (value === 'theater') {
    openTheaterSheet(ctx, chat);
    return;
  }

  if (value === 'quote') {
    const last = lastMessage(chat);
    if (!last) { ctx.toast('还没有可引用的消息'); ctx.rerender(); return; }
    ctx.shell.quote = ctx.shell.quote || {};
    ctx.shell.quote[chatId] = { text: messagePreview(last), from: last.from };
    ctx.rerender();
    return;
  }

  if (value === 'extra') {
    const last = lastMessage(chat);
    const contact = contactById(ctx.state, chat.contactId);
    if (!last || !contact) { ctx.toast('还没有内容'); ctx.rerender(); return; }
    saveMessageExtra(ctx, chat, contact, last);
    ctx.toast('已存进小剧场');
    ctx.rerender();
  }
}

function commitBehaviorMessage(ctx, chat, contact, draft) {
  const saved = pushMessage(ctx.state, chat.id, draft);
  if (!saved) return null;
  const applied = applyBehaviorMessage(ctx.state, saved, {
    chatId: chat.id,
    contactId: chat.contactId,
    contact,
  });
  if (!applied.ok) {
    chat.messages = chat.messages.filter(item => item.id !== saved.id);
    ctx.toast(applied.reason || '这一步没做成');
    ctx.rerender();
    return null;
  }
  return saved;
}

function rollbackBehavior(ctx, chat, message) {
  const behavior = message.behavior;
  if (!behavior) return { ok: true };
  if (message.kind === 'transfer' || message.kind === 'redpacket') {
    if (!behavior.txId) return { ok: true };
    const result = refundTransfer(ctx.state, behavior.txId);
    if (!result.ok && /余额不足/.test(result.reason || '')) return result;
    return { ok: true };
  }
  if (message.kind === 'gift-membership' || message.kind === 'buy-membership') {
    const target = behavior.target || (message.from === 'me' ? 'contact' : 'user');
    const membership = revokeMembership(ctx.state, { target, contactId: chat.contactId, messageId: message.id });
    return membership.ok ? membership : { ok: true };
  }
  if (message.kind === 'plan') {
    const plan = appointmentByMessage(ctx.state, chat.contactId, message.id)
      || (behavior.planId ? appointmentByMessage(ctx.state, chat.contactId, behavior.planId) : null);
    return plan ? cancelAppointment(ctx.state, { contactId: chat.contactId, planId: plan.id }) : { ok: true };
  }
  return { ok: true };
}

function bubbleEntry(bubble, turnId) {
  return {
    from: 'them',
    turnId,
    kind: bubble.kind || 'text',
    text: bubble.text || '',
    image: bubble.image || '',
    emoji: bubble.emoji || '',
    forward: bubble.forward || null,
    quote: bubble.quote || null,
    behavior: bubble.behavior || null,
    inner: bubble.inner || '',
    subtext: bubble.subtext || '',
  };
}

/**
 * 打字气泡的开关。
 * 正在看这条会话时只动那一颗气泡，不整页重绘——输入框、选区、滚动位置都不会被重建；
 * 不在这一页（比如切到别的会话后它才回话）才退回整页重绘，让列表的未读跟着更新。
 */
function setTyping(ctx, chat, on) {
  chat.typing = Boolean(on);
  const box = ctx.shell.root?.querySelector?.('.mp-messages');
  if (activeThreadId !== chat.id || !box) { ctx.rerender(); return; }
  try {
    const existing = box.querySelector('.mp-msg-typing');
    if (on && !existing) {
      const contact = ctx.state.contacts?.[chat.contactId] || null;
      const last = box.querySelector('.mp-msg:last-child');
      const markup = `<div class="mp-msg mp-msg-typing">${avatarHtml(contact?.name, contact?.avatar)}<div class="mp-msg-body"><div class="mp-typing"><i></i><i></i><i></i></div></div></div>`;
      if (last) last.insertAdjacentHTML('afterend', markup);
      else box.insertAdjacentHTML('beforeend', markup);
      scrollToBottom(ctx);
    } else if (!on && existing) {
      existing.remove();
    }
  } catch {
    ctx.rerender();
  }
}

/** 统一生成任务：发送 / 主动开口 / 重生成都走这里。 */
async function runGeneration(ctx, chat, contact, options = {}) {
  const { kind = 'reply', replaceIds = [] } = options;
  const task = startGeneration(ctx, chat.id, kind);
  if (!task) { ctx.toast('正在回复这条会话，稍等一下'); return; }

  /* 生成期间别让手机锁屏：这一轮可能等十几秒，熄屏会把回来时的界面打回原点。
     额度按任务记，finishGeneration / cancelGeneration / destroy 都会释放。 */
  task.releaseWake = typeof ctx.shell?.keepAwake === 'function' ? ctx.shell.keepAwake() : null;

  setTyping(ctx, chat, true);
  ctx.rerender();
  scrollToBottom(ctx);

  const delay = kind === 'proactive' ? 1500 : 900 + Math.random() * 700;
  await sleep(delay);
  if (!generationValid(ctx, task, chat.id)) {
    finishGeneration(chat.id);
    setTyping(ctx, chat, false);
    return;
  }

  const pendingIds = kind === 'reply'
    ? pendingUserMessages(chat).map(message => message.id)
    : [];
  let bubbles = [];
  let sections = [];
  let kindOut = '';
  let error = '';
  let cancelled = false;
  try {
    if (kind === 'proactive') {
      const text = await ctx.ai.proactive(ctx, chat, contact, pick(poolFor(contact)), { signal: task.abort?.signal });
      bubbles = parseBehaviorReply(text, {
        from: 'them', allowed: behaviorAllowed(ctx.state, chat),
      }).map(bubble => ({ ...bubble, kind: bubble.kind === 'text' ? 'proactive' : bubble.kind }));
    } else {
      const result = await ctx.ai.reply(ctx, chat, contact, pick(poolFor(contact)), {
        omitIds: replaceIds,
        signal: task.abort?.signal,
      });
      bubbles = Array.isArray(result?.bubbles) && result.bubbles.length
        ? result.bubbles
        : (result?.text ? [{ kind: 'text', text: result.text, behavior: null }] : []);
      sections = Array.isArray(result?.sections) ? result.sections : [];
      kindOut = String(result?.kind || '');
    }
  } catch (err) {
    if (err?.cancelled) cancelled = true;
    else error = err?.message || '模型没接通，先在设置里选一个 API';
  }

  if (!generationValid(ctx, task, chat.id)) {
    finishGeneration(chat.id);
    setTyping(ctx, chat, false);
    return;
  }
  setTyping(ctx, chat, false);
  finishGeneration(chat.id);

  if (cancelled) {
    /* 用户自己点了取消：不算失败，不写失败轮，待回消息留着下次再发。 */
    ctx.toast('已取消这次发送');
    ctx.rerender();
    scrollToBottom(ctx);
    return;
  }

  if (error) {
    /* 保留用户消息与草稿；失败轮记录下来，可原地重试，不重复追加用户原话。 */
    chat.failedTurn = { kind, replaceIds, reason: error, at: Date.now() };
    ctx.toast(error);
    ctx.save();
    ctx.rerender();
    scrollToBottom(ctx);
    return;
  }
  chat.failedTurn = null;

  if (!bubbles.length) {
    if (!replaceIds.length) ctx.toast('这次没生成出来，原来那条留着了');
    ctx.save();
    ctx.rerender();
    scrollToBottom(ctx);
    return;
  }

  /* 只有这一轮真的写出了回复，才把送出去的待回标记摘掉；停止或失败继续留着。 */
  clearPendingMessages(chat, pendingIds);
  const turnId = `t${Date.now().toString(36)}${generationSeq}`;
  let firstSaved = null;

  if (replaceIds.length) {
    /* 整轮替换：先回滚旧气泡的行为副作用，全部退不回就不改。 */
    const oldTurn = chat.messages.filter(item => replaceIds.includes(item.id));
    for (const old of oldTurn) {
      const rolled = rollbackBehavior(ctx, chat, old);
      if (!rolled.ok) {
        ctx.toast(rolled.reason || '原来这条关联的状态退不回去，先不重写');
        ctx.save();
        ctx.rerender();
        return;
      }
    }
    const firstIdx = chat.messages.findIndex(item => item.id === replaceIds[0]);
    /* 只保留旧首条用于原位替换，其余旧气泡先移除。 */
    chat.messages = chat.messages.filter(item => !replaceIds.includes(item.id) || item.id === replaceIds[0]);
    const idx = chat.messages.findIndex(item => item.id === replaceIds[0]);
    if (idx < 0) { ctx.save(); ctx.rerender(); return; }
    const first = bubbles[0];
    const old = chat.messages[idx];
    chat.messages[idx] = { ...old, ...bubbleEntry(first, turnId), at: Date.now() };
    firstSaved = chat.messages[idx];
    applyBehaviorMessage(ctx.state, firstSaved, { chatId: chat.id, contactId: chat.contactId, contact });

    let insertAt = idx + 1;
    for (const bubble of bubbles.slice(1)) {
      const extra = pushMessage(ctx.state, chat.id, bubbleEntry(bubble, turnId));
      if (!extra) continue;
      chat.messages.pop();
      chat.messages.splice(insertAt, 0, extra);
      insertAt += 1;
      applyBehaviorMessage(ctx.state, extra, { chatId: chat.id, contactId: chat.contactId, contact });
    }
    chat.updatedAt = firstSaved.at;
  } else {
    const first = bubbles[0];
    firstSaved = pushMessage(ctx.state, chat.id, bubbleEntry(first, turnId));
    if (firstSaved) applyBehaviorMessage(ctx.state, firstSaved, { chatId: chat.id, contactId: chat.contactId, contact });
    for (const bubble of bubbles.slice(1)) {
      const extra = pushMessage(ctx.state, chat.id, bubbleEntry(bubble, turnId));
      if (extra) applyBehaviorMessage(ctx.state, extra, { chatId: chat.id, contactId: chat.contactId, contact });
    }
  }

  if (firstSaved && sections.length) {
    addExtrasEntry(ctx.state, contact?.id || chat.contactId, sections, {
      chatId: chat.id,
      messageId: firstSaved.id,
      kind: kindOut || theaterKindFor(ctx.state),
    });
    ctx.toast('这轮的小剧场收进 App 了');
  }
  /* 同层小手机：把这一轮（我发的 + TA 回的）写回它绑定的那份聊天文件。
     写不进就留在 chat.world.queue 里，下次打开这条聊天再试。 */
  if (firstSaved && kind === 'reply' && !replaceIds.length && ctx.world?.syncTurn) {
    const turnMessages = chat.messages.filter(item => item.turnId === turnId || pendingIds.includes(item.id));
    ctx.world.syncTurn(chat, turnId, turnMessages).catch(error => {
      ctx.toast(error?.message || '这轮没写回聊天文件');
    });
  }
  ctx.save();
  ctx.rerender();
  scrollToBottom(ctx);
}

/** 失败后原地重试同一轮：不再追加用户原话。 */
function retryFailedTurn(ctx, chat, contact) {
  const failed = chat.failedTurn;
  if (!failed) return;
  if (failed.kind === 'proactive') {
    runGeneration(ctx, chat, contact, { kind: 'proactive' });
  } else {
    runGeneration(ctx, chat, contact, { kind: 'reply', replaceIds: failed.replaceIds || [] });
  }
}

/**
 * AI 没接通时手动补这一轮：按回复预设的标签解析成气泡，
 * 顺带清掉待回标记；如果是重写失败，先移除原本要替换的旧气泡。
 */
export function applyManualTurn(state, chat, text, allowed) {
  if (!chat) return [];
  const content = String(text || '').trim();
  if (!content) return [];
  /* 一行一个气泡：行首行为标签交给解析器，其余按纯文本；[消息] 只当分隔符丢掉。 */
  const tagLine = /^\[(表情|转账|红包|送会员|约定计划|好友申请|改个签|戳一戳|引用)\]/;
  const bubbles = [];
  content.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .map(line => line.replace(/^\[消息\]/, '').replace(/\[\/消息\]$/, '').trim())
    .filter(Boolean)
    .forEach(line => {
      if (!tagLine.test(line)) {
        bubbles.push({ from: 'them', kind: 'text', text: line, behavior: null });
        return;
      }
      const parsed = parseBehaviorReply(line, { from: 'them', allowed: allowed || {} });
      if (parsed.length) bubbles.push(...parsed);
      else bubbles.push({ from: 'them', kind: 'text', text: line, behavior: null });
    });
  if (!bubbles.length) return [];

  const failed = chat.failedTurn;
  if (failed && Array.isArray(failed.replaceIds) && failed.replaceIds.length) {
    const drop = new Set(failed.replaceIds.map(String));
    chat.messages = (chat.messages || []).filter(message => !drop.has(String(message.id)));
  }
  const pending = pendingUserMessages(chat);
  clearPendingMessages(chat, pending.map(message => message.id));

  const turnId = `tm${Date.now().toString(36)}`;
  bubbles.forEach(bubble => pushMessage(state, chat.id, bubbleEntry(bubble, turnId)));
  chat.failedTurn = null;
  chat.unread = 0;
  return bubbles;
}

function openManualTurn(ctx, chat) {
  ctx.openSheet({
    kind: 'form',
    title: '手动写这一轮',
    confirm: '写入',
    fields: [{
      name: 'text', type: 'textarea', label: 'TA 这条说了什么',
      value: '',
      placeholder: '一行一个气泡；也能直接用 [消息]、[表情] 之类的标签',
      maxLength: 4000,
      hint: '按回复预设的标签解析成气泡，写完就当作 TA 这一轮的回复；不再等模型。',
    }],
    onForm: values => {
      const bubbles = applyManualTurn(ctx.state, chat, values.text, behaviorAllowed(ctx.state, chat));
      if (!bubbles.length) {
        ctx.toast('这条还是空的，先写点字');
        openManualTurn(ctx, chat);
        return;
      }
      ctx.save();
      ctx.rerender();
      scrollToBottom(ctx);
      ctx.toast(`写入了 ${bubbles.length} 条`);
    },
  });
}

/* ------------------------------------------------------------ 导出 */

export const chatApp = {
  id: 'chat', name: '聊天', icon: 'chat',

  render(ctx) {
    activeThreadId = '';
    return listBody(ctx, 'meta');
  },

  handle(ctx, act, data) {
    if (act === 'open-thread') {
      const chat = chatById(ctx.state, data.chat);
      if (chat) chat.unread = 0;
      ctx.save();
      if (chat && isWorldChat(chat)) ctx.world?.flush?.(chat);
      ctx.shell.live = { inputValue: chat?.draft || '', focus: false };
      ctx.go('thread', { chatId: data.chat });
      setTimeout(() => scrollToBottom(ctx), 30);
      return true;
    }

    if (act === 'world-new') {
      if (typeof ctx.world?.createFromCurrent !== 'function') { ctx.toast('这个环境还没有同层小手机'); return true; }
      ctx.world.createFromCurrent();
      return true;
    }

    if (act === 'world-open') {
      const contact = contactById(ctx.state, data.contact);
      if (!contact) return true;
      if (typeof ctx.world?.openForContact !== 'function') { ctx.toast('这个环境还没有同层小手机'); return true; }
      ctx.world.openForContact(contact, { source: 'meta' });
      return true;
    }

    if (act === 'chat-new') {
      const contacts = contactsOf(ctx.state);
      ctx.openSheet({
        title: '和谁聊天',
        items: contacts.slice(0, 8).map(contact => ({ label: contact.name, value: contact.id, icon: 'contacts' })),
        onPick: (contactId) => {
          const contact = contactById(ctx.state, contactId);
          if (!contact) return;
          chatFor(ctx.state, contactId);
          ctx.save();
          ctx.go('thread', { chatId: chatFor(ctx.state, contactId).id });
        },
      });
      return true;
    }

    if (act === 'chat-menu') {
      const chat = chatById(ctx.state, data.chat);
      const contact = chat && contactById(ctx.state, chat.contactId);
      if (!chat) return true;
      ctx.openSheet({
        title: contact?.name || '',
        items: [
          { label: chat.pinned ? '取消置顶' : '置顶这个会话', value: 'pin', icon: 'pin' },
          { label: chat.muted ? '打开消息提醒' : '消息免打扰', value: 'mute', icon: 'bell' },
          { label: '删除这个会话', value: 'delete', icon: 'trash', danger: true },
        ],
        onPick: (value) => {
          if (value === 'pin') chat.pinned = !chat.pinned;
          if (value === 'mute') chat.muted = !chat.muted;
          if (value === 'delete') {
            ctx.openSheet({
              title: `删除和「${contact?.name || 'TA'}」的会话？`,
              items: [{ label: '确认删除会话', value: 'delete', icon: 'trash', danger: true, note: '会删掉这段聊天记录和会话设置；联系人、角色卡和酒馆数据都不动。' }],
              onPick: (pick) => {
                if (pick !== 'delete') return;
                delete ctx.state.chats[chat.id];
                ctx.save();
                ctx.rerender();
                ctx.toast('会话已删除');
              },
            });
            return;
          }
          ctx.save();
          ctx.rerender();
        },
      });
      return true;
    }

    return false;
  },
};

/* 第二个聊天 App：只装同层小手机会话，和 Meta 聊天彻底分开。 */
export const worldChatApp = {
  id: 'worldchat', name: '同层小手机', icon: 'chat-world',

  render(ctx) {
    activeThreadId = '';
    return listBody(ctx, 'world');
  },

  handle: chatApp.handle,
};

/* ------------------------------------------------- 单角色聊天导出 / 导入 */

function chatTransferFileName(contact) {
  const date = new Date().toISOString().slice(0, 10);
  const name = String(contact?.name || '角色')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 36) || '角色';
  return `meme-chat-${name}-${date}.json`;
}

function exportThreadChat(ctx, chat, contact) {
  if (!chat.messages?.length) {
    ctx.toast('这段聊天还没有消息');
    return;
  }
  try {
    const diaryEntries = diaryRoleEntries(ctx.state, chat.contactId);
    const payload = createChatExport({ chat, contact, diaryEntries });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = chatTransferFileName(contact);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    ctx.toast(`已导出 ${payload.messageCount} 条消息${payload.diaryCount ? `、${payload.diaryCount} 篇日记` : ''}`);
  } catch (error) {
    ctx.toast(`导出失败：${error?.message || '聊天记录读不出来'}`);
  }
}

function applyThreadChatImport(ctx, chat, transfer) {
  const chatNow = chatById(ctx.state, chat.id);
  if (!chatNow) {
    ctx.toast('这个会话已经不在了');
    return;
  }
  if (!Array.isArray(chatNow.messages)) chatNow.messages = [];
  const merged = mergeChatHistory(chatNow.messages, transfer.messages);

  const diaryEntries = diaryRoleEntries(ctx.state, chatNow.contactId, true);
  const mergedDiary = mergeDiaryEntries(diaryEntries, transfer.diary || [], chatNow.contactId);

  if (!merged.addedCount && !mergedDiary.addedCount) {
    ctx.toast(`没有新增内容（${merged.skippedCount} 条消息、${mergedDiary.skippedCount} 篇日记重复）`);
    return;
  }

  chatNow.messages = merged.messages;
  const newestAt = merged.messages.reduce((latest, message) => (
    Number.isFinite(message?.at) ? Math.max(latest, message.at) : latest
  ), Number(chatNow.updatedAt) || 0);
  chatNow.updatedAt = Math.max(Number(chatNow.updatedAt) || 0, newestAt);

  const bits = [];
  if (merged.addedCount) bits.push(`${merged.addedCount} 条消息`);
  if (mergedDiary.addedCount) bits.push(`${mergedDiary.addedCount} 篇日记`);

  ctx.save().then(saved => {
    if (!saved) return;
    ctx.rerender();
    ctx.toast(`已导入 ${bits.join('、')}${merged.skippedCount ? `，跳过 ${merged.skippedCount} 条重复消息` : ''}${mergedDiary.skippedCount ? `，跳过 ${mergedDiary.skippedCount} 篇重复日记` : ''}`);
  });
}

function reviewThreadChatImport(ctx, chat, contact, transfer) {
  const currentMessages = Array.isArray(chat.messages) ? chat.messages : [];
  const merged = mergeChatHistory(currentMessages, transfer.messages);
  const currentDiary = diaryRoleEntries(ctx.state, chat.contactId);
  const mergedDiary = mergeDiaryEntries({ ...currentDiary }, transfer.diary || [], chat.contactId);
  if (!merged.addedCount && !mergedDiary.addedCount) {
    ctx.toast('没有新增内容（消息和日记都已存在）');
    return;
  }

  const sourceName = transfer.character?.name || contact?.name || 'TA';
  const currentName = contact?.name || '当前角色';
  const differentCharacter = transfer.character?.id && transfer.character.id !== chat.contactId;
  const parts = [];
  if (merged.addedCount) parts.push(`${merged.addedCount} 条消息`);
  if (mergedDiary.addedCount) parts.push(`${mergedDiary.addedCount} 篇日记`);
  const title = differentCharacter
    ? `导入「${sourceName}」的 ${parts.join('、')}？`
    : `导入 ${parts.join('、')}？`;

  ctx.openSheet({
    title,
    items: [{
      label: `合并到「${currentName}」${merged.skippedCount || mergedDiary.skippedCount ? `，跳过重复` : ''}`,
      value: 'import',
      icon: 'upload',
    }],
    onPick: (value) => {
      if (value !== 'import') return;
      applyThreadChatImport(ctx, chat, transfer);
    },
  });
}

function pickThreadChatImport(ctx, chat, contact) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.style.display = 'none';
  document.body.append(input);
  input.addEventListener('cancel', () => input.remove());
  input.onchange = async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    if (file.size > MAX_CHAT_TRANSFER_BYTES) {
      ctx.toast('导入失败：文件超过 32 MiB');
      return;
    }
    try {
      const transfer = parseChatTransferText(await file.text());
      if (!transfer.messages.length && !(transfer.diary || []).length) {
        ctx.toast('文件里没有聊天消息或日记');
        return;
      }
      reviewThreadChatImport(ctx, chat, contact, transfer);
    } catch (error) {
      ctx.toast(`导入失败：${error?.message || '文件格式不对'}`);
    }
  };
  input.click();
}

export const threadSettingsApp = {
  id: 'thread-settings', name: '聊天设置', icon: 'settings',

  render(ctx, params) {
    activeThreadId = '';
    return settingsBody(ctx, params.chatId);
  },

  handle(ctx, act, data) {
    const chatId = String(data?.chat || '');
    const chat = chatById(ctx.state, chatId);
    if (!chat) {
      if (act.startsWith('ts-')) { ctx.toast('这个会话已经不在了'); return true; }
      return false;
    }
    const contact = contactById(ctx.state, chat.contactId);

    if (act === 'ts-toggle-pin') {
      chat.pinned = !chat.pinned;
      ctx.save();
      ctx.rerender();
      ctx.toast(chat.pinned ? '已置顶这个会话' : '已取消置顶');
      return true;
    }

    if (act === 'ts-toggle-mute') {
      chat.muted = !chat.muted;
      ctx.save();
      ctx.rerender();
      ctx.toast(chat.muted ? '这个会话不再显示未读角标' : '恢复未读角标');
      return true;
    }

    if (act === 'ts-toggle-world-sync') {
      if (!isWorldChat(chat)) return true;
      chat.world.syncEnabled = chat.world.syncEnabled === false;
      ctx.save();
      ctx.rerender();
      ctx.toast(chat.world.syncEnabled
        ? '以后每轮会写回酒馆聊天记录'
        : '以后不再写回酒馆，这条只留在手机里');
      return true;
    }

    if (act === 'ts-llm') {
      const presets = apiPresetsOf(ctx.state);
      const globalPreset = presets.find(item => item.id === ctx.state.settings.api?.activeChat) || presets[0] || null;
      const activePreset = presets.find(item => item.id === chat.llmPresetId) || globalPreset;
      ctx.openSheet({
        title: '这个聊天的 LLM',
        note: `现在用「${settingName(activePreset?.name, '酒馆 API')}」`,
        items: presets.map(item => ({
          label: settingName(item.name, '酒馆 API'),
          value: item.id,
          note: [item.model, item.url].filter(Boolean).join(' · ') || '借酒馆自己的模型',
        })),
        onPick: (value) => {
          const preset = presets.find(item => item.id === value);
          if (!preset) return;
          chat.llmPresetId = preset.id === globalPreset?.id ? '' : preset.id;
          ctx.save();
          ctx.rerender();
          ctx.toast(`这个会话现在用「${settingName(preset.name, '酒馆 API')}」`);
        },
      });
      return true;
    }

    if (act === 'ts-reply') {
      const presets = replyPresetsOf(ctx.state);
      const globalPreset = replyPresetFor(ctx.state, null);
      const activePreset = presets.find(item => item.id === chat.replyPresetId) || globalPreset;
      ctx.openSheet({
        title: '这个会话怎么回消息',
        note: `现在用「${settingName(activePreset?.name, '自然发消息')}」`,
        items: [
          ...presets.map(item => ({
            label: settingName(item.name, '自然发消息'),
            value: item.id,
            note: String(item.text || '').slice(0, 38) || '空指令',
          })),
          { label: '管理回复预设', value: 'manage', note: '新建、改指令、设为手机当前方案' },
        ],
        onPick: (value) => {
          if (value === 'manage') {
            ctx.go('app-presets');
            return;
          }
          const preset = presets.find(item => item.id === value);
          if (!preset) return;
          chat.replyPresetId = preset.id === globalPreset?.id ? '' : preset.id;
          ctx.save();
          ctx.rerender();
          ctx.toast(`这个会话现在用「${settingName(preset.name, '自然发消息')}」`);
        },
      });
      return true;
    }

    if (act === 'ts-tavern-history') {
      const preset = memoryPresetFor(ctx.state, chat);
      const current = effectiveTavernHistory(ctx.state, chat, preset);
      const schemeValue = current.mode === 'summary' ? '全部总结'
        : current.mode === 'recent' ? `最近 ${current.floors} 层原文` : '总结优先';
      const applyHistory = (patch, message) => {
        chat.history = { ...chatHistoryFor(chat), ...patch };
        ctx.ai?.clearPreview?.(chat.id);
        ctx.shell.debugPreview = null;
        ctx.save();
        ctx.rerender();
        ctx.toast(message);
      };
      ctx.openSheet({
        kind: 'pick',
        title: '历史酒馆消息',
        note: `现在用「${schemeValue}」；层数回设置页直接填。`,
        items: [
          { label: `记忆方案 · ${schemeValue}`, value: 'follow', icon: 'book', note: '现在生效，按记忆方案读取' },
          { label: '全部总结', value: 'summary', icon: 'book', note: current.mode === 'summary' ? '现在用' : '没有总结时不会补原文' },
          { label: '最近原文', value: 'recent', icon: 'clock', note: current.mode === 'recent' ? `现在最近 ${current.floors} 层` : '层数回设置页填数字' },
          { label: '管理记忆方案', value: 'manage', icon: 'settings', note: '新建方案、改全局层数' },
        ],
        onPick: value => {
          if (value === 'follow') {
            applyHistory({ tavernMode: '', tavernFloors: 0 }, `历史酒馆消息按记忆方案用「${schemeValue}」`);
            return;
          }
          if (value === 'summary') {
            applyHistory({ tavernMode: 'summary' }, '历史酒馆消息改成全部总结');
            return;
          }
          if (value === 'manage') {
            ctx.go('memory-presets', { contactId: chat.contactId });
            return;
          }
          if (value === 'recent') {
            applyHistory({ tavernMode: 'recent', tavernFloors: current.floors }, `历史酒馆消息改成最近 ${current.floors} 层原文`);
          }
        },
      });
      return true;
    }

    if (act === 'ts-tavern-floors') {
      const raw = String(data.value || '').trim();
      if (!raw) {
        chat.history = { ...chatHistoryFor(chat), tavernFloors: 0 };
        ctx.ai?.clearPreview?.(chat.id);
        ctx.shell.debugPreview = null;
        ctx.save();
        ctx.rerender();
        const effective = effectiveTavernHistory(ctx.state, chat, memoryPresetFor(ctx.state, chat));
        ctx.toast(`酒馆原文层数按记忆方案读 ${effective.floors} 层`);
        return true;
      }
      const floors = Number(raw);
      if (!Number.isInteger(floors) || floors < 1 || floors > 50) {
        ctx.toast('层数填 1–50 的整数');
        ctx.rerender();
        return true;
      }
      chat.history = { ...chatHistoryFor(chat), tavernMode: 'recent', tavernFloors: floors };
      ctx.ai?.clearPreview?.(chat.id);
      ctx.shell.debugPreview = null;
      ctx.save();
      ctx.rerender();
      ctx.toast(`酒馆原文改成最近 ${floors} 层`);
      return true;
    }

    if (act === 'ts-phone-history') {
      const raw = String(data.value || '').trim();
      if (!raw) {
        chat.history = { ...chatHistoryFor(chat), phoneLimit: 0 };
        ctx.ai?.clearPreview?.(chat.id);
        ctx.shell.debugPreview = null;
        ctx.save();
        ctx.rerender();
        ctx.toast(`历史小手机消息按回复预设读 ${phoneCountLabelFor(replyContextFor(ctx.state, chat).historyLimit)}`);
        return true;
      }
      const count = Number(raw);
      if (!Number.isInteger(count) || count < 0) {
        ctx.toast('条数填 0 或正整数');
        ctx.rerender();
        return true;
      }
      chat.history = { ...chatHistoryFor(chat), phoneLimit: count };
      ctx.ai?.clearPreview?.(chat.id);
      ctx.shell.debugPreview = null;
      ctx.save();
      ctx.rerender();
      ctx.toast(count === 0 ? '历史小手机消息改成全部带上' : `历史小手机消息改成最近 ${count} 条`);
      return true;
    }

    if (act === 'ts-memory') {
      const presets = memoryPresetsOf(ctx.state);
      const globalPreset = memoryPresetFor(ctx.state, null);
      const activePreset = presets.find(item => item.id === chat.memoryPresetId) || globalPreset;
      ctx.openSheet({
        title: '酒馆记忆',
        note: `现在用「${memoryPresetTitle(activePreset)}」`,
        items: [
          ...presets.map(item => {
            const current = item.id === (activePreset?.id || '');
            return {
              label: `${memoryPresetTitle(item)}${current ? '（当前）' : ''}`,
              value: item.id,
              note: `${current ? '现在实际' : '切过去后'}：${memoryEffectiveSummary(ctx.state, chat.contactId, item)}`,
            };
          }),
          { label: '管理记忆方案', value: 'manage', note: '新建、改名、改层数' },
        ],
        onPick: (value) => {
          if (value === 'manage') {
            ctx.go('memory-presets');
            return;
          }
          const preset = presets.find(item => item.id === value);
          if (!preset) return;
          chat.memoryPresetId = preset.id === globalPreset?.id ? '' : preset.id;
          ctx.save();
          ctx.rerender();
          ctx.toast(`这个会话现在用「${memoryPresetTitle(preset)}」`);
        },
      });
      return true;
    }

    if (act === 'ts-open-character') {
      const card = (ctx.state.characters || []).find(item => item.name === contact?.name);
      if (card) ctx.go('character-card', { name: card.name });
      else ctx.go('app-contacts', { tab: 'cards' });
      return true;
    }

    if (act === 'ts-open-characters') { ctx.go('app-contacts', { tab: 'cards' }); return true; }

    if (act === 'ts-diary') { ctx.go('thread-diary', { chatId: chat.id }); return true; }

    if (act === 'ts-extras') { ctx.go('app-extras', { contactId: chat.contactId }); return true; }

    if (act === 'ts-export-chat') {
      exportThreadChat(ctx, chat, contact);
      return true;
    }

    if (act === 'ts-import-chat') {
      pickThreadChatImport(ctx, chat, contact);
      return true;
    }

    if (act === 'ts-clear') {
      ctx.openSheet({
        title: '清空这个会话的消息？',
        items: [{ label: '清空聊天记录', value: 'clear', icon: 'trash', danger: true }],
        onPick: (value) => {
          if (value !== 'clear') return;
          cancelGeneration(chat.id, 'chat-cleared');
          chat.messages = [];
          chat.unread = 0;
          chat.typing = false;
          chat.failedTurn = null;
          ctx.save();
          ctx.toast('聊天记录已清空');
          ctx.rerender();
        },
      });
      return true;
    }

    if (act === 'ts-delete') {
      ctx.openSheet({
        title: '删除这个会话？',
        items: [{ label: '连同会话设置一起删除', value: 'delete', icon: 'trash', danger: true }],
        onPick: (value) => {
          if (value !== 'delete') return;
          cancelGeneration(chat.id, 'chat-deleted');
          delete ctx.state.chats[chat.id];
          ctx.save();
          ctx.home();
          ctx.go('app-chat');
          ctx.toast('会话已删除');
        },
      });
      return true;
    }

    return false;
  },
};


/* 用副 API 把「到这条为止」的聊天压成一段总结，只展示，不改会话内容 */
function summarizeUpTo(ctx, chat, contact, message) {
  const status = auxStatus(ctx.state, 'summary');
  if (!status.ready) {
    ctx.toast(status.text);
    return;
  }
  const index = (chat.messages || []).findIndex(item => item.id === message.id);
  if (index < 0) return;
  ctx.toast('副 API 在总结…');
  summarizeChat({
    host: ctx.host,
    preset: status.preset,
    contactName: contact?.name || 'TA',
    messages: chat.messages.slice(0, index + 1),
  }).then(text => {
    ctx.openSheet({
      kind: 'panel',
      title: '总结到这条',
      body: `<div style="white-space:pre-wrap;line-height:1.65;font-size:calc(14px * var(--font-scale))">${esc(text)}</div>`,
      doneLabel: '看完了',
    });
  }).catch(error => {
    ctx.toast(error?.message || '总结没写成');
  });
}

export const threadApp = {
  id: 'thread', name: '会话', icon: 'chat',

  render(ctx, params) {
    return threadBody(ctx, params.chatId);
  },

  handle(ctx, act, data) {
    const chatId = data.chat;

    if (act === 'thread-settings') {
      if (chatById(ctx.state, chatId)) ctx.go('thread-settings', { chatId });
      return true;
    }

    if (act === 'load-older') {
      const chat = chatById(ctx.state, chatId);
      if (!chat) return true;
      const box = ctx.shell.root?.querySelector?.('.mp-messages');
      const prevTop = box?.scrollTop || 0;
      const prevHeight = box?.scrollHeight || 0;
      const PAGE = THREAD_PAGE;
      if (!ctx.shell.msgWindow) ctx.shell.msgWindow = {};
      ctx.shell.msgWindow[chatId] = Math.max(PAGE, Number(ctx.shell.msgWindow[chatId]) || PAGE) + PAGE;
      ctx.rerender();
      /* 加载更早的消息后把滚动位置锚在原来那条上，不跳回顶部也不跳到底部 */
      const next = ctx.shell.root?.querySelector?.('.mp-messages');
      if (next) next.scrollTop = prevTop + Math.max(0, next.scrollHeight - prevHeight);
      return true;
    }

    if (act === 'send') { doSend(ctx, chatId); return true; }
    if (act === 'stop-generation') { stopGeneration(ctx, chatId); return true; }

    if (act === 'retry-turn') {
      const chat = chatById(ctx.state, chatId);
      if (!chat) return true;
      retryFailedTurn(ctx, chat, contactById(ctx.state, chat.contactId));
      return true;
    }

    if (act === 'write-turn') {
      const chat = chatById(ctx.state, chatId);
      if (!chat) return true;
      openManualTurn(ctx, chat);
      return true;
    }

    if (act === 'debug-toggle') {
      ctx.shell.debugOpen = ctx.shell.debugOpen || {};
      ctx.shell.debugOpen[chatId] = !ctx.shell.debugOpen[chatId];
      ctx.rerender();
      return true;
    }

    if (act === 'debug-refresh') {
      ctx.ai.clearPreview?.(chatId);
      ctx.shell.debugPreview = null;
      ctx.rerender();
      return true;
    }

    if (act === 'clear-quote') {
      if (ctx.shell.quote) delete ctx.shell.quote[chatId];
      ctx.rerender();
      return true;
    }

    /* --------------------------------------------------------- 多选 / 编辑 / 翻译 */

    if (act === 'sel-row') {
      const chat = chatById(ctx.state, chatId);
      if (!chat) return true;
      if (!ctx.shell.select || ctx.shell.select.chatId !== chatId) ctx.shell.select = { chatId, ids: [] };
      const ids = ctx.shell.select.ids;
      const index = ids.indexOf(data.msg);
      if (index >= 0) ids.splice(index, 1);
      else ids.push(data.msg);
      ctx.rerender();
      return true;
    }

    if (act === 'sel-cancel') {
      ctx.shell.select = null;
      ctx.rerender();
      return true;
    }

    if (act === 'sel-delete') {
      const chat = chatById(ctx.state, chatId);
      if (!chat) return true;
      const select = selectState(ctx, chat);
      if (!select || !select.ids.length) { ctx.toast('先点几条再删'); return true; }
      const targetIds = select.ids.slice();
      ctx.openSheet({
        title: `删除选中的 ${targetIds.length} 条？`,
        items: [{ label: `确认删除这 ${targetIds.length} 条`, value: 'delete', icon: 'trash', danger: true, note: '只删这几条，其他聊天记录留着；删了不能恢复。' }],
        onPick: (pick) => {
          if (pick !== 'delete') return;
          let removed = 0;
          let blocked = 0;
          for (const id of targetIds) {
            const message = chat.messages.find(item => item.id === id);
            if (!message) continue;
            const rolled = rollbackBehavior(ctx, chat, message);
            if (!rolled.ok) { blocked += 1; continue; }
            chat.messages = chat.messages.filter(item => item.id !== id);
            removed += 1;
          }
          ctx.shell.select = null;
          ctx.save();
          ctx.rerender();
          ctx.toast(blocked ? `删了 ${removed} 条，${blocked} 条关联状态退不回去先留着` : `已删除 ${removed} 条`);
        },
      });
      return true;
    }

    if (act === 'sel-forward') {
      const chat = chatById(ctx.state, chatId);
      if (!chat) return true;
      const select = selectState(ctx, chat);
      if (!select || !select.ids.length) { ctx.toast('先点几条再转发'); return true; }
      const contact = contactById(ctx.state, chat.contactId);
      const picked = chat.messages.filter(item => select.ids.includes(item.id));
      const targets = contactsOf(ctx.state).filter(item => item.id !== chat.contactId);
      ctx.openSheet({
        title: `转发这 ${picked.length} 条给谁`,
        items: targets.slice(0, 10).map(item => ({ label: item.name, value: item.id, icon: 'contacts' })),
        onPick: (targetId) => {
          const target = contactsOf(ctx.state).find(item => item.id === targetId);
          if (!target) return;
          const targetChat = chatFor(ctx.state, target.id);
          picked.forEach(message => {
            pushMessage(ctx.state, targetChat.id, {
              from: 'me',
              kind: 'forwarded',
              text: '',
              forward: { text: messagePreview(message), from: contact?.name || 'TA' },
              pending: true,
            });
          });
          ctx.shell.select = null;
          ctx.save();
          ctx.rerender();
          ctx.toast(`已转发 ${picked.length} 条给「${target.name}」`);
        },
      });
      return true;
    }

    if (act === 'edit-message') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      if (message.from !== 'me') { ctx.toast('只能改自己发的那条'); return true; }
      if (!String(message.text || '').trim()) { ctx.toast('这条没有文字可改'); return true; }
      ctx.openSheet({
        kind: 'text',
        title: '改这条消息',
        value: message.text,
        placeholder: '改成…',
        confirm: '保存',
        onText: (value) => {
          const next = String(value || '').replace(/\s+$/g, '');
          if (!next.trim()) { ctx.toast('空着就不改了'); ctx.rerender(); return; }
          if (next === message.text) { ctx.rerender(); return; }
          message.text = next.slice(0, 2000);
          message.edited = Date.now();
          ctx.save();
          ctx.rerender();
          ctx.toast('已改好');
        },
      });
      return true;
    }

    if (act === 'translate-message') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      if (!String(message.text || '').trim()) { ctx.toast('这条没有文字可翻'); return true; }
      if (message.translation) {
        message.translation = '';
        ctx.save();
        ctx.rerender();
        ctx.toast('译文收起来了');
        return true;
      }
      const text = message.text;
      const target = /[\u4e00-\u9fa5]/.test(text) ? '英语' : '简体中文';
      ctx.toast('正在翻这一条…');
      ctx.ai.translate?.(ctx, text, target)
        .then(out => {
          if (!out) return;
          message.translation = `${target}：${out}`;
          ctx.save();
          ctx.rerender();
          ctx.toast('译文放上来了');
        })
        .catch(error => ctx.toast(error?.cancelled ? '已取消翻译' : (error?.message || '这条没翻出来')));
      return true;
    }

    if (act === 'theater-kind') {
      const kind = theaterKindById(data.kind);
      ctx.state.settings.theater = { ...(ctx.state.settings.theater || {}), kind: kind.id };
      ctx.save();
      ctx.rerender();
      return true;
    }

    if (act === 'theater-toggle') {
      const on = (ctx.state.extrasOn = Array.isArray(ctx.state.extrasOn) ? ctx.state.extrasOn : []);
      const contact = contactById(ctx.state, data.contact);
      if (!contact) return true;
      const index = on.indexOf(contact.id);
      if (index >= 0) on.splice(index, 1);
      else on.push(contact.id);
      ctx.save();
      ctx.rerender();
      return true;
    }

    if (act === 'theater-app') {
      const chat = chatById(ctx.state, chatId);
      ctx.go('app-extras', chat?.contactId ? { contactId: chat.contactId } : {});
      return true;
    }

    if (act === 'behavior-form-cancel') {
      ctx.shell.behaviorForm = null;
      ctx.rerender();
      return true;
    }

    if (act === 'behavior-form-send') {
      const chat = chatById(ctx.state, chatId);
      const contact = chat ? contactById(ctx.state, chat.contactId) : null;
      if (!chat || !contact) return true;
      const root = ctx.shell.root;
      const kind = data.kind;
      let draft = null;
      if (kind === 'transfer' || kind === 'redpacket') {
        const amount = Number((root.querySelector('#mpBehaviorAmount')?.value || '').replace(/[^\d.]/g, ''));
        const note = root.querySelector('#mpBehaviorNote')?.value || '';
        if (!Number.isFinite(amount) || amount <= 0) { ctx.toast('先填一个金额'); return true; }
        if (amount > 10000) { ctx.toast('一次最多 ¥10000'); return true; }
        draft = {
          from: 'me', kind,
          text: `[${kind === 'redpacket' ? '红包' : '转账'}] ¥${amount.toFixed(2)}${note ? ` ${note}` : ''}`,
          behavior: { amount, note, status: 'pending', direction: 'sent' },
        };
      } else if (kind === 'plan') {
        const title = (root.querySelector('#mpBehaviorTitle')?.value || '').trim();
        if (!title) { ctx.toast('写一句想约什么'); return true; }
        draft = {
          from: 'me', kind: 'plan',
          text: `[约定计划] ${title}`,
          behavior: { title, planId: '', status: 'pending', initiator: 'me' },
        };
      } else if (kind === 'membership') {
        const membershipType = root.querySelector('#mpBehaviorMemberType')?.value === 'svip' ? 'svip' : 'vip';
        const months = Number(root.querySelector('#mpBehaviorMemberMonths')?.value) === 12 ? 12 : 1;
        const price = membershipType === 'svip' ? (months === 12 ? 216 : 20) : (months === 12 ? 108 : 10);
        if (walletBalance(ctx.state) < price) { ctx.toast(`余额不足，需要 ¥${price}`); return true; }
        draft = {
          from: 'me', kind: 'gift-membership',
          text: `[送会员] ${membershipType.toUpperCase()} ${months} 个月`,
          behavior: { membershipType, months, price, status: 'pending', target: 'contact' },
        };
      }
      if (!draft) return true;
      const saved = commitBehaviorMessage(ctx, chat, contact, { ...draft, pending: true });
      if (!saved) return true;
      ctx.shell.behaviorForm = null;
      ctx.save();
      ctx.rerender();
      scrollToBottom(ctx);
      ctx.toast('已发出');
      return true;
    }

    if (act === 'behavior-plan-respond') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const plan = appointmentByMessage(ctx.state, chat.contactId, message.id)
        || (message.behavior?.planId ? appointmentByMessage(ctx.state, chat.contactId, message.behavior.planId) : null);
      if (!plan) { ctx.toast('找不到这个约定'); return true; }
      const result = respondAppointment(ctx.state, { contactId: chat.contactId, planId: plan.id, accept: data.accept === '1' });
      if (!result.ok) { ctx.toast(result.reason || '处理失败'); return true; }
      message.behavior = { ...(message.behavior || {}), planId: plan.id, status: plan.status };
      ctx.save();
      ctx.rerender();
      ctx.toast(plan.status === 'accepted' ? '约定已接受' : '已经拒绝了');
      return true;
    }

    if (act === 'behavior-plan-complete') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const plan = appointmentByMessage(ctx.state, chat.contactId, message.id)
        || (message.behavior?.planId ? appointmentByMessage(ctx.state, chat.contactId, message.behavior.planId) : null);
      if (!plan) { ctx.toast('找不到这个约定'); return true; }
      if (!['accepted', 'completed'].includes(plan.status)) { ctx.toast('先接受这个约定'); return true; }
      const story = pushMessage(ctx.state, chat.id, {
        from: 'them',
        kind: 'plan-story',
        text: `[计划故事] ${plan.title}`,
        behavior: { planId: plan.id, title: plan.title, story: `关于「${plan.title}」的那天，最后真的成行了。`, status: 'completed' },
      });
      if (story) applyBehaviorMessage(ctx.state, story, { chatId: chat.id, contactId: chat.contactId, contact: contactById(ctx.state, chat.contactId) });
      ctx.save();
      ctx.rerender();
      scrollToBottom(ctx);
      ctx.toast('计划完成，故事也记下了');
      return true;
    }

    if (act === 'behavior-friend-respond') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const request = friendRequests(ctx.state).find(item => item.id === (message.behavior?.requestId || data.request))
        || friendRequests(ctx.state).find(item => item.messageId === message.id);
      if (!request) { ctx.toast('找不到这条好友申请'); return true; }
      const result = respondFriendRequest(ctx.state, { requestId: request.id, accept: data.accept === '1' });
      if (!result.ok) { ctx.toast(result.reason || '处理失败'); return true; }
      message.behavior = { ...(message.behavior || {}), requestId: request.id, status: request.status };
      ctx.save();
      ctx.rerender();
      ctx.toast(request.status === 'accepted' ? '已加为好友' : '已拒绝');
      return true;
    }

    if (act === 'behavior-plan-story') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const plan = appointmentByMessage(ctx.state, chat.contactId, message.id)
        || (message.behavior?.planId ? appointmentByMessage(ctx.state, chat.contactId, message.behavior.planId) : null);
      if (!plan?.story) { ctx.toast('这个故事还没写出来'); return true; }
      ctx.openSheet({
        title: plan.story.title || '计划故事',
        items: [{ label: plan.story.text || '', value: 'read', icon: 'book', note: plan.story.outcome || '' }],
        onPick: () => {},
      });
      return true;
    }

    if (act === 'composer-plus') {
      const box = ctx.shell.root.querySelector('.mp-messages');
      const atBottom = box ? box.scrollHeight - box.scrollTop - box.clientHeight < 24 : false;
      ctx.shell.plusOpen = ctx.shell.plusOpen === chatId ? '' : chatId;
      ctx.rerender();
      if (atBottom) scrollToBottom(ctx);
      return true;
    }

    if (act === 'composer-plus-close') {
      const box = ctx.shell.root.querySelector('.mp-messages');
      const atBottom = box ? box.scrollHeight - box.scrollTop - box.clientHeight < 24 : false;
      ctx.shell.plusOpen = '';
      ctx.rerender();
      if (atBottom) scrollToBottom(ctx);
      return true;
    }

    if (act === 'composer-plus-pick') {
      const box = ctx.shell.root.querySelector('.mp-messages');
      const atBottom = box ? box.scrollHeight - box.scrollTop - box.clientHeight < 24 : false;
      composerAction(ctx, chatId, String(data.value || ''));
      if (atBottom) scrollToBottom(ctx);
      return true;
    }

    if (act === 'avatar-mind') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const contact = contactById(ctx.state, chat.contactId);
      openMindSheet(ctx, chat, contact, message);
      return true;
    }

    if (act === 'mind-extra') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const contact = contactById(ctx.state, chat.contactId);
      openMessageExtra(ctx, chat, contact, message);
      return true;
    }

    if (act === 'mind-save-extra') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const contact = contactById(ctx.state, chat.contactId);
      saveMessageExtra(ctx, chat, contact, message);
      ctx.closeSheet?.();
      ctx.toast('已存进小剧场');
      return true;
    }

    if (act === 'toggle-subtext') {
      const key = `${chatId}:${data.msg}`;
      if (!ctx.shell.subOpen) ctx.shell.subOpen = {};
      if (ctx.shell.subOpen[key]) delete ctx.shell.subOpen[key];
      else ctx.shell.subOpen[key] = true;
      ctx.rerender();
      return true;
    }

    if (act === 'avatar-extra') {
      const chat = chatById(ctx.state, chatId);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const contact = contactById(ctx.state, chat.contactId);
      openMessageExtra(ctx, chat, contact, message);
      return true;
    }

    if (act === 'thread-more') {
      const chat = chatById(ctx.state, chatId);
      if (!chat) return true;
      const contact = contactById(ctx.state, chat.contactId);
      ctx.openSheet({
        title: contact?.name || '',
        items: [
          { label: '看 TA 的小剧场', value: 'extras', icon: 'theater' },
          { label: '清空这个会话的消息', value: 'clear', icon: 'trash', danger: true },
        ],
        onPick: (value) => {
          if (value === 'extras') ctx.go('app-extras', { contactId: chat.contactId });
          if (value === 'clear') {
            ctx.openSheet({
              title: `清空「${contact?.name || 'TA'}」的聊天记录？`,
              items: [{ label: '确认清空消息', value: 'clear', icon: 'trash', danger: true, note: '聊天记录会全部删掉，会话设置和联系人保留，不能恢复。' }],
              onPick: (pick) => {
                if (pick !== 'clear') return;
                chat.messages = [];
                chat.unread = 0;
                ctx.save();
                ctx.rerender();
                ctx.toast('已清空');
              },
            });
          }
        },
      });
      return true;
    }

    if (act === 'message-menu') {
      const chat = chatById(ctx.state, data.chat);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (!chat || !message) return true;
      const contact = contactById(ctx.state, chat.contactId);
      const mind = mindForMessage(chat, message);
      const mine = message.from === 'me';
      const recallable = mine && message.kind !== 'recalled' && Date.now() - message.at < 2 * 60 * 1000;
      ctx.openSheet({
        title: '',
        items: [
          { label: '引用这条回复', value: 'quote', icon: 'reply' },
          ...(message.text ? [{ label: '复制文字', value: 'copy', icon: 'copy' }] : []),
          ...(message.text ? [
            { label: '编辑这条', value: 'edit', icon: 'brush', note: message.from === 'me' ? '改的是自己发出去那条' : '只能改自己发的那条' },
            { label: '翻译这条', value: 'translate', icon: 'book', note: message.translation ? '再点一次收起译文' : '按当前模型翻，只翻这一句' },
            { label: '总结到这条', value: 'summarize', icon: 'book', note: (() => {
              const status = auxStatus(ctx.state, 'summary');
              return status.ready ? `用「${status.preset?.name || '未命名'}」总结前面的聊天` : '先去「接口」里设一套副 API';
            })() },
            { label: '换接口再总结', value: 'summarize-switch', icon: 'refresh', note: `当前：${auxStatus(ctx.state, 'summary').preset?.name || '没配副 API'}` },
          ] : []),
          { label: '收藏这条', value: 'favorite', icon: 'bookmark', note: '存进「收藏」，删了聊天也还在' },
          { label: '转发给…', value: 'forward', icon: 'forward' },
          { label: '多选、批量删除', value: 'select', icon: 'grip', note: '勾几条一起删 / 一起转发' },
          ...(recallable ? [{ label: '撤回这条', value: 'recall', icon: 'refresh', note: '两分钟内可以撤回' }] : []),
          { label: '存成小剧场', value: 'extra', icon: 'theater' },
          ...(mind ? [{ label: '看 TA 的心理活动', value: 'mind', icon: 'eye' }] : []),
          ...(message.subtext ? [{ label: '看这条的潜台词', value: 'sub', icon: 'eye-off' }] : []),
          ...(message.from === 'them' ? [{ label: '让 TA 重新说一次', value: 'regen', icon: 'refresh' }] : []),
          { label: '删除这条', value: 'delete', icon: 'trash', danger: true },
        ],
        onPick: (value) => {
          if (value === 'edit') { threadApp.handle(ctx, 'edit-message', { chat: chat.id, msg: message.id }); return; }
          if (value === 'translate') { threadApp.handle(ctx, 'translate-message', { chat: chat.id, msg: message.id }); return; }
          if (value === 'summarize') { summarizeUpTo(ctx, chat, contact, message); return; }
          if (value === 'summarize-switch') {
            openAuxPicker(ctx, 'summary', () => summarizeUpTo(ctx, chat, contact, message));
            return;
          }
          if (value === 'select') {
            ctx.shell.select = { chatId: chat.id, ids: [message.id] };
            ctx.rerender();
            return;
          }
          if (value === 'quote') {
            ctx.shell.quote = ctx.shell.quote || {};
            ctx.shell.quote[chat.id] = { text: messagePreview(message), from: message.from };
            ctx.rerender();
          }
          if (value === 'copy') {
            copyText(message.text).then(ok => ctx.toast(ok ? '已复制' : '复制失败'));
          }
          if (value === 'favorite') {
            const favorites = (ctx.state.favorites = ctx.state.favorites || []);
            favorites.unshift({
              id: 'f' + Date.now().toString(36),
              chatId: chat.id,
              contactName: contact?.name || 'TA',
              from: message.from,
              text: messagePreview(message),
              image: message.image || '',
              at: message.at || Date.now(),
            });
            ctx.save();
            ctx.toast('已收进收藏');
          }
          if (value === 'forward') {
            const targets = contactsOf(ctx.state).filter(item => item.id !== chat.contactId);
            ctx.openSheet({
              title: '转发给谁',
              items: targets.slice(0, 10).map(item => ({ label: item.name, value: item.id, icon: 'contacts' })),
              onPick: (targetId) => {
                const target = contactsOf(ctx.state).find(item => item.id === targetId);
                if (!target) return;
                const targetChat = chatFor(ctx.state, target.id);
                pushMessage(ctx.state, targetChat.id, {
                  from: 'me',
                  kind: 'forwarded',
                  text: '',
                  forward: { text: messagePreview(message), from: contact?.name || 'TA' },
                  pending: true,
                });
                ctx.save();
                ctx.toast(`已转发给「${target.name}」`);
              },
            });
          }
          if (value === 'recall') {
            const rolled = rollbackBehavior(ctx, chat, message);
            if (!rolled.ok) { ctx.toast(rolled.reason || '这条消息关联的状态退不回去了'); return; }
            message.kind = 'recalled';
            message.text = '';
            message.image = '';
            message.emoji = '';
            message.forward = null;
            message.behavior = null;
            message.inner = '';
            message.subtext = '';
            ctx.save();
            ctx.rerender();
            ctx.toast('已撤回');
          }
          if (value === 'extra') {
            saveMessageExtra(ctx, chat, contact, message);
            ctx.toast('已存进小剧场');
          }
          if (value === 'mind') {
            openMindSheet(ctx, chat, contact, message);
          }
          if (value === 'sub') {
            const key = `${chat.id}:${message.id}`;
            if (!ctx.shell.subOpen) ctx.shell.subOpen = {};
            ctx.shell.subOpen[key] = true;
            ctx.rerender();
          }
          if (value === 'regen') {
            const turn = turnMessages(chat, message);
            if (!turn.length) { ctx.toast('这条没法判定是哪一轮，先不重写'); return; }
            const replaceIds = turn.map(entry => entry.item.id);
            const later = chat.messages.slice(turn[turn.length - 1].i + 1);
            if (later.some(item => item.from === 'me' || item.from === 'them')) {
              ctx.toast('这一轮不是最近的一轮，先不重写');
              return;
            }
            runGeneration(ctx, chat, contact, { kind: 'reply', replaceIds });
          }
          if (value === 'delete') {
            ctx.openSheet({
              title: '删除这一条消息？',
              items: [{ label: '确认删除这条', value: 'delete', icon: 'trash', danger: true, note: '只删这一条，不影响其他聊天记录；不能恢复。' }],
              onPick: (pick) => {
                if (pick !== 'delete') return;
                const rolled = rollbackBehavior(ctx, chat, message);
                if (!rolled.ok) { ctx.toast(rolled.reason || '这条消息关联的状态退不回去了'); return; }
                chat.messages = chat.messages.filter(item => item.id !== message.id);
                ctx.save();
                ctx.rerender();
                ctx.toast('已删除');
              },
            });
          }
        },
      });
      return true;
    }

    if (act === 'view-photo') {
      const chat = chatById(ctx.state, data.chat);
      const message = chat?.messages.find(item => item.id === data.msg);
      if (message?.image) ctx.go('photo-view', { src: message.image });
      return true;
    }

    return false;
  },
};
