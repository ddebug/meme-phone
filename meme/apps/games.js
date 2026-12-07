/**
 * meme-phone · 小游戏合集
 *
 * 一个桌面入口「游戏」，进去是三选一菜单：消消乐、2048、数独。
 * 状态只留在模块闭包里，不写进存档；刷新手机后重新开局。
 * 交互全部走 shell 的 data-act 委托，handle 消费后 ctx.rerender() 重绘。
 */

import { icon } from '../icons.js';
import { esc } from '../shell.js';

/* ------------------------------------------------------------ 通用工具 */

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const G = {
  match: { board: null, score: 0, best: 0, selected: null, busy: false },
  g2048: { grid: null, score: 0, best: 0, over: false, won: false },
  sudoku: { solution: null, current: null, givens: null, selected: null },
};

/* ============================================================ 消消乐 */

const MATCH_ROWS = 8;
const MATCH_COLS = 8;
const MATCH_COLORS = 6;

function matchRand() { return Math.floor(Math.random() * MATCH_COLORS); }

function matchBuild() {
  const m = G.match;
  do {
    m.board = Array.from({ length: MATCH_ROWS }, () => Array.from({ length: MATCH_COLS }, matchRand));
  } while (matchFind().size > 0);
}

function matchFind() {
  const mark = new Set();
  const board = G.match.board;
  for (let r = 0; r < MATCH_ROWS; r++) {
    let run = 1;
    for (let c = 1; c <= MATCH_COLS; c++) {
      if (c < MATCH_COLS && board[r][c] === board[r][c - 1]) run++;
      else {
        if (run >= 3) for (let k = c - run; k < c; k++) mark.add(`${r},${k}`);
        run = 1;
      }
    }
  }
  for (let c = 0; c < MATCH_COLS; c++) {
    let run = 1;
    for (let r = 1; r <= MATCH_ROWS; r++) {
      if (r < MATCH_ROWS && board[r][c] === board[r - 1][c]) run++;
      else {
        if (run >= 3) for (let k = r - run; k < r; k++) mark.add(`${k},${c}`);
        run = 1;
      }
    }
  }
  return mark;
}

/** 塌陷补位：返回每颗「真正移动过」的宝石落了几行，没动的和原地不动的不进表。 */
function matchDrop() {
  const board = G.match.board;
  const falls = new Map();
  for (let c = 0; c < MATCH_COLS; c++) {
    const entries = [];
    for (let r = MATCH_ROWS - 1; r >= 0; r--) {
      if (board[r][c] !== -1) entries.push({ v: board[r][c], from: r });
    }
    const missing = MATCH_ROWS - entries.length;
    for (let k = 0; k < missing; k++) entries.push({ v: matchRand(), from: -1 });
    // entries[0] 落在最底行；新宝石按从下往上的顺序从盘面上方 -1、-2…… 排进去
    let stack = 0;
    for (let i = 0; i < entries.length; i++) {
      const row = MATCH_ROWS - 1 - i;
      if (entries[i].from < 0) {
        stack += 1;
        entries[i].from = -stack;
      }
      board[row][c] = entries[i].v;
      const fall = row - entries[i].from;
      if (fall > 0) falls.set(`${row},${c}`, fall);
    }
  }
  return falls;
}

function matchSwap(a, b) {
  const board = G.match.board;
  const t = board[a.r][a.c];
  board[a.r][a.c] = board[b.r][b.c];
  board[b.r][b.c] = t;
}

/** 按滑动方向取相邻格；越界返回 null。 */
function matchNeighbor(r, c, dir) {
  const step = { up: [-1, 0], down: [1, 0], left: [0, -1], right: [0, 1] }[dir];
  if (!step) return null;
  const nr = r + step[0];
  const nc = c + step[1];
  if (nr < 0 || nr >= MATCH_ROWS || nc < 0 || nc >= MATCH_COLS) return null;
  return { r: nr, c: nc };
}

