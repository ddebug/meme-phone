/**
 * meme-phone · 副 API
 *
 * 「副 API」是单独挑出来的一套文本接口，只干杂活：总结聊天、写绘图提示词、给内置助手当脑子。
 * 聊天用哪套接口不受它影响；它空着时就借当前聊天接口，保证开箱能用。
 * 这里的函数都只读 state、不直接写存档，调用方自己 ctx.save()。
 */

export const AUX_TIMEOUT_MS = 60_000;
/* 总结只送最近这么多字，太长的聊天先截断，别把副 API 一次撑爆 */
export const AUX_INPUT_LIMIT = 12_000;
export const AUX_OUTPUT_LIMIT = 600;

const SUMMARY_SYSTEM = [
  '你在给一台手机做聊天总结。',
  '把给你的这段对话压成可复用的记忆：谁和谁、聊了什么、态度和情绪怎么变、有没有约定或秘密。',
  '只写中文，分 3 到 6 条短句，每条一行，不要标题、不要客套、不要复述原话。',
].join('\n');

const PROMPT_SYSTEM = [
  '你把中文画面改写成 NovelAI 用的英文提示词。',
  '只输出 tag，用英文逗号分隔；不要解释、不要编号、不要引号、不要代码块。',
  '保留人物外观、服装、动作、表情、镜头、光线、场景、氛围；把中文里的抽象情绪翻成可见的视觉特征。',
  '不要写质量词（masterpiece、best quality 之类），调用方会自己加。',
].join('\n');

const AGENT_SYSTEM = [
  '你是「小手机」里的助手，能调用手机上的工具。',
  '每次只输出一个 JSON 对象，不要代码块、不要多余文字：',
  '{"tool":"summary","args":{"contact":"联系人名字"}} —— 总结和这个人的聊天',
  '{"tool":"prompt","args":{"description":"中文画面"}} —— 把画面改写成绘图提示词',
  '{"tool":"open","args":{"app":"draw"}} —— 打开手机里的 App（draw 绘图 / chat 聊天 / api 接口 / games 游戏 / settings 设置）',
  '{"tool":"reply","args":{"text":"要对用户说的话"}} —— 直接回答，不再调工具',
  '工具返回结果后，根据结果继续；能回答就用 reply 收尾。回答用中文口语，简短。',
].join('\n');

/** 读 settings.aux，缺字段就地补齐（只补内存，落盘由调用方决定）。 */
/** 用副 API 的三件事：各自可以单独换一套接口，默认都跟「默认副 API」。 */
export const AUX_FEATURES = [
  { key: 'summary', name: '总结聊天' },
  { key: 'prompt', name: '写绘图提示词' },
  { key: 'agent', name: '助手' },
];

export function auxFeatureKey(feature) {
  const key = String(feature || '').trim();
  return AUX_FEATURES.some(item => item.key === key) ? key : '';
}

export function auxFeatureName(feature) {
  const key = auxFeatureKey(feature);
  return AUX_FEATURES.find(item => item.key === key)?.name || '';
}

export function auxSettings(state) {
  if (!state || typeof state !== 'object') return { apiId: '', features: {} };
  if (!state.settings || typeof state.settings !== 'object') state.settings = {};
  if (!state.settings.aux || typeof state.settings.aux !== 'object') state.settings.aux = { apiId: '', features: {} };
  const aux = state.settings.aux;
  if (typeof aux.apiId !== 'string') aux.apiId = '';
  if (!aux.features || typeof aux.features !== 'object' || Array.isArray(aux.features)) aux.features = {};
  AUX_FEATURES.forEach(item => {
    if (typeof aux.features[item.key] !== 'string') aux.features[item.key] = '';
  });
  return aux;
}

export function apiPresetsOf(state) {
  const list = state?.settings?.api?.presets;
  return Array.isArray(list) ? list.filter(item => item && typeof item === 'object') : [];
}

function externalChatFallback(state, presets) {
  const chatId = String(state?.settings?.api?.activeChat || '');
  return presets.find(item => item.id === chatId && item.engine !== 'tavern')
    || presets.find(item => item.engine !== 'tavern')
    || null;
}

