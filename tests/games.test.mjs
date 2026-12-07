import assert from 'node:assert/strict';
import { test } from 'node:test';
import { __gamesTest } from '../meme/apps/games.js';

const {
  G,
  matchFind,
  matchBuild,
  matchDrop,
  matchSwap,
  matchNeighbor,
  t2048Empty,
  t2048Slide,
  t2048Move,
  t2048CanMove,
  t2048Reset,
  sdIsValid,
  sdGenerate,
  sdConflicts,
  sdFilled,
  sdSolved,
} = __gamesTest;

const MATCH_N = 8;

/** 用 (r*8+c)%6 铺一个确定无三连的 8x8 棋盘 */
function fillMatchBoard() {
  G.match.board = Array.from({ length: MATCH_N }, (_, r) =>
    Array.from({ length: MATCH_N }, (_, c) => (r * MATCH_N + c) % 6));
}

function sortedKeys(set) {
  return [...set].sort();
}

/* ------------------------------------------------------------ 2048 */

test('2048 空盘是 4x4 全零', () => {
  const grid = t2048Empty();
  assert.deepEqual(grid, [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ]);
});

test('2048 单行滑动与合并', () => {
  const cases = [
    { line: [2, 2, 0, 0], out: [4, 0, 0, 0], gained: 4 },
    { line: [2, 2, 2, 2], out: [4, 4, 0, 0], gained: 8 },
    { line: [4, 4, 8, 0], out: [8, 8, 0, 0], gained: 8 },
    { line: [4, 4, 4, 0], out: [8, 4, 0, 0], gained: 8 },
    { line: [2, 0, 2, 2], out: [4, 2, 0, 0], gained: 4 },
    { line: [0, 0, 0, 0], out: [0, 0, 0, 0], gained: 0 },
  ];
  for (const { line, out, gained } of cases) {
    assert.deepEqual(t2048Slide(line), { out, gained }, `滑动 ${JSON.stringify(line)}`);
  }
});

test('2048 向左移动合并第一行并加分', () => {
  const g = G.g2048;
  g.grid = t2048Empty();
  g.grid[0] = [2, 2, 0, 0];
  g.score = 0;

  t2048Move('left');

  assert.equal(g.score, 4);
  assert.equal(g.grid[0][0], 4);
});

test('2048 死局移动后分数和棋盘都不变', () => {
  const g = G.g2048;
  g.grid = [
    [2, 4, 2, 4],
    [4, 2, 4, 2],
    [2, 4, 2, 4],
    [4, 2, 4, 2],
  ].map(row => row.slice());
  g.score = 0;
  g.over = false;

  const before = g.grid.map(row => row.slice());
  t2048Move('left');

  assert.equal(g.score, 0);
  assert.deepEqual(g.grid, before);
});

test('2048 死局判断与重开初始化', () => {
  const g = G.g2048;
  g.grid = [
    [2, 4, 2, 4],
    [4, 2, 4, 2],
    [2, 4, 2, 4],
    [4, 2, 4, 2],
  ];
  assert.equal(t2048CanMove(), false);

  t2048Reset();

  assert.equal(g.score, 0);
  assert.equal(g.over, false);
  assert.equal(g.won, false);
  assert.equal(t2048CanMove(), true);
  const filled = g.grid.flat().filter(v => v !== 0);
  assert.equal(filled.length, 2);
  assert.ok(filled.every(v => v === 2 || v === 4));
});

/* ------------------------------------------------------------ 消消乐 */

test('消消乐铺板后没有任何三连', () => {
  fillMatchBoard();
  assert.equal(matchFind().size, 0);
});

test('消消乐能找出横向三连', () => {
  fillMatchBoard();
  G.match.board[0][0] = 0;
  G.match.board[0][1] = 0;
  G.match.board[0][2] = 0;

  assert.deepEqual(sortedKeys(matchFind()), ['0,0', '0,1', '0,2']);
});

test('消消乐能找出纵向三连', () => {
  fillMatchBoard();
  G.match.board[0][3] = 1;
  G.match.board[1][3] = 1;
  G.match.board[2][3] = 1;

  assert.deepEqual(sortedKeys(matchFind()), ['0,3', '1,3', '2,3']);
});

test('消消乐交换两格再换回来会复原', () => {
  fillMatchBoard();
  const before = G.match.board.map(row => row.slice());
  const a = { r: 0, c: 0 };
  const b = { r: 3, c: 5 };

  matchSwap(a, b);
  assert.equal(G.match.board[0][0], before[3][5]);
  assert.equal(G.match.board[3][5], before[0][0]);

  matchSwap(a, b);
  assert.deepEqual(G.match.board, before);
});

