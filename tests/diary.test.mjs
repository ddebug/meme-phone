import test from 'node:test';
import assert from 'node:assert/strict';

import {
  diaryFingerprint,
  diaryMessages,
  diaryContextMessages,
  diaryDayGroups,
  diaryDayStatuses,
  diaryNeedsWrite,
  diaryEntryMismatch,
  diaryParamsFingerprint,
  parseDiaryResponse,
  saveDiaryEntry,
  removeDiaryEntry,
  setDiaryUseOriginal,
  diaryContextMode,
  diaryEntryIsCurrent,
  diaryMonthSelection,
} from '../meme/diary.js';
import { DIARY_SKIP_THRESHOLD, normalize, demoState } from '../meme/data.js';
import { historyTranscript, estimateTokens, requestStats, buildReplyMessages, diaryTranscriptForMessages } from '../meme/reply-context.js';

const atOf = (date) => new Date(`${date}T12:00:00`).getTime();
const msg = (date, extra = {}) => ({ at: atOf(date), from: 'them', text: '聊了一句', ...extra });

test('指纹与对象键顺序无关，内容不同指纹不同', () => {
  const a = diaryFingerprint({ b: 1, a: [2, 3] });
  const b = diaryFingerprint({ a: [2, 3], b: 1 });
  assert.equal(a, b);
  assert.notEqual(diaryFingerprint({ b: 1, a: [2, 3] }), diaryFingerprint({ b: 1, a: [2, 4] }));
});

test('diaryMessages 排除被忽略和缺少时间戳的消息', () => {
  const chat = { messages: [
    msg('2026-11-10'),
    msg('2026-11-10', { excluded: true }),
    msg('2026-11-10', { at: NaN }),
    { role: 'system', content: '无 at' },
  ] };
  assert.equal(diaryMessages(chat).length, 1);
  assert.equal(diaryMessages(null).length, 0);
});

test('diaryContextMessages 开启截止时只到目标最后一天，关闭时保留全部未排除消息', () => {
  const chat = { messages: [
    msg('2026-11-09', { text: '前一天' }),
    msg('2026-11-10', { text: '目标日' }),
    msg('2026-11-11', { text: '后一天' }),
    msg('2026-11-10', { text: '被忽略', excluded: true }),
  ] };
  assert.deepEqual(
    diaryContextMessages(chat, ['2026-11-10'], true).map(item => item.text),
    ['前一天', '目标日'],
  );
  assert.deepEqual(
    diaryContextMessages(chat, ['2026-11-09', '2026-11-10'], true).map(item => item.text),
    ['前一天', '目标日'],
  );
  assert.deepEqual(
    diaryContextMessages(chat, ['2026-11-10'], false).map(item => item.text),
    ['前一天', '目标日', '后一天'],
  );
  assert.deepEqual(diaryContextMessages(null, [], true), []);
});

test('日记上下文截止开关默认开启，用户关掉后保持关闭', () => {
  assert.equal(normalize({}).diary.pastOnly, true);
  assert.equal(normalize({ diary: { pastOnly: false } }).diary.pastOnly, false);
});

test('diaryDayGroups 按本地日期分组并升序排列', () => {
  const chat = { messages: [
    msg('2026-11-10', { text: '第二条' }),
    msg('2026-11-09'),
    msg('2026-11-10'),
  ] };
  const groups = diaryDayGroups(chat);
  assert.deepEqual([...groups.keys()], ['2026-11-09', '2026-11-10']);
  assert.equal(groups.get('2026-11-10').length, 2);
});

test('parseDiaryResponse 解析合法 entries 并按日期升序', () => {
  const text = JSON.stringify({ entries: [
    { date: '2026-11-10', content: '十号的日记' },
    { date: '2026-11-09', content: '九号的日记' },
  ] });
  const out = parseDiaryResponse(text, ['2026-11-09', '2026-11-10']);
  assert.deepEqual(out, [
    { date: '2026-11-09', content: '九号的日记' },
    { date: '2026-11-10', content: '十号的日记' },
  ]);
});

test('parseDiaryResponse 容忍 ```json 包裹', () => {
  const text = '```json\n' + JSON.stringify({ entries: [{ date: '2026-11-10', content: '正文' }] }) + '\n```';
  const out = parseDiaryResponse(text, ['2026-11-10']);
  assert.equal(out[0].content, '正文');
});