/**
 * 某个功能实际用哪套接口：功能单独指定 → 默认副 API → 一套外部接口兜底。
 * 酒馆接口只能被显式选中，不主动借。
 */
export function auxPresetFor(state, feature = '') {
  const presets = apiPresetsOf(state);
  const aux = auxSettings(state);
  const key = auxFeatureKey(feature);
  const ownId = key ? String(aux.features[key] || '') : '';
  const own = presets.find(item => item.id === ownId);
  if (own) return { preset: own, source: 'feature' };
  const picked = presets.find(item => item.id === aux.apiId);
  if (picked) return { preset: picked, source: 'aux' };
  const chat = externalChatFallback(state, presets);
  return { preset: chat, source: chat ? 'chat' : 'none' };
}

/** 不指定功能时的默认副 API。 */
export function auxPreset(state) {
  return auxPresetFor(state, '');
}

/** 给界面用的一句话状态；带 feature 时按这一项自己的设置算。 */
export function auxStatus(state, feature = '') {
  const { preset, source } = auxPresetFor(state, feature);
  if (!preset) return { ready: false, preset: null, source, text: '还没设副 API：去「接口」挑一套，点「设为副 API」' };
  if (preset.engine === 'tavern') {
    return { ready: true, preset, source, text: `借酒馆模型${preset.model ? ` · ${preset.model}` : ''}` };
  }
  const missing = !String(preset.url || '').trim() ? '还缺接口地址' : (!String(preset.key || '').trim() ? '还缺 Key' : '');
  const prefix = source === 'feature' ? `${auxFeatureName(feature)}单独指定` : (source === 'aux' ? '副 API' : '没单独设副 API，暂借外部接口');
  return {
    ready: !missing,
    preset,
    source,
    text: `${prefix} · ${preset.name || '未命名'}${preset.model ? ` · ${preset.model}` : ''}${missing ? ` · ${missing}` : ''}`,
  };
}

/** 调一次副 API；超时就中断，不把请求永远挂着。 */
export async function auxGenerate({ host, preset, system = '', prompt = '', messages = null, timeoutMs = AUX_TIMEOUT_MS, label = '副 API' }) {
  if (!preset) throw new Error('先配一套副 API：接口页选一套，点「设为副 API」');
  const generate = host?.generate;
  if (typeof generate !== 'function') throw new Error('这台手机没接上模型接口，副 API 用不了');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : 0;
  try {
    const result = await generate({
      prompt,
      system,
      messages,
      preset,
      demo: false,
      signal: controller?.signal || null,
      label,
    });
    if (result?.error) throw new Error(result.error);
    const text = String(result?.text || '').trim();
    if (!text) throw new Error('副 API 没有返回内容');
    return text;
  } catch (error) {
    if (controller?.signal?.aborted) throw new Error(`副 API 超时（${Math.round(timeoutMs / 1000)}s 没回）`);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 把聊天记录拼成给总结用的纯文本。 */
export function transcriptOf(messages = [], contactName = 'TA', limit = AUX_INPUT_LIMIT) {
  const lines = [];
  messages.forEach(message => {
    const text = String(message?.text || '').replace(/\s+/g, ' ').trim();
    if (!text) return;
    const who = message.from === 'me' ? '我' : (contactName || 'TA');
    lines.push(`${who}：${text}`);
  });
  const joined = lines.join('\n');
  return joined.length > limit ? joined.slice(-limit) : joined;
}

/** 总结一段聊天；返回纯文本总结。 */
export async function summarizeChat({ host, preset, contactName, messages, timeoutMs = AUX_TIMEOUT_MS }) {
  const transcript = transcriptOf(messages, contactName);
  if (!transcript.trim()) throw new Error('这段聊天还没有能总结的内容');
  const text = await auxGenerate({
    host,
    preset,
    system: SUMMARY_SYSTEM,
    prompt: `联系人是「${contactName || 'TA'}」。下面是聊天记录，按时间顺序：\n\n${transcript}`,
    timeoutMs,
    label: '副 API · 聊天总结',
  });
  return text.slice(0, AUX_OUTPUT_LIMIT).trim();
}

/** 去掉模型爱加的代码块、引号和标签前缀，只留 tag 串。 */
export function cleanPromptTags(raw) {
  let text = String(raw || '');
  text = text.replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '');
  text = text.trim();
  text = text.replace(/^(提示词|画面|prompt|tags?)\s*[:：]\s*/i, '');
  text = text.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '');
  text = text.replace(/\s*\n+\s*/g, ' ');
  text = text.replace(/[，、]/g, ',');
  text = text.replace(/\s*,\s*/g, ', ');
  text = text.replace(/(,\s*)+/g, ', ');
  text = text.replace(/^[,\s]+|[,\s]+$/g, '');
  return text.slice(0, AUX_OUTPUT_LIMIT).trim();
}