/* 动效节奏：交换 130ms → 消除 170ms → 下落 210ms，一轮连锁约 0.5s */
const MATCH_T = { swap: 130, pop: 170, drop: 270, bad: 180 };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** 连锁消除，带「炸开 → 下落」两段动画；每轮都先把分数写进状态再重绘。 */
async function matchCascadeAnimated(ctx) {
  const m = G.match;
  for (;;) {
    const mark = matchFind();
    if (mark.size === 0) break;

    const gained = mark.size * 10;
    m.score += gained;
    if (m.score > m.best) m.best = m.score;
    m.gain = gained;
    m.anim = { type: 'pop', set: mark };
    ctx.rerender();
    await sleep(MATCH_T.pop);

    mark.forEach(key => {
      const [r, c] = key.split(',').map(Number);
      m.board[r][c] = -1;
    });
    const falls = matchDrop();
    m.anim = { type: 'drop', falls };
    m.gain = 0;
    ctx.rerender();
    await sleep(MATCH_T.drop);
  }
  m.anim = null;
  ctx.rerender();
}

async function matchPick(ctx, r, c) {
  const m = G.match;
  if (m.busy) return;
  const cur = { r, c };

  if (!m.selected) {
    m.selected = cur;
    ctx.rerender();
    return;
  }
  if (m.selected.r === r && m.selected.c === c) {
    m.selected = null;
    ctx.rerender();
    return;
  }
  const adjacent = Math.abs(m.selected.r - r) + Math.abs(m.selected.c - c) === 1;
  if (!adjacent) {
    m.selected = cur;
    ctx.rerender();
    return;
  }

  const a = m.selected, b = cur;
  m.selected = null;
  m.busy = true;

  // 先让两颗宝石滑到对方位置，再真正换值重绘，视觉上是连续的
  m.anim = { type: 'swap', a, b, dr: b.r - a.r, dc: b.c - a.c };
  ctx.rerender();
  await sleep(MATCH_T.swap);

  matchSwap(a, b);
  if (matchFind().size === 0) {
    matchSwap(a, b); // 无效交换换回，并抖一下
    m.anim = { type: 'bad', a, b };
    ctx.rerender();
    await sleep(MATCH_T.bad);
    m.anim = null;
    m.busy = false;
    ctx.rerender();
    return;
  }

  m.anim = null;
  await matchCascadeAnimated(ctx);
  m.busy = false;
  ctx.rerender();
}

/** 滑动交换：从按下的那颗往滑动方向找邻格，等价于点选这两颗。 */
async function matchSwipe(ctx, r, c, dir) {
  const m = G.match;
  if (m.busy) return;
  const to = matchNeighbor(r, c, dir);
  if (!to) return;
  m.selected = null;
  await matchPick(ctx, r, c);
  await matchPick(ctx, to.r, to.c);
}

function matchReset() {
  const m = G.match;
  m.score = 0; m.selected = null; m.busy = false;
  m.anim = null; m.gain = 0;
  matchBuild();
}