test('parseDiaryResponse 对数量不符 / 重复 / 非目标日期 / 空正文 / 非 JSON 一律抛错', () => {
  const ok = { entries: [{ date: '2026-11-10', content: '正文' }] };
  assert.throws(() => parseDiaryResponse(JSON.stringify({ entries: [] }), ['2026-11-10']));
  assert.throws(() => parseDiaryResponse(JSON.stringify({ entries: [ok.entries[0], ok.entries[0]] }), ['2026-11-10']));
  assert.throws(() => parseDiaryResponse(JSON.stringify({ entries: [{ date: '2026-11-11', content: '正文' }] }), ['2026-11-10']));
  assert.throws(() => parseDiaryResponse(JSON.stringify({ entries: [{ date: '2026-11-10', content: '  ' }] }), ['2026-11-10']));
  assert.throws(() => parseDiaryResponse('不是 JSON', ['2026-11-10']));
});

test('saveDiaryEntry 合法保存，无效日期或空正文抛错', () => {
  const state = { diary: { entries: {}, contacts: {} } };
  const entry = saveDiaryEntry(state, 'c1', { date: '2026-11-10', content: '写好了', tags: ['日常'] });
  assert.equal(entry.text, '写好了');
  assert.deepEqual(entry.tags, ['日常']);
  assert.throws(() => saveDiaryEntry(state, 'c1', { date: '11/10', content: 'x' }));
  assert.throws(() => saveDiaryEntry(state, 'c1', { date: '2026-11-10', content: '' }));
});

test('saveDiaryEntry 保留旧的 useOriginal 与 tags', () => {
  const state = { diary: { entries: {}, contacts: { c1: {} } } };
  saveDiaryEntry(state, 'c1', { date: '2026-11-10', content: '旧文', tags: ['旧'] });
  setDiaryUseOriginal(state, 'c1', '2026-11-10', true);
  saveDiaryEntry(state, 'c1', { date: '2026-11-10', content: '新文' });
  const entry = state.diary.contacts.c1['2026-11-10'];
  assert.equal(entry.useOriginal, true);
  assert.deepEqual(entry.tags, ['旧']);
});

test('removeDiaryEntry 存在返回 true，不存在返回 false', () => {
  const state = { diary: { entries: {}, contacts: { c1: { '2026-11-10': { text: 'x' } } } } };
  assert.equal(removeDiaryEntry(state, 'c1', '2026-11-10'), true);
  assert.equal(removeDiaryEntry(state, 'c1', '2026-11-10'), false);
});

test('diaryContextMode 各分支口径', () => {
  const base = { diary: { enabled: true } };
  assert.equal(diaryContextMode({ diary: { enabled: false } }, {}, '2026-11-10', { text: 'x' }, [], ''), '原文 · 日记替换已关闭');
  assert.equal(diaryContextMode(base, {}, '2026-11-10', { text: 'x', useOriginal: true }, [], ''), '原文 · 本日已切回');
  assert.equal(diaryContextMode(base, {}, '2026-11-10', { text: 'x' }, [], '2026-11-10'), '原文 · 最近一天');
  assert.equal(diaryContextMode(base, {}, '2026-11-10', {}, [], ''), '原文 · 还没有日记');
  assert.equal(diaryContextMode(base, {}, '2026-11-10', { text: 'x' }, [], ''), '日记');
  assert.equal(diaryContextMode(base, {}, '2026-11-10', { text: 'x', toTime: atOf('2026-11-10') }, [
    msg('2026-11-10', { id: 'a' }),
    { ...msg('2026-11-10', { id: 'b' }), at: atOf('2026-11-10') + 60000 },
  ], ''), '日记 + 之后 1 条');
});

test('diaryEntryIsCurrent：有正文就能替换原文，缺指纹、参数变了都算', () => {
  const dayMessages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) => msg('2026-11-10', { text: `m${i}` }));
  const state = { contacts: {}, settings: { user: {} }, users: [], diary: { prompt: '' } };
  const chat = { contactId: 'c1' };
  assert.equal(diaryEntryIsCurrent(state, chat, { text: '日记' }, dayMessages), true);
  assert.equal(diaryEntryIsCurrent(state, chat, { text: '日记', sourceFingerprint: '旧指纹' }, dayMessages), true);
  assert.equal(diaryEntryIsCurrent(state, chat, { text: '   ' }, dayMessages), false);
  assert.equal(diaryEntryIsCurrent(state, chat, { text: '日记', useOriginal: true }, dayMessages), false);
});

