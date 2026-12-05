/**
 * meme-phone · 图标
 * 统一 24×24 视窗、1.6 描边；只描述形状，颜色由外面的 CSS 给。
 */

const P = {
  chat: '<path d="M4 11.5c0-3.6 3.6-6.5 8-6.5s8 2.9 8 6.5-3.6 6.5-8 6.5c-1 0-2-.1-2.9-.4"/><path d="M4 11.5c0 1.3.6 2.5 1.6 3.5L5 19l3.6-1.4"/>',
  'chat-world': '<path d="M4 11c0-3.3 3.3-6 7.4-6 4.1 0 7.4 2.7 7.4 6s-3.3 6-7.4 6c-.9 0-1.8-.1-2.6-.4"/><path d="M4 11c0 1.2.5 2.3 1.4 3.2L4.8 17.6l3.2-1.2"/><path d="M17.2 5.2a2.6 2.6 0 1 0 1.6 4.6 3 3 0 0 1-1.6-4.6z"/>',
  contacts: '<circle cx="9" cy="9" r="3.2"/><path d="M3.6 18.4c.5-2.7 2.7-4.3 5.4-4.3s4.9 1.6 5.4 4.3"/><circle cx="17" cy="10" r="2.3"/><path d="M16 14.6c2.4 0 4.2 1.3 4.6 3.6"/>',
  phone: '<rect x="7" y="3.2" width="10" height="17.6" rx="3"/><path d="M10.4 18.2h3.2"/><path d="M10.2 6.2h3.6"/>',
  diary: '<path d="M5.5 4.5h9.5a2.5 2.5 0 0 1 2.5 2.5v12.5H8a2.5 2.5 0 0 1-2.5-2.5z"/><path d="M8.5 4.5v15"/><path d="M11.4 9h3.6M11.4 12.6h3.6"/>',
  settings: '<circle cx="12" cy="12" r="2.9"/><path d="M12 3.8v2.2M12 18v2.2M4.6 12H3M21 12h-1.6M6.9 6.9l1.5 1.5M15.6 15.6l1.5 1.5M17.1 6.9l-1.5 1.5M8.4 15.6l-1.5 1.5"/>',
  theater: '<path d="M4 8.4h16v9.2a1.6 1.6 0 0 1-1.6 1.6H5.6A1.6 1.6 0 0 1 4 17.6z"/><path d="M4.6 5.2h14.8l-1 3.2H5.6z"/><path d="M8.6 12.6h2M13.4 12.6h2"/>',
  parallel: '<path d="M4.6 8.4h11.2"/><path d="M13 5.6 16.2 8.4 13 11.2"/><path d="M4.6 15.6h11.2"/><path d="M13 12.8 16.2 15.6 13 18.4"/>',
  bookmark: '<path d="M7 4.6h10A1.4 1.4 0 0 1 18.4 6v13.4l-6.4-3.7-6.4 3.7V6A1.4 1.4 0 0 1 7 4.6z"/>',
  smile: '<circle cx="12" cy="12" r="7.8"/><path d="M9.2 14.6c.7.9 1.7 1.4 2.8 1.4s2.1-.5 2.8-1.4"/><circle cx="9.4" cy="10.2" r=".8"/><circle cx="14.6" cy="10.2" r=".8"/>',
  plan: '<rect x="4.4" y="4.6" width="15.2" height="15" rx="3"/><path d="M8 9.4l1.6 1.6 2.6-2.6M8 15l1.6 1.6 2.6-2.6"/><path d="M14.6 9.8h2.4M14.6 15.4h2.4"/>',
  brush: '<path d="M15.6 4.6 19.4 8.4 9.6 18.2l-3.8 1.2 1.2-3.8z"/><path d="M13.4 6.8 17.2 10.6"/>',
  edit: '<path d="M14.8 5.4 18.6 9.2 8.8 19 5 20.2 6.2 16.4z"/><path d="M12.6 7.6 16.4 11.4"/>',
  help: '<circle cx="12" cy="12" r="7.8"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.7.5-1.2 1-1.2 1.9"/><circle cx="12" cy="16.4" r=".8"/>',
  back: '<path d="M14.6 5.4 7.8 12l6.8 6.6"/>',
  home: '<path d="M4.6 11.2 12 4.8l7.4 6.4"/><path d="M6.8 10.4v8.4h10.4v-8.4"/><path d="M9.8 18.8v-4.2h4.4v4.2"/>',
  chevron: '<path d="M6.6 9.4 12 14.6 17.4 9.4"/>',
  close: '<path d="M6.4 6.4 17.6 17.6M17.6 6.4 6.4 17.6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.6"/>',
  plus: '<path d="M12 5.4v13.2M5.4 12h13.2"/>',
  send: '<path d="M5 12 19.4 5.6 13.6 19.4l-2.8-5.6z"/>',
  transfer: '<path d="M4.6 8.4h14.8"/><path d="M16.2 5.2 19.4 8.4 16.2 11.6"/><path d="M19.4 15.6H4.6"/><path d="M7.8 12.4 4.6 15.6 7.8 18.8"/>',
  wallet: '<rect x="4.4" y="6.4" width="15.2" height="11.6" rx="2.6"/><path d="M4.6 9.4h14.8"/><circle cx="16.6" cy="13.8" r="1.1"/>',
  spark: '<path d="M12 4.4l1.7 4.6 4.6 1.7-4.6 1.7L12 17l-1.7-4.6-4.6-1.7 4.6-1.7z"/><path d="M17.8 15.4l.9 2 2 .9-2 .9-.9 2-.9-2-2-.9 2-.9z"/>',
  search: '<circle cx="11" cy="11" r="5.6"/><path d="M15.2 15.2 19 19"/>',
  more: '<circle cx="6.2" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="17.8" cy="12" r="1"/>',
  copy: '<rect x="8.4" y="8.4" width="11" height="11" rx="2.4"/><path d="M15.6 8.4V6.6a2 2 0 0 0-2-2H6.6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h1.8"/>',
  reply: '<path d="M8.6 6.4 4.6 10.4l4 4"/><path d="M4.6 10.4h8.2c3.6 0 5.6 2.2 5.6 5.4v1.8"/>',
  forward: '<path d="M12.8 4.8 19.8 11.2l-7 6.4"/><path d="M19.8 11.2H9c-2.6 0-4.4 1.9-4.4 4.6"/>',
  refresh: '<path d="M18.4 9.6A6.6 6.6 0 0 0 6 7.4"/><path d="M18.6 4.6v5h-5"/><path d="M5.6 14.4A6.6 6.6 0 0 0 18 16.6"/><path d="M5.4 19.4v-5h5"/>',
  trash: '<path d="M5.6 7.4h12.8"/><path d="M9.4 7.4V5.6h5.2v1.8"/><path d="M7.2 7.4l.8 10.4a1.4 1.4 0 0 0 1.4 1.3h5.2a1.4 1.4 0 0 0 1.4-1.3l.8-10.4"/>',
  heart: '<path d="M12 19.4c-4.6-3-7-5.4-7-8.4a3.7 3.7 0 0 1 6.6-2.2l.4.5.4-.5A3.7 3.7 0 0 1 19 11c0 3-2.4 5.4-7 8.4z"/>',
  clock: '<circle cx="12" cy="12" r="7.6"/><path d="M12 8.2V12l2.8 1.8"/>',
  moon: '<path d="M15.4 4.8a7.6 7.6 0 1 0 3.8 10.6A7.9 7.9 0 0 1 15.4 4.8z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 3.4v1.8M12 18.8v1.8M3.4 12h1.8M18.8 12h1.8M6 6l1.3 1.3M16.7 16.7 18 18M18 6l-1.3 1.3M7.3 16.7 6 18"/>',
  image: '<rect x="4.4" y="5.4" width="15.2" height="13.2" rx="2.6"/><circle cx="9.2" cy="10" r="1.3"/><path d="M5 16.4l4.2-3.8 3.4 2.8 3-2.4 3.6 3"/>',
  pin: '<path d="M12 4.8a4.8 4.8 0 0 1 4.8 4.8c0 3.4-4.8 9.6-4.8 9.6S7.2 13 7.2 9.6A4.8 4.8 0 0 1 12 4.8z"/><circle cx="12" cy="9.4" r="1.6"/>',
  bell: '<path d="M8 10a4 4 0 0 1 8 0c0 3 .8 4.4 1.6 5.2H6.4c.8-.8 1.6-2.2 1.6-5.2z"/><path d="M10.2 18a2 2 0 0 0 3.6 0"/>',
  code: '<path d="M9 6.6 4.4 12 9 17.4M15 6.6l4.6 5.4-4.6 5.4"/>',
  book: '<path d="M4.6 5.8c2.6-.9 5.2-.9 7.4.7 2.2-1.6 4.8-1.6 7.4-.7v12.3c-2.6-.9-5.2-.9-7.4.7-2.2-1.6-4.8-1.6-7.4-.7z"/><path d="M12 6.5v12.3"/>',
  music: '<path d="M9.4 17.4V7.2l8-1.5v10.4"/><circle cx="6.8" cy="17.6" r="2.6"/><circle cx="14.8" cy="16.1" r="2.6"/>',
  play: '<path d="M8.4 5.8 18 12l-9.6 6.2z"/>',
  pause: '<path d="M9 6.4v11.2M15 6.4v11.2"/>',
  next: '<path d="M7 5.8 15.2 12 7 18.2z"/><path d="M18 5.6v12.8"/>',
  download: '<path d="M12 4.8v9.8"/><path d="M8.2 10.8 12 14.6l3.8-3.8"/><path d="M5.4 18.4h13.2"/>',
  upload: '<path d="M12 19.2V9.4"/><path d="M8.2 13.2 12 9.4l3.8 3.8"/><path d="M5.4 5.6h13.2"/>',
  grip: '<circle cx="9" cy="7" r=".9"/><circle cx="15" cy="7" r=".9"/><circle cx="9" cy="12" r=".9"/><circle cx="15" cy="12" r=".9"/><circle cx="9" cy="17" r=".9"/><circle cx="15" cy="17" r=".9"/>',
  eye: '<path d="M3.4 12c2-3.4 5-5.2 8.6-5.2S18.6 8.6 20.6 12c-2 3.4-5 5.2-8.6 5.2S5.4 15.4 3.4 12z"/><circle cx="12" cy="12" r="2.4"/>',
  'eye-off': '<path d="M4.2 9.4C3.6 10.2 3.4 10.9 3.4 12c2 3.4 5 5.2 8.6 5.2 1.5 0 2.9-.3 4.1-.8"/><path d="M9.8 6.9c.7-.1 1.4-.1 2.2-.1 3.6 0 6.6 1.8 8.6 5.2-.5.9-1.2 1.7-1.9 2.4"/><path d="M4.4 4.4 19.6 19.6"/>',
  game: '<path d="M7 8.5h10a3 3 0 0 1 3 3v1.1a3 3 0 0 1-5.1 2.1L13 13.6h-2l-1.9 1.1a3 3 0 0 1-5.1-2.1v-1.1a3 3 0 0 1 3-3z"/><path d="M9.3 10.6v2.4M8.1 11.8h2.4"/><circle cx="15" cy="11" r=".7"/><circle cx="16.6" cy="12.6" r=".7"/>',
};