function matchRender(ctx) {
  const m = G.match;
  if (!m.board) matchReset();
  const anim = m.anim;
  const cells = [];
  for (let r = 0; r < MATCH_ROWS; r++) {
    for (let c = 0; c < MATCH_COLS; c++) {
      const v = m.board[r][c];
      const sel = m.selected && m.selected.r === r && m.selected.c === c;
      let cls = '';
      let style = `--row:${r};--col:${c}`;
      if (anim?.type === 'swap') {
        if (anim.a.r === r && anim.a.c === c) {
          cls = ' is-swap'; style += `;--sx:${anim.dc};--sy:${anim.dr}`;
        } else if (anim.b.r === r && anim.b.c === c) {
          cls = ' is-swap'; style += `;--sx:${-anim.dc};--sy:${-anim.dr}`;
        }
      } else if (anim?.type === 'pop' && anim.set.has(`${r},${c}`)) {
        cls = ' is-pop';
      } else if (anim?.type === 'drop') {
        // 只让真正挪了位置的格子播落子动画，剩下的原地不动，否则整盘会一起闪一下
        const fall = anim.falls ? anim.falls.get(`${r},${c}`) : 0;
        if (fall) {
          cls = ' is-drop';
          style += `;--fall:${fall}`;
        }
      } else if (anim?.type === 'bad' && ((anim.a.r === r && anim.a.c === c) || (anim.b.r === r && anim.b.c === c))) {
        cls = ' is-bad';
      }
      cells.push(`
        <button class="mp-gm-cell mp-gm-g${v}${sel ? ' is-sel' : ''}${cls}" style="${style}"
          data-act="gm-pick" data-swipe="gm-swipe" data-r="${r}" data-c="${c}" type="button" aria-label="宝石 ${r + 1}-${c + 1}"></button>`);
    }
  }
  return `
    <div class="mp-nav">
      <button class="mp-back" data-act="back" type="button">${icon('back')}<span>游戏</span></button>
      <span style="flex:1"></span>
    </div>
    <div class="mp-page-body">
      <div class="mp-gm-stat-row">
        <span class="mp-gm-pill">得分<b class="${m.gain ? 'is-bump' : ''}">${m.score}</b></span>
        <span class="mp-gm-pill">最高<b>${m.best}</b></span>
        <button class="mp-mini-btn" data-act="gm-match-reset" type="button">重开</button>
      </div>
      <div class="mp-gm-board" style="grid-template-columns:repeat(${MATCH_COLS},1fr)">${cells.join('')}</div>
      <p class="mp-gm-tip">按住宝石朝相邻格滑动即可交换，也可以点两颗相邻的宝石；三连及以上消除。</p>
      <div class="mp-gm-note"><b>计分</b>每消除一颗宝石 10 分，连锁继续累加；无效交换不扣分。</div>
    </div>`;
}

function matchHandle(ctx, act, data) {
  if (act === 'gm-pick') {
    void matchPick(ctx, Number(data.r), Number(data.c));
    return true;
  }
  if (act === 'gm-swipe') {
    void matchSwipe(ctx, Number(data.r), Number(data.c), String(data.dir || ''));
    return true;
  }
  if (act === 'gm-match-reset') {
    matchReset();
    ctx.rerender();
    return true;
  }
  return false;
}

/* ============================================================ 2048 */

const T2048_N = 4;

function t2048Empty() { return Array.from({ length: T2048_N }, () => Array(T2048_N).fill(0)); }

function t2048AddRandom() {
  const g = G.g2048;
  const spots = [];
  for (let r = 0; r < T2048_N; r++) for (let c = 0; c < T2048_N; c++) {
    if (g.grid[r][c] === 0) spots.push([r, c]);
  }
  if (!spots.length) return;
  const [r, c] = spots[Math.floor(Math.random() * spots.length)];
  g.grid[r][c] = Math.random() < 0.9 ? 2 : 4;
}

function t2048Slide(line) {
  const v = line.filter(x => x !== 0);
  const out = [];
  let gained = 0;
  for (let i = 0; i < v.length; i++) {
    if (i + 1 < v.length && v[i] === v[i + 1]) {
      const m = v[i] * 2;
      out.push(m); gained += m;
      if (m === 2048) G.g2048.won = true;
      i++;
    } else {
      out.push(v[i]);
    }
  }
  while (out.length < T2048_N) out.push(0);
  return { out, gained };
}

function t2048Move(dir) {
  const g = G.g2048;
  let changed = false;
  let gained = 0;
  const next = t2048Empty();
  for (let i = 0; i < T2048_N; i++) {
    let line = [];
    for (let j = 0; j < T2048_N; j++) {
      const r = (dir === 'up' || dir === 'down') ? j : i;
      const c = (dir === 'left' || dir === 'right') ? j : i;
      line.push(g.grid[r][c]);
    }
    if (dir === 'right' || dir === 'down') line = line.reverse();
    const res = t2048Slide(line);
    gained += res.gained;
    let out = res.out;
    if (dir === 'right' || dir === 'down') out = out.reverse();
    for (let j = 0; j < T2048_N; j++) {
      const r = (dir === 'up' || dir === 'down') ? j : i;
      const c = (dir === 'left' || dir === 'right') ? j : i;
      next[r][c] = out[j];
    }
  }
  for (let r = 0; r < T2048_N; r++) for (let c = 0; c < T2048_N; c++) {
    if (g.grid[r][c] !== next[r][c]) changed = true;
  }
  if (!changed) return;
  g.grid = next;
  g.score += gained;
  if (g.score > g.best) g.best = g.score;
  t2048AddRandom();
  if (!t2048CanMove()) g.over = true;
}

