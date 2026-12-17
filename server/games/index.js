'use strict';

/**
 * 游戏插件注册表（多类型游戏框架核心）
 * ---------------------------------------------------------------------
 * 每个游戏类型是一个独立插件模块，导出统一的「游戏定义」契约：
 *
 *   id / name / family('turn'|'realtime') / view('grid'|'snake' ...)
 *   tagline / desc / tags / seatNames
 *   fields[]       创作区「底层逻辑」动态表单（key/label/type:'select'/options[]）
 *   presets[]      玩法预设（一键套用整组参数）
 *   defaults       默认规则
 *   sanitize(input, base) -> 归一化后的规则配置（非法值回退 base）
 *   describe(cfg)  -> 一句话规则摘要（大厅规则条 / 房间列表 / 对局提示）
 *   createEngine(cfg) -> 对局引擎实例
 *   tickMs(cfg)    -> 实时类游戏的推进间隔（回合制为 0）
 *
 * 对局引擎契约（房间层 / 前端渲染只依赖它，不关心具体玩法）：
 *   reset(cfg?) / input(color, payload) / autoMove(color)? / snapshot()
 *   公共字段：current, winner(0/1/2/3), moveCount, lastMove, winLine
 *   实时类额外：tick()
 *
 * 新增一种游戏：在 server/games/ 下新建模块写出上述定义，加入下方 defs 数组即可，
 * 大厅选游戏、创作区逻辑面板、房间匹配、监控列表、客户端渲染会自动接入。
 * ---------------------------------------------------------------------
 */

const { GridGame, intIn } = require('./grid');
const { reversiDef } = require('./reversi');
const { snakeDef } = require('./snake');

const TURN_OPTIONS = [
  { id: 0, name: '不限时' },
  { id: 15, name: '15 秒' },
  { id: 30, name: '30 秒' },
  { id: 60, name: '60 秒' },
];

const turnLabel = (v) => (v > 0 ? `每步 ${v} 秒（超时自动落子）` : '不限时');

// ---------------------------------------------------------------------
// 通用归一化工具
// ---------------------------------------------------------------------
function pickFirst(input, options, fallback) {
  const n = Number(input);
  return options.includes(n) ? n : fallback;
}

/** 方形 N 连类（五子棋 / 井字棋）：size、winLength ≤ size、firstPlayer、turnSeconds */
function makeSquareSanitize(defaults, { sizeMin = 5, sizeMax = 25, winMin = 3, winMax = 8, sizeChoices } = {}) {
  return function sanitize(input = {}, base = defaults) {
    const b = base || defaults;
    let size = b.size;
    if (sizeChoices) size = pickFirst(input.size, sizeChoices, b.size);
    else size = intIn(input.size, sizeMin, sizeMax, b.size);
    const win = intIn(input.winLength, winMin, winMax, b.winLength);
    const winLength = Math.min(win, size);
    const firstPlayer = Number(input.firstPlayer) === 0 || Number(input.firstPlayer) === 1 || Number(input.firstPlayer) === 2 ? Number(input.firstPlayer) : b.firstPlayer;
    const turnSeconds = intIn(input.turnSeconds, 0, 300, b.turnSeconds);
    return { size, winLength, firstPlayer, turnSeconds };
  };
}

const firstField = (labels) => ({
  key: 'firstPlayer',
  label: '先手',
  type: 'select',
  options: [
    { id: 1, name: labels[0] },
    { id: 2, name: labels[1] },
    { id: 0, name: '随机先手' },
  ],
});
const turnField = { key: 'turnSeconds', label: '每步限时（超时自动落子）', type: 'select', options: TURN_OPTIONS };
const firstLabel = (labels) => (v) => (v === 1 ? labels[0] : v === 2 ? labels[1] : '随机先手');

// ---------------------------------------------------------------------
// 1) 五子棋
// ---------------------------------------------------------------------
const GOMOKU_DEFAULTS = { size: 15, winLength: 5, firstPlayer: 1, turnSeconds: 0 };
const gomokuFirst = firstLabel(['黑棋先手', '白棋先手']);
const sanitizeGomoku = makeSquareSanitize(GOMOKU_DEFAULTS, { sizeMin: 5, sizeMax: 25, winMin: 3, winMax: 8, sizeChoices: [9, 13, 15, 19] });

