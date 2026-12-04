/**
 * meme-phone · 副 API 选择器
 *
 * 三个功能（总结 / 写提示词 / 助手）各自可以指定一套接口，默认都跟「默认副 API」。
 * 点哪一行就弹这个选择器，选完立刻写存档；调用方可以传 onDone 决定要不要重跑。
 */

import { icon } from '../icons.js';
import { esc } from '../shell.js';
import {
  apiPresetsOf, auxSettings, auxPresetFor, auxStatus,
  auxFeatureKey, auxFeatureName, AUX_FEATURES,
} from '../side-api.js';

const FEATURE_ICONS = { summary: 'book', prompt: 'brush', agent: 'spark' };

/** 这一项现在实际用谁，给界面显示一行字。 */
export function auxPickLabel(state, feature = '') {
  const { preset, source } = auxPresetFor(state, feature);
  if (!preset) return '还没配';
  const name = preset.name || '未命名';
  if (source === 'feature') return name;
  if (source === 'aux') return `跟随默认 · ${name}`;
  return `暂借 · ${name}`;
}

function presetNote(preset) {
  if (preset.engine === 'tavern') return '酒馆自己的模型';
  const bits = [preset.model, preset.url].map(item => String(item || '').trim()).filter(Boolean);
  return bits.join(' · ') || '外部接口';
}

function openPicker(ctx, { title, currentId, onPick }) {
  const presets = apiPresetsOf(ctx.state);
  const now = String(currentId || '');
  const mark = id => (now === id ? ' · 当前' : '');
  const items = [
    {
      label: '跟随默认副 API',
      value: '',
      icon: 'spark',
      note: (() => {
        const { preset } = auxPresetFor(ctx.state, '');
        return (preset ? `默认：${preset.name || '未命名'}` : '还没设默认副 API') + mark('');
      })(),
    },
    ...presets.map(preset => ({
      label: preset.name || '未命名',
      value: preset.id,
      icon: preset.engine === 'tavern' ? 'chat' : 'code',
      note: presetNote(preset) + mark(preset.id),
    })),
  ];
  ctx.openSheet({
    title,
    items,
    onPick: value => {
      onPick(String(value || ''));
    },
  });
}

/** 默认副 API 的选择器。 */
export function openAuxDefaultPicker(ctx, onDone) {
  const aux = auxSettings(ctx.state);
  openPicker(ctx, {
    title: '默认副 API 用哪套？',
    currentId: aux.apiId,
    onPick: value => {
      aux.apiId = value;
      ctx.save();
      if (typeof onDone === 'function') onDone(value);
      else ctx.rerender();
      ctx.toast(value ? `默认副 API 换成「${auxPickLabel(ctx.state, '')}」` : '默认副 API 已清空，暂借外部接口');
    },
  });
}

/** 单个功能的选择器：总结 / 写提示词 / 助手。 */
export function openAuxPicker(ctx, feature, onDone) {
  const key = auxFeatureKey(feature);
  if (!key) return false;
  const aux = auxSettings(ctx.state);
  openPicker(ctx, {
    title: `${auxFeatureName(key)}用哪套接口？`,
    currentId: aux.features[key],
    onPick: value => {
      aux.features[key] = value;
      ctx.save();
      if (typeof onDone === 'function') onDone(value);
      else ctx.rerender();
      const status = auxStatus(ctx.state, key);
      ctx.toast(`${auxFeatureName(key)}改用「${status.preset?.name || '未命名'}」`);
    },
  });
  return true;
}

export function auxFeatureRowsHtml(state, act = 'aux-feature') {
  return AUX_FEATURES.map(item => `
    <button class="mp-row" data-act="${act}" data-key="${item.key}" type="button">
      ${icon(FEATURE_ICONS[item.key] || 'spark')}
      <span class="mp-row-main">
        <span class="mp-row-name">${esc(item.name)}</span>
        <span class="mp-row-sub">${esc(auxPickLabel(state, item.key))}</span>
      </span>
      ${icon('chevron')}
    </button>`).join('');
}

export function auxDefaultRowHtml(state) {
  const { preset } = auxPresetFor(state, '');
  return `
    <button class="mp-row" data-act="aux-default" type="button">
      ${icon('code')}
      <span class="mp-row-main">
        <span class="mp-row-name">默认副 API</span>
        <span class="mp-row-sub">${esc(preset ? (preset.name || '未命名') : '还没设')}</span>
      </span>
      ${icon('chevron')}
    </button>`;
}