function t2048CanMove() {
  const g = G.g2048;
  for (let r = 0; r < T2048_N; r++) for (let c = 0; c < T2048_N; c++) {
    if (g.grid[r][c] === 0) return true;
    if (c + 1 < T2048_N && g.grid[r][c] === g.grid[r][c + 1]) return true;
    if (r + 1 < T2048_N && g.grid[r][c] === g.grid[r + 1][c]) return true;
  }
  return false;
}

function t2048Reset() {
  const g = G.g2048;
  g.grid = t2048Empty(); g.score = 0; g.over = false; g.won = false;
  t2048AddRandom(); t2048AddRandom();
}

function t2048Render(ctx) {
  const g = G.g2048;
  if (!g.grid) t2048Reset();
  const tiles = [];
  for (let r = 0; r < T2048_N; r++) for (let c = 0; c < T2048_N; c++) {
    const v = g.grid[r][c];
    const cls = v > 2048 ? 'big' : v ? `v${v}` : '';
    tiles.push(`<div class="mp-gm-t2048 ${cls}">${v || ''}</div>`);
  }
  const msg = g.over ? '无路可走，点重开再来一局' : g.won ? '凑出 2048 了，还能继续' : '';
  return `
    <div class="mp-nav">
      <button class="mp-back" data-act="back" type="button">${icon('back')}<span>游戏</span></button>
      <span style="flex:1"></span>
    </div>
    <div class="mp-page-body">
      <div class="mp-gm-stat-row">
        <span class="mp-gm-pill">得分<b>${g.score}</b></span>
        <span class="mp-gm-pill">最高<b>${g.best}</b></span>
        <button class="mp-mini-btn" data-act="gm-2048-reset" type="button">新游戏</button>
      </div>
      <div class="mp-gm-t2048-board">${tiles.join('')}</div>
      ${msg ? `<p class="mp-gm-msg">${esc(msg)}</p>` : ''}
      <div class="mp-gm-dpad">
        <button class="mp-gm-dir-btn mp-gm-up" data-act="gm-2048-move" data-dir="up" type="button" aria-label="上">${icon('chevron')}</button>
        <button class="mp-gm-dir-btn mp-gm-left" data-act="gm-2048-move" data-dir="left" type="button" aria-label="左">${icon('chevron')}</button>
        <span class="mp-gm-dir-core" aria-hidden="true">2048</span>
        <button class="mp-gm-dir-btn mp-gm-right" data-act="gm-2048-move" data-dir="right" type="button" aria-label="右">${icon('chevron')}</button>
        <button class="mp-gm-dir-btn mp-gm-down" data-act="gm-2048-move" data-dir="down" type="button" aria-label="下">${icon('chevron')}</button>
      </div>
      <p class="mp-gm-tip">点方向按钮合并相同数字，凑出 2048。</p>
    </div>`;
}

function t2048Handle(ctx, act, data) {
  if (act === 'gm-2048-move') {
    if (!G.g2048.over) t2048Move(String(data.dir || ''));
    ctx.rerender();
    return true;
  }
  if (act === 'gm-2048-reset') {
    t2048Reset();
    ctx.rerender();
    return true;
  }
  return false;
}

/* ============================================================ 数独 */

function sdIsValid(b, r, c, n) {
  for (let i = 0; i < 9; i++) {
    if (b[r][i] === n || b[i][c] === n) return false;
  }
  const br = Math.floor(r / 3) * 3, bc = Math.floor(c / 3) * 3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    if (b[br + i][bc + j] === n) return false;
  }
  return true;
}

