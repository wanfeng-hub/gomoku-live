'use strict';

/* 回归测试：多游戏插件框架（注册表 / 引擎族 / 创作区按游戏配置 / 联机房间 / 实时对战 / 监控调节） */

const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP_STUDIO = path.join(os.tmpdir(), `gomoku-studio-test-${process.pid}-${Date.now()}.json`);
process.env.STUDIO_FILE = TMP_STUDIO;
process.env.PORT = process.env.PORT || '3123';
process.env.PUBLIC_BASE_URL = `http://localhost:${process.env.PORT}`;

const assert = require('assert');
const { io } = require('socket.io-client');
const { registry, defs } = require('../server/games');
require('../server/index.js'); // 启动服务（同进程）

const BASE = `http://localhost:${process.env.PORT}`;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

function ok(cond, msg) {
  assert.ok(cond, msg);
  passed += 1;
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, msg);
  passed += 1;
}
function section(title) {
  console.log(`\n▸ ${title}`);
}

function emit(sock, event, payload) {
  return new Promise((resolve) => sock.emit(event, payload, (res) => resolve(res)));
}
function connect() {
  const sock = io(BASE, { transports: ['websocket'], forceNew: true });
  return new Promise((resolve, reject) => {
    sock.once('connect', () => resolve(sock));
    sock.once('connect_error', reject);
  });
}
async function api(pathname, body) {
  const res = await fetch(BASE + pathname, body === undefined
    ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  return { status: res.status, ...data };
}

// ---------------------------------------------------------------
// 1. 插件注册表契约
// ---------------------------------------------------------------
function testRegistry() {
  section('游戏插件注册表：多类型契约 / 元数据 / 动态 schema');
  const list = registry.list();
  eq(list.length, 5, '内置 5 种游戏插件');
  eq(registry.ids().join(','), 'gomoku,connect4,tictactoe,reversi,snake', '插件顺序与 id');

  const families = new Set(defs.map((d) => d.family));
  ok(families.has('turn') && families.has('realtime'), '覆盖回合制与实时对战两个家族');
  const views = new Set(defs.map((d) => d.view));
  ok(views.has('grid') && views.has('snake'), '渲染视图声明覆盖 grid / snake');

  for (const meta of list) {
    ok(!!meta.name && !!meta.familyName && !!meta.tagline && !!meta.desc && Array.isArray(meta.tags), `${meta.id} 元数据完整`);
    ok(Array.isArray(meta.fields) && meta.fields.length >= 2, `${meta.id} 声明动态规则表单`);
    ok(meta.fields.every((f) => f.key && f.label && f.type === 'select' && Array.isArray(f.options) && f.options.length >= 2), `${meta.id} 字段 schema 合法`);
    ok(Array.isArray(meta.presets) && meta.presets.length >= 3, `${meta.id} 提供玩法预设`);
    ok(Array.isArray(meta.seatNames) && meta.seatNames.length === 2, `${meta.id} 声明双方座位名`);
    ok(typeof meta.summary === 'string' && meta.summary.length > 0, `${meta.id} 有可读规则摘要`);
    const def = registry.get(meta.id);
    const eng = def.createEngine(def.defaults);
    const snap = eng.snapshot();
    ok(snap && typeof snap.kind === 'string' && snap.winner === 0, `${meta.id} 引擎可创建并输出快照`);
    ok(typeof eng.reset === 'function' && typeof eng.input === 'function', `${meta.id} 引擎契约完整`);
  }

  eq(registry.get('nope'), null, '未知游戏返回 null');
  eq(registry.defaultDef().id, 'gomoku', '默认游戏为列表首项');
  ok(registry.list().find((g) => g.id === 'snake').family === 'realtime', '贪吃蛇为实时家族');
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 2. 网格落子引擎族（五子棋 / 井字棋 / 四子棋）
// ---------------------------------------------------------------
function testGridEngines() {
  section('网格引擎族：五子棋 / 井字棋 / 四子棋（重力掉落）');
  const G = registry.get('gomoku');
  const g = G.createEngine(G.defaults);
  eq(g.cols, 15, '默认 15 路');
  eq(g.winLength, 5, '默认 5 连');
  eq(g.current, 1, '默认先手方先下');
  eq(g.input(1, { x: 7, y: 7 }).ok, true, '先手落子');
  eq(g.input(2, { x: 7, y: 7 }).ok, false, '禁止重复落子');
  eq(g.input(2, { x: 100, y: 0 }).ok, false, '禁止越界');
  eq(g.input(2, { x: 5, y: 5 }).ok, true, '后手落子');
  eq(g.input(2, { x: 8, y: 8 }).ok, false, '拒绝连续落子');
  eq(g.input(1, { x: 'a', y: 1 }).ok, false, '拒绝非法坐标');

  const g2 = G.createEngine(G.defaults);
  const seq = [[7, 7, 1], [0, 0, 2], [8, 8, 1], [1, 0, 2], [9, 9, 1], [2, 0, 2], [10, 10, 1], [3, 0, 2], [11, 11, 1]];
  let last;
  for (const [x, y, c] of seq) last = g2.input(c, { x, y });
  eq(last.ok, true, '落子成功');
  eq(g2.winner, 1, '对角线五连黑胜');
  eq(g2.winLine.length, 5, '连线高亮长度 5');

  // 9 路 · 4 连 · 后手先下
  const g3 = G.createEngine({ size: 9, winLength: 4, firstPlayer: 2, turnSeconds: 0 });
  eq(g3.snapshot().size, 9, '快照携带棋盘尺寸');
  eq(g3.current, 2, '白棋先手生效');
  eq(g3.input(1, { x: 0, y: 0 }).ok, false, '黑棋不能抢先手');
  eq(g3.input(2, { x: 9, y: 0 }).ok, false, '9 路棋盘拒绝越界（x=9）');
  const seq3 = [[0, 0, 2], [0, 8, 1], [1, 1, 2], [1, 8, 1], [2, 2, 2], [2, 8, 1], [3, 3, 2]];
  for (const [x, y, c] of seq3) g3.input(c, { x, y });
  eq(g3.winner, 2, '白棋四连获胜');
  eq(g3.winLine.length, 4, '连线长度 = 连珠数 4');

  g3.reset({ size: 13, winLength: 6, firstPlayer: 1, turnSeconds: 0 });
  eq(g3.board.length, 13, '重置后 13 路棋盘');
  eq(g3.winLength, 6, '重置后 6 连获胜');
  eq(g3.current, 1, '重置后黑棋先手');
  eq(g3.input(1, { x: 12, y: 12 }).ok, true, '13 路棋盘边界可落子');

  // 非法配置回退
  eq(G.sanitize({ size: 99, winLength: 1, firstPlayer: 7 }, G.defaults).size, 15, '非法棋盘尺寸回退默认');
  eq(G.sanitize({ size: 99, winLength: 1, firstPlayer: 7 }, G.defaults).winLength, 5, '非法连珠数回退默认');
  eq(G.sanitize({ size: 99, winLength: 1, firstPlayer: 7 }, G.defaults).firstPlayer, 1, '非法先手回退先手方');
  ok(['size', 'winLength', 'firstPlayer', 'turnSeconds'].every((k) => k in G.defaults), '五子棋默认配置字段');

  // 井字棋：3×3 胜利 + 满盘平局
  const T = registry.get('tictactoe');
  const t = T.createEngine(T.defaults);
  eq(t.cols, 3, '井字棋 3×3');
  for (const [x, y, c] of [[0, 0, 1], [1, 0, 2], [1, 1, 1], [2, 0, 2], [2, 2, 1]]) t.input(c, { x, y });
  eq(t.winner, 1, '井字棋斜线三连获胜');
  eq(t.moveCount, 5, '井字棋 5 手结束');

  const td = T.createEngine(T.defaults);
  const drawSeq = [[0, 0, 1], [0, 1, 2], [0, 2, 1], [1, 1, 2], [1, 0, 1], [2, 0, 2], [2, 2, 1], [1, 2, 2], [2, 1, 1]];
  for (const [x, y, c] of drawSeq) td.input(c, { x, y });
  eq(td.winner, 3, '井字棋满盘平局');
  eq(td.moveCount, 9, '井字棋 9 手');
  eq(T.createEngine({ size: 4, winLength: 5, firstPlayer: 1, turnSeconds: 0 }).winLength, 4, '连子数不超过棋盘尺寸');

  // 四子棋：重力掉落 + 满列拒绝 + 横向四连
  const C = registry.get('connect4');
  const c4 = C.createEngine(C.defaults);
  eq(c4.cols, 7, '四子棋 7 列');
  eq(c4.rows, 6, '四子棋 6 行');
  eq(c4.gravity, true, '四子棋启用重力');
  const drop = c4.input(1, { x: 3 });
  eq(drop.ok, true, '选择列投放');
  eq(drop.y, 5, '棋子落在最低空位');
  eq(c4.board[5][3], 1, '棋盘底部落子正确');
  eq(c4.input(2, { x: 9 }).ok, false, '越界列被拒绝');

  const cw = C.createEngine(C.defaults);
  const cwMoves = [[0, 1], [6, 2], [1, 1], [6, 2], [2, 1], [6, 2], [3, 1]];
  for (const [x, c] of cwMoves) {
    const r = cw.input(c, { x });
    eq(r.ok, true, `四子棋投放列 ${x}`);
  }
  eq(cw.winner, 1, '四子棋横向四连获胜');
  eq(cw.winLine.length, 4, '四子棋胜利连线 4 子');

  const full = C.createEngine({ cols: 6, rows: 5, winLength: 4, firstPlayer: 1, turnSeconds: 0 });
  for (let i = 0; i < 5; i += 1) {
    full.board[i][0] = i % 2 === 0 ? 1 : 2;
  }
  eq(full.input(1, { x: 0 }).reason, '该列已满', '满列拒绝投放');
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 3. 黑白棋引擎（不同机制的回合制游戏）
// ---------------------------------------------------------------
function testReversiEngine() {
  section('黑白棋引擎：夹击翻转 / 合法点限制 / 终局数子');
  const R = registry.get('reversi');
  const r = R.createEngine(R.defaults);
  eq(r.size, 8, '默认 8×8');
  eq(r.counts[1], 2, '开局黑 2 子');
  eq(r.counts[2], 2, '开局白 2 子');
  eq(r.legal.length, 4, '开局 4 个合法落点');
  eq(r.input(1, { x: 0, y: 0 }).ok, false, '非法位置（无法夹击）被拒绝');
  const mv = r.input(1, { x: 2, y: 3 });
  eq(mv.ok, true, '黑棋合法落子');
  eq(mv.flips.length, 1, '夹击翻转 1 子');
  eq(r.board[3][3], 1, '被夹白子翻为黑子');
  eq(r.counts[1], 4, '黑棋 4 子');
  eq(r.counts[2], 1, '白棋 1 子');
  eq(r.current, 2, '轮换到白棋');
  eq(r.input(1, { x: 3, y: 2 }).ok, false, '白棋回合拒绝黑棋操作');
  const auto = r.autoMove(2);
  eq(auto.ok, true, '白棋超时自动落子');
  eq(r.moveCount, 2, '自动落子计入手数');

  // 终局数子：黑多胜 / 相同平局
  const r2 = R.createEngine({ size: 6, firstPlayer: 1, turnSeconds: 0 });
  r2.board = Array.from({ length: 6 }, () => Array(6).fill(0));
  let n = 0;
  for (let i = 0; i < 6; i += 1) {
    for (let j = 0; j < 6; j += 1) {
      r2.board[i][j] = n < 20 ? 1 : 2;
      n += 1;
    }
  }
  r2._finish();
  eq(r2.winner, 1, '终局黑子多获胜');
  const r3 = R.createEngine({ size: 6, firstPlayer: 1, turnSeconds: 0 });
  r3.board = Array.from({ length: 6 }, () => Array(6).fill(0));
  for (let i = 0; i < 6; i += 1) {
    for (let j = 0; j < 6; j += 1) {
      r3.board[i][j] = (i * 6 + j) % 2 === 0 ? 1 : 2;
    }
  }
  r3._finish();
  eq(r3.winner, 3, '终局子数相同为平局');
  eq(r3.snapshot().variant, 'reversi', '快照携带渲染变体');
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 4. 实时对战引擎（双人贪吃蛇）
// ---------------------------------------------------------------
function testSnakeEngine() {
  section('实时引擎：双人贪吃蛇（输入排队 / tick 推进 / 碰撞判定 / 穿墙）');
  const S = registry.get('snake');
  eq(S.family, 'realtime', '贪吃蛇为实时家族');
  eq(S.tickMs(S.defaults), 110, '默认 110ms 一步');

  const s = S.createEngine(S.defaults);
  eq(s.snakes.length, 2, '两条蛇');
  eq(s.snakes[0].body.length, 3, '初始长度 3');
  ok(s.food && Number.isInteger(s.food.x), '初始有果实');
  eq(s.current, 0, '实时游戏无当前回合');

  eq(s.input(1, { dir: 'left' }).reason, '不能掉头', '拒绝反向');
  eq(s.input(1, { dir: 'north' }).ok, false, '拒绝非法方向');
  eq(s.input(1, { dir: 'up' }).ok, true, '排队向上');
  eq(s.input(1, { dir: 'down' }).ok, false, '排队后仍不能反向');
  s.food = { x: 0, y: 0 };
  const t1 = s.tick();
  eq(t1.ok, true, 'tick 推进');
  eq(s.snakes[0].dir, 'up', '排队方向生效');
  eq(s.snakes[0].body[0].y, 6, '头部向上移动一格');
  eq(s.snakes[1].body[0].x, 15, '另一条蛇自动向左移动');
  eq(s.moveCount, 1, 'tick 计步');

  // 吃果实成长
  const f = S.createEngine(S.defaults);
  f.food = { x: 3, y: f.snakes[0].body[0].y };
  const ft = f.tick();
  eq(ft.ate, true, '吃到果实');
  eq(f.snakes[0].score, 1, '得分 +1');
  eq(f.snakes[0].body.length, 4, '长度 +1');
  eq(f.eatSeq, 1, '吃果实序号递增');
  ok(f.lastEat && f.lastEat.x === 3 && f.lastEat.color === 1, '快照携带最近吃果实位置');
  ok(f.food && !(f.food.x === 3 && f.food.y === f.snakes[0].body[0].y), '新果实不与蛇身重叠');

  // 撞墙淘汰
  const w = S.createEngine({ size: 15, speedMs: 100, wrap: 0 });
  w.food = { x: 0, y: 0 };
  w.snakes[0].body = [{ x: 14, y: 5 }, { x: 13, y: 5 }, { x: 12, y: 5 }];
  w.snakes[0].dir = 'right'; w.snakes[0].nextDir = 'right';
  w.snakes[1].body = [{ x: 7, y: 12 }, { x: 8, y: 12 }, { x: 9, y: 12 }];
  w.snakes[1].dir = 'left'; w.snakes[1].nextDir = 'left';
  w.tick();
  eq(w.snakes[0].alive, false, '撞墙蛇出局');
  eq(w.winner, 2, '对手获胜');
  ok(w.winnerReason.includes('橙蛇'), '终局原因说明胜负方');
  eq(w.snapshot().snakes[0].alive, false, '快照同步出局状态');

  // 迎头相撞平局
  const h = S.createEngine({ size: 15, speedMs: 100, wrap: 0 });
  h.food = { x: 0, y: 0 };
  h.snakes[0].body = [{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }];
  h.snakes[0].dir = 'right'; h.snakes[0].nextDir = 'right';
  h.snakes[1].body = [{ x: 7, y: 5 }, { x: 8, y: 5 }, { x: 9, y: 5 }];
  h.snakes[1].dir = 'left'; h.snakes[1].nextDir = 'left';
  h.tick();
  eq(h.winner, 3, '迎头相撞平局');
  ok(h.winnerReason.includes('迎头相撞'), '平局原因说明');
  eq(h.input(1, { dir: 'up' }).ok, false, '终局后拒绝输入');

  // 穿墙循环
  const wp = S.createEngine({ size: 15, speedMs: 100, wrap: 1 });
  wp.food = { x: 7, y: 0 };
  wp.snakes[0].body = [{ x: 14, y: 5 }, { x: 13, y: 5 }, { x: 12, y: 5 }];
  wp.snakes[0].dir = 'right'; wp.snakes[0].nextDir = 'right';
  wp.snakes[1].body = [{ x: 7, y: 10 }, { x: 8, y: 10 }, { x: 9, y: 10 }];
  wp.snakes[1].dir = 'left'; wp.snakes[1].nextDir = 'left';
  wp.tick();
  eq(wp.snakes[0].body[0].x, 0, '穿墙模式下从右侧回到左侧');
  eq(wp.winner, 0, '穿墙后继续对局');
  eq(wp.snapshot().wrap, true, '快照携带边界规则');
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 5. 创作区 API：按游戏分桶的逻辑配置 + 全局美术音乐特效
// ---------------------------------------------------------------
async function testStudio() {
  section('创作区：多游戏逻辑配置 / 生成-采用替换 / 校验 / 重置 / 广播');
  const base = await api('/api/studio');
  eq(base.ok, true, 'GET /api/studio');
  eq(base.catalog.variant, 'multi-game-framework', '目录标记为多游戏框架');
  eq(base.catalog.games.length, 5, '目录下发 5 个游戏插件');
  eq(base.catalog.defaultGame, 'gomoku', '目录默认游戏');
  ok(base.catalog.games.every((g) => Array.isArray(g.fields) && Array.isArray(g.presets) && g.defaults), '目录携带字段与预设');
  eq(base.studio.logic.gomoku.size, 15, '默认五子棋 15 路');
  eq(base.studio.logic.snake.speedMs, 110, '默认贪吃蛇 110ms');
  eq(base.studio.logic.connect4.cols, 7, '默认四子棋 7 列');
  ok(base.studio.logic.reversi && base.studio.logic.reversi.size === 8, '默认黑白棋 8×8');
  ok(base.studio.music.bgm && base.studio.music.bgm.notes.length > 10, '默认配乐已生成');
  ok(base.catalog.artStyles.length === 8, '内置 8 种美术风格');
  ok(base.catalog.boardThemes.length === 4, '4 种棋盘材质');

  const watcher = await connect();
  let events = 0;
  let lastStudio = null;
  watcher.on('studio-update', (s) => { events += 1; lastStudio = s; });

  // ---- 按游戏隔离的逻辑更新 ----
  const setSnake = await api('/api/studio/logic', { game: 'snake', size: 23, speedMs: 80, wrap: 1 });
  eq(setSnake.ok, true, '更新贪吃蛇逻辑');
  eq(setSnake.studio.logic.snake.size, 23, '贪吃蛇尺寸 23');
  eq(setSnake.studio.logic.snake.speedMs, 80, '贪吃蛇速度 80ms');
  eq(setSnake.studio.logic.snake.wrap, 1, '贪吃蛇开启穿墙');
  eq(setSnake.studio.logic.gomoku.size, 15, '修改贪吃蛇不影响五子棋配置');
  await delay(80);
  ok(events >= 1 && lastStudio.logic.snake.size === 23, 'studio-update 广播到达其他客户端');

  const badSnake = await api('/api/studio/logic', { game: 'snake', size: 99, speedMs: 1, wrap: 5 });
  eq(badSnake.status, 200, '越界值被夹取/回退而非报错');
  eq(badSnake.studio.logic.snake.size, 23, '非法尺寸保持原值');
  eq(badSnake.studio.logic.snake.speedMs, 80, '非法速度保持原值');
  eq(badSnake.studio.logic.snake.wrap, 1, '非法边界规则保持原值');

  const badGame = await api('/api/studio/logic', { game: 'tetris', size: 5 });
  eq(badGame.status, 400, '未知游戏类型返回 400');

  const setGomoku = await api('/api/studio/logic', { game: 'gomoku', size: 19, winLength: 6, firstPlayer: 2, turnSeconds: 30 });
  eq(setGomoku.studio.logic.gomoku.size, 19, '逻辑：棋盘 19');
  eq(setGomoku.studio.logic.gomoku.winLength, 6, '逻辑：6 连');
  eq(setGomoku.studio.logic.gomoku.firstPlayer, 2, '逻辑：白棋先手');
  eq(setGomoku.studio.logic.gomoku.turnSeconds, 30, '逻辑：每步 30 秒');
  eq(setGomoku.studio.logic.snake.size, 23, '修改五子棋不影响贪吃蛇配置');
  const badLogic = await api('/api/studio/logic', { game: 'gomoku', size: 99, winLength: 2 });
  eq(badLogic.studio.logic.gomoku.size, 19, '非法尺寸保持原值');
  eq(badLogic.studio.logic.gomoku.winLength, 6, '非法连珠数保持原值');

  // ---- 美术：生成 4 张候选 → 采用第 2 张 ----
  const genArt = await api('/api/studio/generate', { kind: 'art', style: 'ink', prompt: '月夜' });
  eq(genArt.ok, true, '生成美术候选');
  eq(genArt.candidates.length, 4, '一次生成 4 张候选');
  ok(genArt.candidates.every((c) => c.svg.startsWith('<svg') && c.svg.endsWith('</svg>') && c.svg.includes('<defs>')), '候选均为完整 SVG');
  ok(genArt.candidates.every((c) => c.style === 'ink'), '候选风格为水墨');
  ok(genArt.candidates[0].name.includes('月夜'), '关键词进入候选命名');
  ok(genArt.candidates[0].id !== genArt.candidates[1].id, '候选 id 唯一');

  const applyArt = await api('/api/studio/apply', { category: 'background', id: genArt.candidates[1].id });
  eq(applyArt.ok, true, '采用背景候选');
  eq(applyArt.studio.art.background.id, genArt.candidates[1].id, '背景已替换为所选候选');
  await delay(80);
  ok(events >= 2 && lastStudio.art.background.id === genArt.candidates[1].id, '背景替换广播已到达其他客户端');

  const badApply = await api('/api/studio/apply', { category: 'background', id: 'art_not_exist' });
  eq(badApply.status, 400, '不存在的候选返回 400');
  eq(badApply.ok, false, '不存在的候选拒绝采用');

  // ---- 音乐：生成 3 首 → 采用 ----
  const genMusic = await api('/api/studio/generate', { kind: 'music', style: 'guofeng' });
  eq(genMusic.candidates.length, 3, '一次生成 3 首候选曲目');
  ok(genMusic.candidates.every((t) => t.style === 'guofeng' && t.notes.length > 20 && t.bpm >= 60 && t.bpm <= 90), '候选曲目为完整编曲描述');
  const applyBgm = await api('/api/studio/apply', { category: 'bgm', id: genMusic.candidates[0].id });
  eq(applyBgm.ok, true, '采用候选曲目');
  eq(applyBgm.studio.music.bgm.id, genMusic.candidates[0].id, '配乐已切换');
  const genMusicAuto = await api('/api/studio/generate', { kind: 'music', style: 'auto' });
  ok(genMusicAuto.candidates.length === 3, '随机风格生成 3 首');

  // ---- 行动音效 / 胜利音效 ----
  const genSfx = await api('/api/studio/generate', { kind: 'sfx' });
  eq(genSfx.candidates.length, 4, '一次合成 4 种行动音效候选');
  ok(genSfx.candidates.every((c) => c.params && c.params.timbre && c.params.freq > 0), '音效候选携带合成参数');
  const applySfx = await api('/api/studio/apply', { category: 'sfx', id: genSfx.candidates[0].id });
  eq(applySfx.studio.music.sfx.id, genSfx.candidates[0].id, '行动音效已切换');
  const applyPreset = await api('/api/studio/apply', { category: 'sfx', id: 'preset_jade' });
  eq(applyPreset.studio.music.sfx.id, 'preset_jade', '预设行动音效可直接采用');

  const genWin = await api('/api/studio/generate', { kind: 'win' });
  eq(genWin.candidates.length, 3, '一次合成 3 种胜利音效候选');
  const applyWin = await api('/api/studio/apply', { category: 'win', id: genWin.candidates[0].id });
  eq(applyWin.studio.music.win.id, genWin.candidates[0].id, '胜利音效已切换');

  // ---- 特效 ----
  const genFx = await api('/api/studio/generate', { kind: 'fx' });
  eq(genFx.candidates.length, 3, '一次生成 3 套特效搭配方案');
  const applyFx = await api('/api/studio/apply', { category: 'fx', id: genFx.candidates[0].id });
  eq(applyFx.ok, true, '采用整套特效方案');
  eq(applyFx.studio.fx.place, genFx.candidates[0].fx.place, '行动动效随方案切换');
  eq(applyFx.studio.fx.ambient, genFx.candidates[0].fx.ambient, '氛围粒子随方案切换');
  const applyFxField = await api('/api/studio/apply', { category: 'fxPlace', id: 'pop' });
  eq(applyFxField.studio.fx.place, 'pop', '单项行动动效切换');
  const badFx = await api('/api/studio/apply', { category: 'fxPlace', id: 'nope' });
  eq(badFx.status, 400, '非法特效选项返回 400');
  const applyTheme = await api('/api/studio/apply', { category: 'boardTheme', id: 'ink' });
  eq(applyTheme.studio.art.boardTheme, 'ink', '棋盘材质切换为墨玉');

  // ---- 重置：单游戏逻辑 / 全部 ----
  const resetSnake = await api('/api/studio/reset', { category: 'logic', game: 'snake' });
  eq(resetSnake.ok, true, '重置贪吃蛇逻辑');
  eq(resetSnake.studio.logic.snake.size, 19, '贪吃蛇逻辑恢复默认 19');
  eq(resetSnake.studio.logic.snake.wrap, 0, '贪吃蛇边界恢复撞墙');
  eq(resetSnake.studio.logic.gomoku.size, 19, '重置贪吃蛇不影响五子棋自定义配置');

  const reset = await api('/api/studio/reset', { category: 'all' });
  eq(reset.studio.logic.gomoku.size, 15, '全部重置后五子棋 15 路');
  eq(reset.studio.logic.gomoku.winLength, 5, '全部重置后 5 连');
  eq(reset.studio.logic.gomoku.firstPlayer, 1, '全部重置后黑棋先手');
  eq(reset.studio.logic.gomoku.turnSeconds, 0, '全部重置后不限时');
  eq(reset.studio.logic.snake.speedMs, 110, '全部重置后贪吃蛇默认速度');
  eq(reset.studio.art.background, null, '全部重置后背景为默认');
  eq(reset.studio.art.boardTheme, 'classic', '全部重置后棋盘材质原木');
  eq(reset.studio.music.bgm.id, 'bgm_default', '全部重置后配乐为默认曲目');
  eq(reset.studio.fx.place, 'ripple', '全部重置后行动动效为涟漪');

  watcher.disconnect();
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 6. 运行链路监控 / 调节接口
// ---------------------------------------------------------------
async function testOps() {
  section('运行链路：ops 监控 / 多游戏分布 / 维护开关 / 全员公告');
  const a = await connect();
  await delay(60);
  const ops = await api('/api/ops');
  eq(ops.ok, true, 'GET /api/ops');
  ok(typeof ops.version === 'string' && ops.version.length > 0, 'ops 携带版本号');
  eq(ops.updater.enabled, false, '本地未开启自动同步');
  ok(ops.rooms && typeof ops.rooms.total === 'number' && Array.isArray(ops.rooms.list), 'ops 携带房间统计与列表');
  ok(ops.process.memoryMB > 0 && ops.process.uptimeSec >= 0, 'ops 携带进程运行信息');
  ok(ops.online >= 1, 'ops 在线连接数统计');
  eq(ops.paused, false, '默认未暂停');
  ok(Array.isArray(ops.games) && ops.games.length === 5, 'ops 携带各游戏房间分布');
  ok(ops.games.every((g) => g.id && g.name && typeof g.rooms === 'number'), '游戏分布字段完整');

  const pause = await api('/api/admin/maintenance', { paused: true });
  eq(pause.paused, true, '暂停新对局');
  const blocked = await emit(a, 'create-room', { name: '测试', token: 'tk-ops', game: 'snake' });
  eq(blocked.ok, false, '维护中拒绝创建房间');
  ok(/维护/.test(blocked.error || ''), '拒绝原因提示维护中');
  const blockedQuick = await emit(a, 'quick-match', { name: '测试', token: 'tk-ops', game: 'snake' });
  eq(blockedQuick.ok, false, '维护中拒绝快速匹配');
  eq((await api('/api/ops')).paused, true, 'ops 反映暂停状态');
  const resume = await api('/api/admin/maintenance', { paused: false });
  eq(resume.paused, false, '恢复新对局');

  const gotAnnounce = new Promise((resolve) => a.once('announce', resolve));
  const ann = await api('/api/admin/announce', { text: '测试公告：今晚八点开黑' });
  eq(ann.ok, true, '发送公告');
  const payload = await Promise.race([gotAnnounce, delay(1500).then(() => null)]);
  ok(payload && payload.text === '测试公告：今晚八点开黑', '在线客户端收到公告广播');
  const empty = await api('/api/admin/announce', { text: '   ' });
  eq(empty.status, 400, '空公告被拒绝');
  eq((await api('/api/ops')).announce.text, '测试公告：今晚八点开黑', 'ops 记录最近公告');

  a.disconnect();
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 7. 双客户端联机主链路（五子棋）
// ---------------------------------------------------------------
async function testMultiplayer() {
  section('双客户端联机：创建 / 分享 / 加入 / 对局 / 重连（五子棋插件）');
  await api('/api/studio/logic', { game: 'gomoku', size: 15, winLength: 5, firstPlayer: 1, turnSeconds: 0 });
  const a = await connect();
  const b = await connect();
  const tokenA = 'test-token-A';
  const tokenB = 'test-token-B';

  const unknown = await emit(a, 'create-room', { name: '玩家A', token: tokenA, game: 'tetris' });
  eq(unknown.ok, false, '未知游戏类型拒绝创建房间');

  const created = await emit(a, 'create-room', { name: '玩家A', token: tokenA, game: 'gomoku' });
  eq(created.ok, true, '创建房间');
  const code = created.room.code;
  ok(/^[A-Z0-9]{6}$/.test(code), '6 位房间号');
  eq(created.room.gameId, 'gomoku', '房间携带游戏类型');
  eq(created.room.gameName, '五子棋', '房间携带游戏名称');
  eq(created.room.view, 'grid', '房间声明渲染视图');
  ok(created.room.summary.includes('15×15'), '房间携带规则摘要');
  ok(created.room.shareUrl.endsWith(`/?room=${code}`), '分享链接带房间号');
  eq(created.room.game.size, 15, '房间对局使用当前逻辑（15 路）');
  console.log(`    房间 ${code} → ${created.room.shareUrl}`);

  const joined = await emit(b, 'join-room', { code, name: '玩家B', token: tokenB });
  eq(joined.ok, true, '通过房间号加入');
  eq(joined.room.players.filter(Boolean).length, 2, '房间内两人');
  eq(joined.room.players[0].label, '黑棋', '座位名来自游戏插件');

  const third = await connect();
  const full = await emit(third, 'join-room', { code, name: '路人', token: 'x' });
  eq(full.ok, false, '满员房间拒绝第三人');
  third.disconnect();

  let updatesA = 0;
  let latestA = null;
  let started = 0;
  let startInfo = null;
  a.on('room-update', (u) => { updatesA += 1; latestA = u; });
  a.on('game-start', (d) => { started += 1; startInfo = d; });
  eq((await emit(a, 'ready')).ok, true, 'A 准备');
  eq((await emit(b, 'ready')).ok, true, 'B 准备');
  await delay(120);
  eq(started, 1, '双方准备后开局');
  ok(startInfo && startInfo.gameId === 'gomoku' && startInfo.name === '五子棋' && startInfo.summary.includes('15×15'), '开局事件携带游戏类型与规则摘要');
  ok(updatesA > 0 && latestA && latestA.status === 'playing', '状态广播到达客户端');

  const badTurn = await emit(b, 'move', { x: 7, y: 7 });
  eq(badTurn.ok, false, '服务端拒绝非当前回合落子');

  const moves = [[7, 7, a], [0, 0, b], [8, 8, a], [1, 0, b], [9, 9, a], [2, 0, b], [10, 10, a], [3, 0, b], [11, 11, a]];
  for (const [x, y, sock] of moves) {
    const res = await emit(sock, 'input', { x, y });
    eq(res.ok, true, `落子 (${x},${y})`);
  }
  await delay(100);
  const opsAfter = await api('/api/ops');
  const finishedRoom = opsAfter.rooms.list.find((rm) => rm.code === code);
  ok(finishedRoom && finishedRoom.status === 'finished', '五连胜后房间状态为已结束');
  eq(finishedRoom.gameName, '五子棋', '房间列表携带游戏名');
  ok(finishedRoom.summary.includes('5 连'), '房间列表携带规则摘要');
  eq((await emit(a, 'ready')).ok, false, '对局结束后不能再准备');

  const away = new Promise((resolve) => b.once('opponent-away', resolve));
  a.disconnect();
  await Promise.race([away, delay(1500)]);
  ok(true, '断线事件通知到对手');
  const a2 = await connect();
  const rejoined = await emit(a2, 'rejoin', { token: tokenA });
  eq(rejoined.ok, true, '换 socket 后凭 token 恢复座位');
  eq(rejoined.room.players[0].name, '玩家A', '恢复的是原座位');

  eq((await emit(a2, 'rematch')).ok, true, 'A 发起再来一局');
  eq((await emit(b, 'rematch')).ok, true, 'B 确认再来一局');
  await delay(120);
  const again = await emit(a2, 'rejoin', { token: tokenA });
  eq(again.ok, true, '重连后仍在房间');
  ok(again.room.status === 'playing' || again.room.game.moveCount === 0, '再来一局已重开');

  a2.disconnect();
  b.disconnect();
  await api('/api/admin/close-rooms', {});
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 8. 多游戏联机：四子棋 / 贪吃蛇实时对战 / 按游戏热更新
// ---------------------------------------------------------------
async function testMultiGameRooms() {
  section('多游戏房间：四子棋重力 / 贪吃蛇实时 tick / 按游戏隔离热更新');
  await api('/api/studio/reset', { category: 'all' });
  const a = await connect();
  const b = await connect();

  // ---- 四子棋：重力投放 + 横向四连 ----
  const c4 = await emit(a, 'create-room', { name: '红方', token: 'c4-A', game: 'connect4' });
  eq(c4.ok, true, '创建四子棋房间');
  eq(c4.room.gameId, 'connect4', '房间为四子棋');
  eq(c4.room.view, 'grid', '四子棋使用网格渲染');
  eq(c4.room.players[0].label, '红方', '四子棋座位名');
  ok(c4.room.summary.includes('7 列 × 6 行'), '四子棋摘要');
  await emit(b, 'join-room', { code: c4.room.code, name: '黄方', token: 'c4-B' });
  let cLatest = null;
  a.on('room-update', (u) => { cLatest = u; });
  await emit(a, 'ready');
  await emit(b, 'ready');
  await delay(100);
  ok(cLatest && cLatest.status === 'playing' && cLatest.game.gravity === true, '四子棋开局启用重力');

  const drop1 = await emit(a, 'input', { x: 3 });
  eq(drop1.ok, true, '红方投放第 3 列');
  await delay(40);
  eq(cLatest.game.lastMove.y, 5, '棋子落到最低行');
  const c4seq = [[6, b], [0, a], [6, b], [1, a], [6, b], [2, a]];
  for (const [x, sock] of c4seq) {
    const r = await emit(sock, 'input', { x });
    eq(r.ok, true, `四子棋投放列 ${x}`);
  }
  await delay(80);
  ok(cLatest && cLatest.status === 'finished' && cLatest.game.winner === 1, '红方横向四连获胜');
  eq(cLatest.game.winLine.length, 4, '胜利连线 4 子');

  await emit(a, 'leave-room', {});
  await emit(b, 'leave-room', {});

  // ---- 贪吃蛇：实时 tick + 方向输入 ----
  await api('/api/studio/logic', { game: 'snake', size: 15, speedMs: 80, wrap: 0 });
  const sn = await emit(a, 'create-room', { name: '青蛇玩家', token: 'sn-A', game: 'snake' });
  eq(sn.ok, true, '创建贪吃蛇房间');
  eq(sn.room.view, 'snake', '贪吃蛇使用 snake 视图');
  eq(sn.room.game.cols, 15, '贪吃蛇房间读取到 15×15 配置');
  await emit(b, 'join-room', { code: sn.room.code, name: '橙蛇玩家', token: 'sn-B' });
  let sLatest = null;
  let sStart = null;
  b.on('room-update', (u) => { sLatest = u; });
  b.on('game-start', (d) => { sStart = d; });
  await emit(a, 'ready');
  await emit(b, 'ready');
  await delay(120);
  ok(sStart && sStart.gameId === 'snake' && sStart.family === 'realtime' && sStart.tickMs === 80, '实时开局事件携带 tick 间隔');
  await delay(360);
  ok(sLatest && sLatest.status === 'playing' && sLatest.game.moveCount >= 3, '实时房间按 tick 自动推进');
  ok(sLatest.game.snakes && sLatest.game.snakes.length === 2, '快照包含两条蛇');

  const beforeY = sLatest.game.snakes[0].body[0].y;
  const dirRes = await emit(a, 'input', { dir: 'down' });
  eq(dirRes.ok, true, '实时房间接受方向输入');
  const rev = await emit(a, 'input', { dir: 'up' });
  eq(rev.ok, false, '实时房间拒绝反向掉头');
  await delay(200);
  ok(sLatest.game.snakes[0].body[0].y > beforeY, '方向输入驱动蛇头向下移动');

  await api('/api/admin/close-rooms', {});
  await delay(60);
  eq((await api('/api/ops')).rooms.total, 0, '解散全部房间');
  await api('/api/studio/reset', { category: 'all' });

  // ---- 按游戏隔离的热更新 ----
  const gRoom = await emit(a, 'create-room', { name: '甲', token: 'hot-G', game: 'gomoku' });
  const sRoom = await emit(b, 'create-room', { name: '乙', token: 'hot-S', game: 'snake' });
  eq(gRoom.room.game.size, 15, '等待中的五子棋房间 15 路');
  eq(sRoom.room.game.size, 19, '等待中的贪吃蛇房间 19×19');
  let gLatest = null;
  let sLatest2 = null;
  a.on('room-update', (u) => { gLatest = u; });
  b.on('room-update', (u) => { sLatest2 = u; });
  await api('/api/studio/logic', { game: 'gomoku', size: 9, winLength: 4, firstPlayer: 1, turnSeconds: 0 });
  await delay(120);
  ok(gLatest && gLatest.game.size === 9 && gLatest.game.winLength === 4, '五子棋等待房间按新逻辑重开');
  ok(!sLatest2 || sLatest2.game.size === 19, '贪吃蛇房间不受五子棋逻辑变更影响');
  await api('/api/studio/logic', { game: 'snake', size: 23, speedMs: 110, wrap: 1 });
  await delay(120);
  ok(sLatest2 && sLatest2.game.size === 23 && sLatest2.game.wrap === true, '贪吃蛇等待房间按新逻辑重开');
  ok(gLatest && gLatest.game.size === 9, '五子棋房间不受贪吃蛇逻辑变更影响');
  eq((await api('/api/ops')).games.find((g) => g.id === 'snake').rooms, 1, 'ops 游戏分布统计贪吃蛇房间');

  await api('/api/admin/close-rooms', {});
  await api('/api/studio/reset', { category: 'all' });
  a.disconnect();
  b.disconnect();
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 9. 回合制逻辑热更新 / 步时限时（含自动行动）
// ---------------------------------------------------------------
async function testTurnTimeoutAndSwap() {
  section('回合制联动：规则热更新 / 步时超时自动落子 / 管理员解散');
  const a = await connect();
  const b = await connect();
  let latestA = null;
  a.on('room-update', (u) => { latestA = u; });

  await api('/api/studio/logic', { game: 'gomoku', size: 9, winLength: 4, firstPlayer: 1, turnSeconds: 1 });
  const c1 = await emit(a, 'create-room', { name: '甲', token: 'logic-A', game: 'gomoku' });
  eq(c1.room.game.size, 9, '新房间使用 9 路棋盘');
  eq(c1.room.game.winLength, 4, '新房间使用 4 连');
  await emit(b, 'join-room', { code: c1.room.code, name: '乙', token: 'logic-B' });
  latestA = null;
  await emit(a, 'ready');
  await emit(b, 'ready');
  await delay(100);
  ok(latestA && latestA.status === 'playing' && latestA.game.size === 9, '开局快照为 9 路');

  eq((await emit(a, 'move', { x: 9, y: 0 })).ok, false, '9 路棋盘拒绝越界落子');
  const seq = [[0, 0, a], [0, 1, b], [1, 0, a], [1, 1, b], [2, 0, a], [2, 1, b], [3, 0, a]];
  for (const [x, y, sock] of seq) {
    const res = await emit(sock, 'move', { x, y });
    eq(res.ok, true, `9 路落子 (${x},${y})`);
  }
  await delay(100);
  ok(latestA && latestA.status === 'finished' && latestA.game.winner === 1 && latestA.game.winLine.length === 4, '4 连判胜并高亮 4 子');

  // 步时超时：服务端自动落子
  await emit(a, 'leave-room', {});
  await emit(b, 'leave-room', {});
  const r1 = await emit(a, 'create-room', { name: '甲', token: 'timer-A', game: 'gomoku' });
  await emit(b, 'join-room', { code: r1.room.code, name: '乙', token: 'timer-B' });
  let timeoutEvent = null;
  b.once('turn-timeout', (d) => { timeoutEvent = d; });
  await emit(a, 'ready');
  await emit(b, 'ready');
  await delay(1500);
  ok(timeoutEvent && Number.isInteger(timeoutEvent.x) && Number.isInteger(timeoutEvent.y), '超时事件携带自动落子坐标');
  const afterTimeout = await api('/api/ops');
  const roomNow = afterTimeout.rooms.list.find((rm) => rm.code === r1.room.code);
  ok(roomNow && roomNow.moveCount >= 1, '服务端在超时后自动落子');
  eq(roomNow.gameName, '五子棋', '超时房间仍归属五子棋');

  // 三方棋也支持超时自动行动
  await emit(a, 'leave-room', {});
  await emit(b, 'leave-room', {});
  await api('/api/studio/logic', { game: 'tictactoe', turnSeconds: 1 });
  const r2 = await emit(a, 'create-room', { name: '甲', token: 'ttt-A', game: 'tictactoe' });
  await emit(b, 'join-room', { code: r2.room.code, name: '乙', token: 'ttt-B' });
  let tttTimeout = null;
  b.once('turn-timeout', (d) => { tttTimeout = d; });
  await emit(a, 'ready');
  await emit(b, 'ready');
  await delay(1400);
  ok(tttTimeout && tttTimeout.gameId === 'tictactoe', '井字棋超时事件携带游戏 id');

  // 等待中的房间随对应游戏逻辑热更新
  await emit(a, 'leave-room', {});
  await emit(b, 'leave-room', {});
  await api('/api/studio/logic', { game: 'gomoku', size: 13, winLength: 5, firstPlayer: 2, turnSeconds: 0 });
  latestA = null;
  const gRoom = await emit(a, 'create-room', { name: '甲', token: 'swap-A', game: 'gomoku' });
  eq(gRoom.room.game.size, 13, '创建时使用 13 路');
  await delay(60);
  latestA = null;
  await api('/api/studio/logic', { game: 'gomoku', size: 19, winLength: 6, firstPlayer: 1, turnSeconds: 0 });
  await delay(120);
  ok(latestA && latestA.game.size === 19 && latestA.game.winLength === 6, '等待中的房间热更新为 19 路 / 6 连');

  // 管理员解散全部房间
  const dissolved = new Promise((resolve) => a.once('room-dissolved', resolve));
  const closed = await api('/api/admin/close-rooms', {});
  eq(closed.ok, true, '解散全部房间');
  ok(closed.closed >= 1, '至少解散 1 个房间');
  const dis = await Promise.race([dissolved, delay(1500).then(() => null)]);
  ok(dis && dis.reason, '房间内客户端收到解散通知');
  await delay(80);
  eq((await api('/api/ops')).rooms.total, 0, '解散后房间数为 0');
  eq((await api('/api/studio/reset', { category: 'all' })).ok, true, '全部配置恢复默认');

  a.disconnect();
  b.disconnect();
  console.log('  ✓ 全部通过');
}

async function main() {
  testRegistry();
  testGridEngines();
  testReversiEngine();
  testSnakeEngine();
  await testStudio();
  await testOps();
  await testMultiplayer();
  await testMultiGameRooms();
  await testTurnTimeoutAndSwap();
  try { fs.unlinkSync(TMP_STUDIO); } catch (_) { /* 忽略 */ }
  console.log(`\n全部测试通过 ✅（共 ${passed} 项断言）\n`);
  process.exit(0);
}

main().catch((err) => {
  console.error('\n测试失败 ❌', err);
  try { fs.unlinkSync(TMP_STUDIO); } catch (_) { /* 忽略 */ }
  process.exit(1);
});