test('historyTranscript：旧日期用现行日记替换原文，最近一天仍发原文', () => {
  const oldMsgs = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) =>
    msg('2026-11-09', { id: `o${i}`, text: `旧话说${i}` }));
  const newMsg = msg('2026-11-10', { id: 'n1', from: 'me', text: '今天的话' });
  const chat = { contactId: 'c1', messages: [...oldMsgs, newMsg] };
  const groups = diaryDayGroups(chat);
  const entry = { text: '九号日记正文', sourceFingerprint: diaryFingerprint(groups.get('2026-11-09')) };
  const state = { contacts: {}, settings: { user: {} }, users: [], diary: { enabled: true, contacts: { c1: { '2026-11-09': entry } } } };

  const replaced = historyTranscript(state, chat, 50);
  assert.match(replaced, /九号日记正文/);
  assert.doesNotMatch(replaced, /旧话说0/);
  assert.match(replaced, /今天的话/);

  const keptOriginal = historyTranscript(state, chat, 50, { diary: false });
  assert.match(keptOriginal, /旧话说0/);
});

test('diaryDayStatuses：跳过、待整理、已整理按原文指纹判定', () => {
  const oldMessages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) => msg('2026-11-09', { id: `o${i}`, text: `旧${i}` }));
  const shortMessages = Array.from({ length: DIARY_SKIP_THRESHOLD }, (_, i) => msg('2026-11-10', { id: `s${i}`, text: `短${i}` }));
  const state = { contacts: { c1: { name: '沈砚' } }, settings: { user: { name: '我' } }, users: [], characters: [], diary: { prompt: 'p', contacts: { c1: {} } } };
  const chat = { contactId: 'c1', messages: [...oldMessages, ...shortMessages] };
  assert.equal(diaryDayStatuses(state, chat)[0].status, 'pending');
  assert.equal(diaryDayStatuses(state, chat)[1].status, 'skipped');
  state.diary.contacts.c1['2026-11-09'] = { text: '整理好了', sourceFingerprint: diaryFingerprint(oldMessages) };
  assert.equal(diaryDayStatuses(state, chat)[0].status, 'summarized');
  state.diary.contacts.c1['2026-11-09'] = { text: '旧正文', sourceFingerprint: '旧指纹' };
  assert.equal(diaryDayStatuses(state, chat)[0].status, 'summarized');
});

test('diaryNeedsWrite 只算没有正文的日期，已整理和跳过都不进全部待整理', () => {
  const messages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) => msg('2026-11-11', { id: `n${i}`, text: `第${i}句` }));
  const state = { contacts: { c1: { name: '沈砚' } }, settings: { user: { name: '我' } }, users: [], characters: [], diary: { prompt: 'p', contacts: { c1: {} } } };
  const chat = { contactId: 'c1', messages };
  assert.equal(diaryNeedsWrite(diaryDayStatuses(state, chat)[0]), true);
  state.diary.contacts.c1['2026-11-11'] = { text: '已有日记' };
  assert.equal(diaryNeedsWrite(diaryDayStatuses(state, chat)[0]), false);
});

test('diaryEntryMismatch 只做覆盖率诊断，不影响“有正文就替换”', () => {
  const messages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) => msg('2026-11-11', { id: `x${i}`, text: `第${i}句` }));
  const state = { contacts: { c1: { name: '沈砚' } }, settings: { user: { name: '我' } }, users: [], characters: [], diary: { prompt: 'p', contacts: { c1: {} } } };
  const chat = { contactId: 'c1', messages };
  const entry = { text: '旧日记', sourceFingerprint: diaryFingerprint(messages), paramsFingerprint: diaryParamsFingerprint(state, chat) };
  assert.equal(diaryEntryMismatch(state, chat, entry, messages), '');
  assert.equal(diaryEntryMismatch(state, chat, { ...entry, sourceFingerprint: '旧指纹' }, messages), 'source');
  assert.equal(diaryEntryMismatch(state, chat, { ...entry, sourceFingerprint: '' }, messages), 'missing-source');
  assert.equal(diaryEntryMismatch(state, chat, { ...entry, paramsFingerprint: '旧参数' }, messages), 'params');

  state.diary.contacts.c1['2026-11-11'] = { ...entry, sourceFingerprint: '旧指纹' };
  assert.equal(diaryDayStatuses(state, chat).find(item => item.date === '2026-11-11').status, 'summarized');
});