function sdFill(b) {
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    if (b[r][c] === 0) {
      for (const n of shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9])) {
        if (sdIsValid(b, r, c, n)) {
          b[r][c] = n;
          if (sdFill(b)) return true;
          b[r][c] = 0;
        }
      }
      return false;
    }
  }
  return true;
}

function sdGenerate() {
  const s = G.sudoku;
  s.solution = Array.from({ length: 9 }, () => Array(9).fill(0));
  sdFill(s.solution);
  const puzzle = s.solution.map(row => row.slice());
  const holes = shuffle([...Array(81).keys()]).slice(0, 42);
  holes.forEach(k => { puzzle[Math.floor(k / 9)][k % 9] = 0; });
  s.current = puzzle.map(row => row.slice());
  s.givens = puzzle.map(row => row.map(v => v !== 0));
  s.selected = null;
}

function sdConflicts() {
  const s = G.sudoku;
  const err = new Set();
  const check = cells => {
    const seen = {};
    cells.forEach(([r, c]) => {
      const v = s.current[r][c];
      if (!v) return;
      (seen[v] = seen[v] || []).push(`${r},${c}`);
    });
    Object.values(seen).forEach(list => {
      if (list.length > 1) list.forEach(k => err.add(k));
    });
  };
  for (let r = 0; r < 9; r++) check([...Array(9).keys()].map(c => [r, c]));
  for (let c = 0; c < 9; c++) check([...Array(9).keys()].map(r => [r, c]));
  for (let br = 0; br < 3; br++) for (let bc = 0; bc < 3; bc++) {
    const cells = [];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) cells.push([br * 3 + i, bc * 3 + j]);
    check(cells);
  }
  return err;
}

function sdFilled() {
  const s = G.sudoku;
  let n = 0;
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (s.current[r][c] !== 0) n++;
  return n;
}

function sdSolved() {
  const s = G.sudoku;
  if (sdFilled() < 81) return false;
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    if (s.current[r][c] !== s.solution[r][c]) return false;
  }
  return true;
}

function sdRender(ctx) {
  const s = G.sudoku;
  if (!s.solution) sdGenerate();
  const err = sdConflicts();
  const cells = [];
  for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
    const v = s.current[r][c];
    let cls = 'mp-gm-sd';
    if (s.givens[r][c]) cls += ' is-given';
    else if (v) cls += ' is-user';
    if (err.has(`${r},${c}`)) cls += ' is-err';
    if (s.selected && s.selected.r === r && s.selected.c === c) cls += ' is-sel';
    if (c % 3 === 2 && c !== 8) cls += ' bd-r';
    if (r % 3 === 2 && r !== 8) cls += ' bd-b';
    cells.push(`<button class="${cls}" data-act="gm-sd-sel" data-r="${r}" data-c="${c}" type="button">${v || ''}</button>`);
  }
  const progress = sdSolved() ? '✅ 已完成' : `${sdFilled()}/81`;
  const keys = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n =>
    `<button class="mp-gm-key" data-act="gm-sd-num" data-n="${n}" type="button">${n}</button>`).join('');
  return `
    <div class="mp-nav">
      <button class="mp-back" data-act="back" type="button">${icon('back')}<span>游戏</span></button>
      <span style="flex:1"></span>
    </div>
    <div class="mp-page-body">
      <div class="mp-gm-stat-row">
        <span class="mp-gm-pill">进度<b>${progress}</b></span>
        <button class="mp-mini-btn" data-act="gm-sd-hint" type="button">提示</button>
        <button class="mp-mini-btn" data-act="gm-sd-reset" type="button">新一局</button>
      </div>
      <div class="mp-gm-sd-board">${cells.join('')}</div>
      <div class="mp-gm-key-row">
        ${keys}
        <button class="mp-gm-key is-erase" data-act="gm-sd-erase" type="button">擦除</button>
      </div>
      <p class="mp-gm-tip">点空格子后用下方数字填入；红字表示与同行、列或宫冲突。</p>
    </div>`;
}