test('消消乐下落只回报真正移动过的格子', () => {
  fillMatchBoard();
  // 第 0 列挖掉最底两行：上面 6 颗各落 2 行，补进来的 2 颗也从盘面上方落 2 行
  G.match.board[6][0] = -1;
  G.match.board[7][0] = -1;
  const falls = matchDrop();

  assert.equal(falls.size, 8, '只有第 0 列的 8 个格子有位移');
  for (let r = 0; r < MATCH_N; r++) {
    assert.equal(falls.get(`${r},0`), 2, `第 ${r} 行应落 2 行`);
  }
  assert.equal(falls.has('3,1'), false, '没动过的列不该有位移');
});

test('消消乐滑动方向能换算出相邻格', () => {
  assert.deepEqual(matchNeighbor(3, 3, 'up'), { r: 2, c: 3 });
  assert.deepEqual(matchNeighbor(3, 3, 'down'), { r: 4, c: 3 });
  assert.deepEqual(matchNeighbor(3, 3, 'left'), { r: 3, c: 2 });
  assert.deepEqual(matchNeighbor(3, 3, 'right'), { r: 3, c: 4 });
});

test('消消乐滑到盘外不交换', () => {
  assert.equal(matchNeighbor(0, 0, 'up'), null);
  assert.equal(matchNeighbor(0, 0, 'left'), null);
  assert.equal(matchNeighbor(MATCH_N - 1, MATCH_N - 1, 'down'), null);
  assert.equal(matchNeighbor(MATCH_N - 1, MATCH_N - 1, 'right'), null);
  assert.equal(matchNeighbor(2, 2, 'diag'), null, '不认识的方位直接忽略');
});

test('消消乐满列掏空时整列下落的行数一致', () => {
  fillMatchBoard();
  for (let r = 0; r < MATCH_N; r++) G.match.board[r][2] = -1;
  const falls = matchDrop();

  assert.equal(falls.size, 8);
  for (let r = 0; r < MATCH_N; r++) {
    assert.equal(falls.get(`${r},2`), MATCH_N, `第 ${r} 行应落满 8 行`);
  }
});

test('消消乐下落会填满空格', () => {
  G.match.board = Array.from({ length: MATCH_N }, () => Array(MATCH_N).fill(-1));
  matchDrop();

  assert.equal(G.match.board.length, MATCH_N);
  for (const row of G.match.board) {
    assert.equal(row.length, MATCH_N);
    for (const v of row) {
      assert.ok(v >= 0 && v < 6);
    }
  }
});

test('消消乐随机铺板是 8x8 且无三连', () => {
  matchBuild();

  assert.equal(G.match.board.length, MATCH_N);
  for (const row of G.match.board) {
    assert.equal(row.length, MATCH_N);
    for (const v of row) assert.ok(v >= 0 && v < 6);
  }
  assert.equal(matchFind().size, 0);
});

/* ------------------------------------------------------------ 数独 */

test('数独合法性检查同行同列同宫都拦住', () => {
  const board = Array.from({ length: 9 }, () => Array(9).fill(0));
  board[0][0] = 5;

  assert.equal(sdIsValid(board, 0, 3, 5), false);
  assert.equal(sdIsValid(board, 3, 0, 5), false);
  assert.equal(sdIsValid(board, 1, 1, 5), false);
  assert.equal(sdIsValid(board, 4, 4, 5), true);
});

test('数独生成完整解、42 个空格且无冲突未完成', () => {
  sdGenerate();
  const { solution, current } = G.sudoku;

  assert.equal(solution.length, 9);
  for (let r = 0; r < 9; r++) {
    assert.equal(solution[r].length, 9);
    assert.equal(new Set(solution[r]).size, 9);
    for (const v of solution[r]) assert.ok(v >= 1 && v <= 9);
  }
  for (let c = 0; c < 9; c++) {
    const col = solution.map(row => row[c]);
    assert.equal(new Set(col).size, 9);
    for (const v of col) assert.ok(v >= 1 && v <= 9);
  }

  const zeros = current.flat().filter(v => v === 0).length;
  assert.equal(zeros, 42);
  assert.equal(sdFilled(), 39);
  assert.equal(sdConflicts().size, 0);
  assert.equal(sdSolved(), false);
});

test('数独冲突检查会标出重复的格子', () => {
  sdGenerate();
  G.sudoku.current[0][0] = 1;
  G.sudoku.current[0][1] = 1;

  const conflicts = sdConflicts();
  assert.ok(conflicts.has('0,0'));
  assert.ok(conflicts.has('0,1'));
});