test('historyTranscript：旧日期已整理时替换原文，最近一天保持原文', () => {
  const oldMessages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) => msg('2026-11-09', { id: `o${i}`, text: `旧日原话${i}` }));
  const latest = msg('2026-11-10', { id: 'new', text: '最近一句' });
  const state = {
    contacts: { c1: { name: '沈砚' } },
    settings: { user: { name: '我' } },
    users: [],
    characters: [],
    diary: {
      enabled: true,
      prompt: '',
      contacts: { c1: { '2026-11-09': { text: '这一天的日记', sourceFingerprint: diaryFingerprint(oldMessages) } } },
    },
  };
  const chat = { contactId: 'c1', messages: [...oldMessages, latest] };
  const text = historyTranscript(state, chat, 30);
  assert.ok(text.includes('[日记 2026-11-09]'));
  assert.ok(text.includes('这一天的日记'));
  assert.ok(!text.includes('旧日原话0'));
  assert.ok(text.includes('最近一句'));

  state.diary.contacts.c1['2026-11-09'].useOriginal = true;
  assert.ok(historyTranscript(state, chat, 30).includes('旧日原话0'));

  state.diary.enabled = false;
  assert.ok(historyTranscript(state, chat, 30).includes('旧日原话0'));
});

test('token 预估按最终发送的历史文本算，日记替换后应明显变小', () => {
  const longText = '这是一段用来占体积的聊天原文，'.repeat(6);
  const oldMessages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) =>
    msg('2026-11-09', { id: `long${i}`, text: `${longText}${i}` }));
  const latest = msg('2026-11-10', { id: 'latest', text: '最近一句' });
  const state = {
    contacts: { c1: { name: '沈砚' } },
    settings: { user: { name: '我' } },
    users: [],
    characters: [],
    diary: {
      enabled: true,
      prompt: '',
      contacts: { c1: { '2026-11-09': { text: '九号那天聊了很多，最后约好周末见面。', sourceFingerprint: diaryFingerprint(oldMessages) } } },
    },
  };
  const chat = { contactId: 'c1', messages: [...oldMessages, latest] };
  const original = requestStats([{ role: 'system', content: historyTranscript(state, chat, 0, { diary: false }) }]).total;
  const replaced = requestStats([{ role: 'system', content: historyTranscript(state, chat, 0) }]).total;
  assert.ok(replaced < original, `日记替换后 token 应下降：${replaced} < ${original}`);
  assert.ok(estimateTokens(historyTranscript(state, chat, 0)) < estimateTokens(historyTranscript(state, chat, 0, { diary: false })));
});

test('buildReplyMessages：最后一条被 omit 后，前一天仍按日记替换原文', async () => {
  const state = demoState();
  const chat = state.chats[Object.keys(state.chats)[0]];
  const contact = state.contacts[chat.contactId];
  const oldMessages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) =>
    msg('2026-11-09', { id: `omit${i}`, text: `旧日原话${i}` }));
  const latest = msg('2026-11-10', { id: 'omit-latest', text: '最后一句' });
  chat.messages = [...oldMessages, latest];
  state.diary.enabled = true;
  state.diary.contacts = {
    [chat.contactId]: {
      '2026-11-09': {
        text: '被 omit 时也要替换的日记',
        sourceFingerprint: diaryFingerprint(oldMessages),
      },
    },
  };
  const built = await buildReplyMessages(state, chat, contact, { memoryText: '', omitLastUser: true });
  const history = built.messages.find(message => String(message.source).includes('历史小手机消息'));
  assert.ok(history, '应组装出小手机历史');
  assert.ok(history.content.includes('被 omit 时也要替换的日记'));
  assert.ok(!history.content.includes('旧日原话0'));
});

test('日记生成：已整理的旧日期发日记块，本次目标日期仍发原文', () => {
  const oldMessages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) =>
    msg('2026-11-09', { id: `bg${i}`, text: `九号原话${i}` }));
  const targetMessages = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) =>
    msg('2026-11-10', { id: `tg${i}`, text: `十号原话${i}` }));
  const state = {
    contacts: { c1: { name: '沈砚' } },
    settings: { user: { name: '我' } },
    users: [],
    characters: [],
    diary: {
      enabled: true,
      prompt: '',
      contacts: { c1: { '2026-11-09': { text: '九号整理好的日记', sourceFingerprint: diaryFingerprint(oldMessages) } } },
    },
  };
  const chat = { contactId: 'c1', messages: [...oldMessages, ...targetMessages] };
  const text = diaryTranscriptForMessages(state, chat, chat.messages, { replaceSummarized: true, rawDates: ['2026-11-10'] });
  assert.ok(text.includes('[日记 2026-11-09]'));
  assert.ok(text.includes('九号整理好的日记'));
  assert.ok(!text.includes('九号原话0'), '已整理日期不应再发原文');
  assert.ok(text.includes('十号原话0'), '本次目标日期必须发原文');
  assert.ok(!text.includes('十号整理好的日记'));

  /* 重写已有日记的日期时，也要原文，不能只发旧日记 */
  const rewrite = diaryTranscriptForMessages(state, chat, chat.messages, { replaceSummarized: true, rawDates: ['2026-11-09', '2026-11-10'] });
  assert.ok(rewrite.includes('九号原话0'));
  assert.ok(!rewrite.includes('[日记 2026-11-09]'));

  /* 没开替换时保持全量原文 */
  const raw = diaryTranscriptForMessages(state, chat, chat.messages, { replaceSummarized: false });
  assert.ok(raw.includes('九号原话0'));
  assert.ok(!raw.includes('[日记 2026-11-09]'));
});