export function icon(name, className = '') {
  const body = P[name] || P.help;
  return `<svg class="mp-i ${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/** 桌面图标配色：同族渐变，不用高饱和色块。 */
export const TINT = {
  chat: ['#bcd4f6', '#8fb9f2'],
  worldchat: ['#d9cdf2', '#a992e8'],
  contacts: ['#cfc2f7', '#a892ee'],
  diary: ['#f8cfdf', '#f2a0c2'],
  settings: ['#cfd2e6', '#a8aed0'],
  theater: ['#e2ccf6', '#bf9cec'],
  parallel: ['#d6e2f7', '#9dbaf0'],
  bookmark: ['#f4c8e6', '#e79fce'],
  smile: ['#fbd0c4', '#f39f92'],
  plan: ['#bfe9d6', '#7fd2bc'],
  brush: ['#c3d6f2', '#8fb3e8'],
  help: ['#d7d2e6', '#a9a2c4'],
  extras: ['#e2ccf6', '#bf9cec'],
  emoji: ['#fbd0c4', '#f39f92'],
  plans: ['#bfe9d6', '#7fd2bc'],
  image: ['#c9e2f5', '#93c6ec'],
  code: ['#d3cdf0', '#aea3e6'],
  book: ['#d9cdf2', '#a992e8'],
  draw: ['#c9e2f5', '#93c6ec'],
  api: ['#d3cdf0', '#aea3e6'],
  dress: ['#c3d6f2', '#8fb3e8'],
  music: ['#e4c9f4', '#bd9bea'],
  reply: ['#d8d0fa', '#b7a7f1'],
  games: ['#fbd9c2', '#f4a98a'],
};

/** 可换的图标图形：不把内部路径暴露给页面，只给名字列表。 */
export const ICON_NAMES = Object.keys(P);

export const ICON_LABELS = {
  chat: '聊天气泡', contacts: '联系人', phone: '手机', diary: '日记本', settings: '齿轮',
  theater: '小剧场', parallel: '平行时空', bookmark: '书签', smile: '笑脸', plan: '清单',
  brush: '画笔', help: '问号', back: '左箭头', home: '房子',
  chevron: '下箭头', close: '关闭', plus: '加号', send: '纸飞机', stop: '停止',
  spark: '星光', search: '放大镜', more: '更多', copy: '复制',
  reply: '回覆', refresh: '刷新', trash: '垃圾桶', heart: '心',
  clock: '时钟', moon: '月亮', sun: '太阳', image: '图片',
  pin: '定位', bell: '铃铛', code: '代码', book: '书本',
  music: '音符', play: '播放', pause: '暂停', next: '下一首',
  download: '下载', upload: '上传', grip: '拖动排序',
  eye: '小眼睛', 'eye-off': '闭眼', game: '手柄',
};

/** 桌面与 Dock 上所有可换图标的 App。 */
export const APP_ICON_TARGETS = [
  { id: 'chat', name: '聊天', icon: 'chat' },
  { id: 'contacts', name: '通讯录', icon: 'contacts' },
  { id: 'diary', name: '日记', icon: 'diary' },
  { id: 'settings', name: '设置', icon: 'settings' },
  { id: 'extras', name: '小剧场', icon: 'theater' },
  { id: 'parallel', name: '平行时空', icon: 'parallel' },
  { id: 'music', name: '音乐', icon: 'music' },
  { id: 'draw', name: '绘图', icon: 'image' },
  { id: 'plans', name: '计划', icon: 'plan' },
  { id: 'dress', name: '装扮', icon: 'brush' },
  { id: 'presets', name: '预设', icon: 'reply' },
  { id: 'api', name: '接口', icon: 'code' },
  { id: 'games', name: '游戏', icon: 'game' },
];