/** 中文画面 → NAI tag 串。 */
export async function writePrompt({ host, preset, description, timeoutMs = AUX_TIMEOUT_MS }) {
  const text = String(description || '').trim();
  if (!text) throw new Error('先写一句中文画面，再让副 API 改写成提示词');
  const raw = await auxGenerate({
    host,
    preset,
    system: PROMPT_SYSTEM,
    prompt: text.slice(0, 600),
    timeoutMs,
    label: '副 API · 写绘图提示词',
  });
  const tags = cleanPromptTags(raw);
  if (!tags) throw new Error('副 API 没写出提示词，再试一次');
  return tags;
}

/** 从模型输出里抠出第一个 JSON 对象，容忍代码块和前后废话。 */
export function parseAgentAction(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(text.slice(start, index + 1));
          if (!parsed || typeof parsed !== 'object') return null;
          const tool = String(parsed.tool || parsed.action || '').trim();
          if (!tool) return null;
          const args = parsed.args && typeof parsed.args === 'object' ? parsed.args : (parsed.arguments || {});
          return { tool, args: args && typeof args === 'object' ? args : {} };
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/**
 * 内置助手的一轮：模型决定调工具还是直接回话，最多走 maxSteps 步。
 * runTool(tool, args) 由调用方提供，负责真正去执行并把结果作为字符串返回。
 */
export async function runAgent({
  host,
  preset,
  ask,
  context = '',
  history = [],
  runTool,
  maxSteps = 3,
  timeoutMs = AUX_TIMEOUT_MS,
}) {
  const question = String(ask || '').trim();
  if (!question) throw new Error('先说一句要做什么');
  const messages = [{ role: 'system', content: `${AGENT_SYSTEM}${context ? `\n\n${context}` : ''}` }];
  history.slice(-8).forEach(item => {
    if (!item || !item.text) return;
    messages.push({ role: item.role === 'assistant' ? 'assistant' : 'user', content: String(item.text).slice(0, 1200) });
  });
  messages.push({ role: 'user', content: question });

  const steps = [];
  for (let step = 0; step < maxSteps; step += 1) {
    const raw = await auxGenerate({ host, preset, messages, timeoutMs, label: '副 API · 助手' });
    const action = parseAgentAction(raw);
    if (!action || action.tool === 'reply' || action.tool === 'answer') {
      const text = action?.args?.text || action?.args?.answer || raw;
      return { text: String(text).trim().slice(0, 1200), steps };
    }
    let result = '';
    try {
      result = String(await runTool(action.tool, action.args || {}) ?? '');
    } catch (error) {
      result = `失败：${error?.message || error}`;
    }
    steps.push({ tool: action.tool, args: action.args || {}, result: result.slice(0, 400) });
    messages.push({ role: 'assistant', content: raw });
    messages.push({
      role: 'user',
      content: `工具 ${action.tool} 返回：${result.slice(0, 2000)}\n继续：还要调工具就再输出一个 JSON，不用了就输出 {"tool":"reply","args":{"text":"..."}}`,
    });
  }
  const last = steps[steps.length - 1];
  return {
    text: last ? `做完了，最后一步是「${last.tool}」：${last.result}` : '没想出下一步，换个说法再试',
    steps,
  };
}