test('日记转写：日期只在换天时打一次，行内只留时分', () => {
  const dayOne = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) =>
    msg('2026-11-09', { id: `f${i}`, text: `第${i}句` }));
  const dayTwo = [msg('2026-11-10', { id: 'g0', text: '第二天' })];
  const state = {
    contacts: { c1: { name: '沈砚' } },
    settings: { user: { name: '我' } },
    users: [],
    characters: [],
    diary: { enabled: true, prompt: '', contacts: {} },
  };
  const chat = { contactId: 'c1', messages: [...dayOne, ...dayTwo] };
  const text = diaryTranscriptForMessages(state, chat, chat.messages, { replaceSummarized: true, rawDates: ['2026-11-09', '2026-11-10'] });
  assert.equal((text.match(/^【2026-11-09】$/gm) || []).length, 1);
  assert.equal((text.match(/^【2026-11-10】$/gm) || []).length, 1);
  assert.ok(text.includes('12:00 沈砚：第0句'), text.slice(0, 120));
  assert.ok(!text.includes('[2026-11-09 12:00]'));
});

test('日记转写：同一分钟连着的消息只打一次时分', () => {
  const base = atOf('2026-11-11');
  const messages = [
    msg('2026-11-11', { id: 's0', text: '第一句' }),
    msg('2026-11-11', { id: 's1', text: '第二句', at: base + 20000 }),
    msg('2026-11-11', { id: 's2', text: '第三句', at: base + 60000 }),
  ];
  const state = {
    contacts: { c1: { name: '沈砚' } },
    settings: { user: { name: '我' } },
    users: [],
    characters: [],
    diary: { enabled: true, prompt: '', contacts: {} },
  };
  const chat = { contactId: 'c1', messages };
  const text = diaryTranscriptForMessages(state, chat, messages, {});
  assert.equal((text.match(/12:00 /g) || []).length, 1);
  assert.ok(text.includes('12:00 沈砚：第一句'));
  assert.ok(text.includes('\n沈砚：第二句'));
  assert.ok(text.includes('12:01 沈砚：第三句'));
});

test('日记翻月落在该月最后有聊天的一天，没聊天就落 1 号', () => {
  const statuses = [
    { date: '2026-11-03' },
    { date: '2026-11-20' },
    { date: '2026-12-02' },
  ];
  assert.equal(diaryMonthSelection(statuses, '2026-11'), '2026-11-20');
  assert.equal(diaryMonthSelection(statuses, '2026-10'), '2026-10-01');
  assert.equal(diaryMonthSelection([], '2026-09'), '2026-09-01');
});

test('没有原文指纹的旧日记也替换；日记写成之后的新消息照发', () => {
  const covered = Array.from({ length: DIARY_SKIP_THRESHOLD + 1 }, (_, i) =>
    msg('2026-11-09', { id: `c${i}`, text: `覆盖前${i}` }));
  const tail = { ...msg('2026-11-09', { id: 'tail', text: '日记写成之后又聊的一句' }), at: atOf('2026-11-09') + 60000 };
  const next = msg('2026-11-10', { id: 'next', text: '第二天的话' });
  const state = {
    contacts: { c1: { name: '沈砚' } },
    settings: { user: { name: '我' } },
    users: [],
    characters: [],
    diary: { enabled: true, prompt: '', contacts: { c1: { '2026-11-09': { text: '九号旧日记', toTime: atOf('2026-11-09') } } } },
  };
  const chat = { contactId: 'c1', messages: [...covered, tail, next] };
  const text = historyTranscript(state, chat, 0);
  assert.ok(text.includes('九号旧日记'), '缺指纹的旧日记也应替换');
  assert.ok(!text.includes('覆盖前0'), '日记覆盖的原文不该再发');
  assert.ok(text.includes('日记写成之后又聊的一句'), '日记之后的新消息要照发');
  assert.ok(text.includes('第二天的话'));
});