const gomokuDef = {
  id: 'gomoku',
  name: '五子棋',
  family: 'turn',
  familyName: '回合制',
  view: 'grid',
  tagline: '落子连珠 · 经典对弈',
  desc: '双人在网格上轮流落子，先连成指定子数者获胜；可调棋盘尺寸、连珠数、先手与步时。',
  tags: ['回合制', '棋类', '易上手'],
  seatNames: ['黑棋', '白棋'],
  fields: [
    { key: 'size', label: '棋盘尺寸', type: 'select', options: [9, 13, 15, 19].map((n) => ({ id: n, name: `${n}×${n}` })) },
    { key: 'winLength', label: '连珠数（获胜所需）', type: 'select', options: [3, 4, 5, 6].map((n) => ({ id: n, name: `${n} 连` })) },
    firstField(['黑棋先手', '白棋先手']),
    turnField,
  ],
  defaults: { ...GOMOKU_DEFAULTS },
  presets: [
    { id: 'classic', name: '经典 15×15 · 5 连', cfg: { size: 15, winLength: 5, firstPlayer: 1, turnSeconds: 0 } },
    { id: 'quick', name: '快棋 9×9 · 4 连', cfg: { size: 9, winLength: 4, firstPlayer: 1, turnSeconds: 0 } },
    { id: 'blitz', name: '限时 15 秒', cfg: { size: 15, winLength: 5, firstPlayer: 1, turnSeconds: 15 } },
    { id: 'grand', name: '大棋盘 19×19 · 6 连', cfg: { size: 19, winLength: 6, firstPlayer: 2, turnSeconds: 30 } },
  ],
  sanitize: sanitizeGomoku,
  describe(cfg) {
    const c = sanitizeGomoku(cfg || {}, GOMOKU_DEFAULTS);
    return `${c.size}×${c.size} 棋盘 · ${c.winLength} 连获胜 · ${gomokuFirst(c.firstPlayer)} · ${turnLabel(c.turnSeconds)}`;
  },
  createEngine(cfg) {
    return new GridGame(cfg, { sanitize: sanitizeGomoku, gravity: false });
  },
  tickMs: () => 0,
};

// ---------------------------------------------------------------------
// 2) 四子棋（重力掉落，cols × rows 非方形棋盘）
// ---------------------------------------------------------------------
const CONNECT4_DEFAULTS = { cols: 7, rows: 6, winLength: 4, firstPlayer: 1, turnSeconds: 0 };
const c4First = firstLabel(['红方先手', '黄方先手']);
function sanitizeConnect4(input = {}, base = CONNECT4_DEFAULTS) {
  const b = base || CONNECT4_DEFAULTS;
  const cols = intIn(input.cols, 6, 9, b.cols);
  const rows = intIn(input.rows, 5, 8, b.rows);
  const win = intIn(input.winLength, 3, 6, b.winLength);
  const winLength = Math.min(win, Math.max(cols, rows));
  const firstPlayer = Number(input.firstPlayer) === 0 || Number(input.firstPlayer) === 1 || Number(input.firstPlayer) === 2 ? Number(input.firstPlayer) : b.firstPlayer;
  const turnSeconds = intIn(input.turnSeconds, 0, 300, b.turnSeconds);
  return { cols, rows, winLength, firstPlayer, turnSeconds };
}

const connect4Def = {
  id: 'connect4',
  name: '四子棋',
  family: 'turn',
  familyName: '回合制',
  view: 'grid',
  tagline: '重力掉落 · 四子连线',
  desc: '轮流选择一列投放棋子，棋子落到该列最低空位；横、竖或斜线先连成指定子数者获胜。',
  tags: ['回合制', '棋类', '重力玩法'],
  seatNames: ['红方', '黄方'],
  fields: [
    { key: 'cols', label: '列数', type: 'select', options: [6, 7, 8].map((n) => ({ id: n, name: `${n} 列` })) },
    { key: 'rows', label: '行数（高度）', type: 'select', options: [5, 6, 7].map((n) => ({ id: n, name: `${n} 行` })) },
    { key: 'winLength', label: '连子数（获胜所需）', type: 'select', options: [3, 4, 5].map((n) => ({ id: n, name: `${n} 连` })) },
    firstField(['红方先手', '黄方先手']),
    turnField,
  ],
  defaults: { ...CONNECT4_DEFAULTS },
  presets: [
    { id: 'classic', name: '经典 7×6 · 4 连', cfg: { cols: 7, rows: 6, winLength: 4, firstPlayer: 1, turnSeconds: 0 } },
    { id: 'mini', name: '快局 6×5 · 3 连', cfg: { cols: 6, rows: 5, winLength: 3, firstPlayer: 1, turnSeconds: 0 } },
    { id: 'wide', name: '宽盘 8×7 · 5 连', cfg: { cols: 8, rows: 7, winLength: 5, firstPlayer: 1, turnSeconds: 30 } },
  ],
  sanitize: sanitizeConnect4,
  describe(cfg) {
    const c = sanitizeConnect4(cfg || {}, CONNECT4_DEFAULTS);
    return `${c.cols} 列 × ${c.rows} 行 · ${c.winLength} 连获胜 · ${c4First(c.firstPlayer)} · ${turnLabel(c.turnSeconds)}`;
  },
  createEngine(cfg) {
    return new GridGame(cfg, { sanitize: sanitizeConnect4, gravity: true });
  },
  tickMs: () => 0,
};