function sdHandle(ctx, act, data) {
  const s = G.sudoku;
  if (act === 'gm-sd-sel') {
    const r = Number(data.r), c = Number(data.c);
    if (!s.givens[r][c]) s.selected = { r, c };
    ctx.rerender();
    return true;
  }
  if (act === 'gm-sd-num') {
    if (!s.selected) { ctx.toast('先点一个空格子'); return true; }
    const { r, c } = s.selected;
    if (s.givens[r][c]) return true;
    const n = Number(data.n);
    s.current[r][c] = s.current[r][c] === n ? 0 : n;
    ctx.rerender();
    return true;
  }
  if (act === 'gm-sd-erase') {
    if (!s.selected) return true;
    const { r, c } = s.selected;
    if (s.givens[r][c]) return true;
    s.current[r][c] = 0;
    ctx.rerender();
    return true;
  }
  if (act === 'gm-sd-hint') {
    if (!s.selected) {
      outer:
      for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) {
        if (!s.givens[r][c] && s.current[r][c] !== s.solution[r][c]) { s.selected = { r, c }; break outer; }
      }
    }
    if (!s.selected) return true;
    const { r, c } = s.selected;
    s.current[r][c] = s.solution[r][c];
    s.givens[r][c] = true;
    s.selected = null;
    ctx.rerender();
    return true;
  }
  if (act === 'gm-sd-reset') {
    sdGenerate();
    ctx.rerender();
    return true;
  }
  return false;
}

/* ============================================================ 中心菜单 */

const GAMES = [
  { key: 'match', name: '消消乐', desc: '交换相邻宝石，三连消除连锁计分', icon: 'smile', tint: ['#f7b6a8', '#ef8f80'] },
  { key: '2048', name: '2048', desc: '合并相同数字，凑出 2048', icon: 'plan', tint: ['#f8cf92', '#e9b25a'] },
  { key: 'sudoku', name: '数独', desc: '填满 9×9，行列宫不重复', icon: 'book', tint: ['#b6cdf3', '#7fa8ea'] },
];

function hubRender(ctx) {
  const cards = GAMES.map(game => `
    <button class="mp-gm-card" data-act="gm-open" data-app="${game.key}" type="button" style="--gm-a:${game.tint[0]};--gm-b:${game.tint[1]}">
      <span class="mp-gm-ico">${icon(game.icon)}</span>
      <span class="mp-gm-meta">
        <span class="mp-gm-name">${esc(game.name)}</span>
        <span class="mp-gm-desc">${esc(game.desc)}</span>
      </span>
      ${icon('chevron')}
    </button>`).join('');
  return `
    <div class="mp-nav">
      <button class="mp-back" data-act="back" type="button">${icon('back')}<span>返回</span></button>
      <span style="flex:1"></span>
    </div>
    <div class="mp-page-body">
      <div class="mp-gm-hub-head">
        <h2 class="mp-gm-hub-title">游戏中心</h2>
        <p class="mp-gm-hub-sub">三款小游戏，随手开一局</p>
      </div>
      <div class="mp-gm-menu">${cards}</div>
    </div>`;
}

function hubHandle(ctx, act, data) {
  if (act === 'gm-open') {
    ctx.go(`app-games-${data.app}`, {});
    return true;
  }
  return false;
}

/* ------------------------------------------------------------ 导出四个 App */

export const gamesHubApp = {
  id: 'games', name: '游戏', icon: 'game',
  render: hubRender,
  handle: hubHandle,
};

export const gamesMatchApp = {
  id: 'games-match', name: '消消乐', icon: 'smile',
  render: matchRender,
  handle: matchHandle,
};

export const games2048App = {
  id: 'games-2048', name: '2048', icon: 'plan',
  render: t2048Render,
  handle: t2048Handle,
};

export const gamesSudokuApp = {
  id: 'games-sudoku', name: '数独', icon: 'book',
  render: sdRender,
  handle: sdHandle,
};

export const __gamesTest = { G, matchFind, matchBuild, matchDrop, matchSwap, matchNeighbor, t2048Empty, t2048Slide, t2048Move, t2048CanMove, t2048Reset, sdIsValid, sdGenerate, sdConflicts, sdFilled, sdSolved };