// ---------------------------------------------------------------------
// 3) 井字棋（3~5 路方阵连珠）
// ---------------------------------------------------------------------
const TTT_DEFAULTS = { size: 3, winLength: 3, firstPlayer: 1, turnSeconds: 0 };
const tttFirst = firstLabel(['黑棋先手', '白棋先手']);
const sanitizeTtt = makeSquareSanitize(TTT_DEFAULTS, { sizeChoices: [3, 4, 5], winMin: 3, winMax: 5 });

const tictactoeDef = {
  id: 'tictactoe',
  name: '井字棋',
  family: 'turn',
  familyName: '回合制',
  view: 'grid',
  tagline: '三子成线 · 极速对决',
  desc: '经典井字棋，默认 3×3 三连获胜；可扩展到 4×4 / 5×5 方阵，一局通常不到一分钟。',
  tags: ['回合制', '棋类', '轻量'],
  seatNames: ['黑棋', '白棋'],
  fields: [
    { key: 'size', label: '棋盘尺寸', type: 'select', options: [3, 4, 5].map((n) => ({ id: n, name: `${n}×${n}` })) },
    { key: 'winLength', label: '连子数（获胜所需）', type: 'select', options: [3, 4, 5].map((n) => ({ id: n, name: `${n} 连` })) },
    firstField(['黑棋先手', '白棋先手']),
    turnField,
  ],
  defaults: { ...TTT_DEFAULTS },
  presets: [
    { id: 'classic', name: '经典 3×3 · 3 连', cfg: { size: 3, winLength: 3, firstPlayer: 1, turnSeconds: 0 } },
    { id: 'square', name: '方阵 4×4 · 3 连', cfg: { size: 4, winLength: 3, firstPlayer: 1, turnSeconds: 0 } },
    { id: 'five', name: '五子 5×5 · 4 连', cfg: { size: 5, winLength: 4, firstPlayer: 1, turnSeconds: 15 } },
  ],
  sanitize: sanitizeTtt,
  describe(cfg) {
    const c = sanitizeTtt(cfg || {}, TTT_DEFAULTS);
    return `${c.size}×${c.size} 棋盘 · ${c.winLength} 连获胜 · ${tttFirst(c.firstPlayer)} · ${turnLabel(c.turnSeconds)}`;
  },
  createEngine(cfg) {
    return new GridGame(cfg, { sanitize: sanitizeTtt, gravity: false });
  },
  tickMs: () => 0,
};

// ---------------------------------------------------------------------
// 注册表
// ---------------------------------------------------------------------
const defs = [gomokuDef, connect4Def, tictactoeDef, reversiDef, snakeDef];
const byId = new Map(defs.map((d) => [d.id, d]));

function list() {
  return defs.map((d) => ({
    id: d.id,
    name: d.name,
    family: d.family,
    familyName: d.familyName,
    view: d.view,
    tagline: d.tagline,
    desc: d.desc,
    tags: d.tags || [],
    seatNames: d.seatNames || [],
    players: 2,
    fields: d.fields,
    presets: (d.presets || []).map((p) => ({ id: p.id, name: p.name, cfg: d.sanitize(p.cfg || {}, d.defaults) })),
    defaults: { ...d.defaults },
    summary: d.describe(d.defaults),
  }));
}

const registry = {
  get(id) {
    return byId.get(String(id || '')) || null;
  },
  has(id) {
    return byId.has(String(id || ''));
  },
  ids() {
    return defs.map((d) => d.id);
  },
  all() {
    return defs.slice();
  },
  defaultDef() {
    return defs[0];
  },
  list,
};

module.exports = { registry, defs, list, gomokuDef, connect4Def, tictactoeDef, reversiDef, snakeDef };
