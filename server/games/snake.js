'use strict';

/**
 * 双人贪吃蛇引擎 + 游戏插件定义（实时对战家族）
 * 服务端按固定间隔 tick 推进；玩家输入只改变方向（排队一步），无需等待回合。
 * 契约与回合制引擎一致（reset / input / snapshot / winner），额外提供 tick() 与 tickMs 配置。
 */

const { intIn } = require('./grid');

const DIRS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
const DIR_NAMES = Object.keys(DIRS);

const DEFAULTS = { size: 19, speedMs: 110, wrap: 0 };
const SEAT_NAMES = ['青蛇', '橙蛇'];
const SPEED_OPTIONS = [
  { id: 80, name: '疾速 80ms' },
  { id: 110, name: '标准 110ms' },
  { id: 150, name: '悠闲 150ms' },
  { id: 200, name: '慢速 200ms' },
];

function sanitize(input = {}, base = DEFAULTS) {
  const b = base || DEFAULTS;
  const size = intIn(input.size, 11, 31, b.size);
  const speedMs = intIn(input.speedMs, 50, 400, b.speedMs);
  const rawWrap = Number(input.wrap);
  const wrap = rawWrap === 0 || rawWrap === 1 ? rawWrap : b.wrap;
  return { size, speedMs, wrap };
}

const speedLabel = (v) => {
  const hit = SPEED_OPTIONS.find((o) => o.id === v);
  return hit ? hit.name : `${v}ms`;
};

class SnakeGame {
  constructor(cfg = {}) {
    this.cfg = null;
    this.reset(cfg);
  }

  reset(cfg) {
    if (cfg !== undefined) this.cfg = sanitize(cfg, this.cfg || DEFAULTS);
    const n = this.cfg.size;
    this.size = n;
    this.cols = n;
    this.rows = n;
    this.speedMs = this.cfg.speedMs;
    this.wrap = !!this.cfg.wrap;
    const mid = Math.floor(n / 2);
    const y1 = mid - 2;
    const y2 = mid + 2;
    this.snakes = [
      { color: 1, body: [{ x: 2, y: y1 }, { x: 1, y: y1 }, { x: 0, y: y1 }], dir: 'right', nextDir: 'right', alive: true, score: 0 },
      { color: 2, body: [{ x: n - 3, y: y2 }, { x: n - 2, y: y2 }, { x: n - 1, y: y2 }], dir: 'left', nextDir: 'left', alive: true, score: 0 },
    ];
    this.firstPlayer = 1;
    this.starter = 1;
    this.current = 0; // 实时对战没有当前回合
    this.winner = 0;
    this.winLine = [];
    this.lastMove = null;
    this.moveCount = 0;
    this.winnerReason = '';
    this.eatSeq = 0;
    this.lastEat = null;
    this.food = null;
    this._spawnFood();
  }

  get isOver() {
    return this.winner !== 0;
  }

  _occupied() {
    const set = new Set();
    for (const s of this.snakes) {
      for (const p of s.body) set.add(`${p.x},${p.y}`);
    }
    return set;
  }

  _spawnFood() {
    const occ = this._occupied();
    const free = [];
    for (let y = 0; y < this.rows; y += 1) {
      for (let x = 0; x < this.cols; x += 1) {
        if (!occ.has(`${x},${y}`)) free.push({ x, y });
      }
    }
    this.food = free.length ? free[Math.floor(Math.random() * free.length)] : null;
  }

  /** 玩家输入：{ dir: 'up'|'down'|'left'|'right' } */
  input(color, payload = {}) {
    const dir = payload.dir;
    if (!DIRS[dir]) return { ok: false, reason: '非法方向' };
    if (this.winner !== 0) return { ok: false, reason: '对局已结束' };
    const snake = this.snakes.find((s) => s.color === color);
    if (!snake || !snake.alive) return { ok: false, reason: '你已出局' };
    if (OPPOSITE[snake.nextDir] === dir && snake.body.length > 1) return { ok: false, reason: '不能掉头' };
    snake.nextDir = dir;
    return { ok: true, dir };
  }

  /** 推进一个 tick（由房间层的定时器调用） */
  tick() {
    if (this.winner !== 0) return { ok: false, reason: '对局已结束' };
    const n = this.cols;
    const alive = this.snakes.filter((s) => s.alive);
    for (const s of alive) {
      if (OPPOSITE[s.dir] !== s.nextDir) s.dir = s.nextDir;
    }

    const moves = alive.map((s) => {
      const d = DIRS[s.dir];
      let nx = s.body[0].x + d.x;
      let ny = s.body[0].y + d.y;
      if (this.wrap) {
        nx = (nx + n) % n;
        ny = (ny + n) % n;
      }
      const eats = !!(this.food && nx === this.food.x && ny === this.food.y);
      return { snake: s, nx, ny, eats };
    });

    // 本 tick 结束后仍然占用的格子：长度即将 +1（吃到食物）的蛇尾不腾出
    const occupied = new Set();
    for (const s of this.snakes) {
      if (!s.alive) { // 已出局的蛇身保留为障碍
        for (const p of s.body) occupied.add(`${p.x},${p.y}`);
        continue;
      }
      const willGrow = moves.some((m) => m.snake === s && m.eats);
      s.body.forEach((p, i) => {
        const isTail = i === s.body.length - 1;
        if (isTail && !willGrow) return;
        occupied.add(`${p.x},${p.y}`);
      });
    }

    const deaths = [];
    for (const m of moves) {
      let reason = '';
      if (!this.wrap && (m.nx < 0 || m.nx >= n || m.ny < 0 || m.ny >= n)) reason = '撞墙';
      else if (occupied.has(`${m.nx},${m.ny}`)) reason = '撞到蛇身';
      if (reason) deaths.push({ snake: m.snake, reason });
    }
    if (moves.length === 2) {
      const [a, b] = moves;
      if (a.nx === b.nx && a.ny === b.ny) {
        for (const m of moves) {
          if (!deaths.some((d) => d.snake === m.snake)) deaths.push({ snake: m.snake, reason: '两蛇迎头相撞' });
        }
      }
    }

    for (const d of deaths) {
      d.snake.alive = false;
      d.snake.deathReason = d.reason;
    }

    for (const m of moves) {
      if (deaths.some((d) => d.snake === m.snake)) continue;
      const s = m.snake;
      s.body.unshift({ x: m.nx, y: m.ny });
      if (m.eats) {
        s.score += 1;
        this.eatSeq += 1;
        this.lastEat = { x: m.nx, y: m.ny, color: s.color, seq: this.eatSeq };
        this._spawnFood();
      } else {
        s.body.pop();
      }
    }

    this.moveCount += 1;
    const stillAlive = this.snakes.filter((s) => s.alive);
    if (deaths.length) {
      if (stillAlive.length === 1) {
        this.winner = stillAlive[0].color;
        this.winnerReason = `${SEAT_NAMES[this.winner - 1]}获胜`;
      } else {
        this.winner = 3;
        this.winnerReason = deaths.map((d) => `${SEAT_NAMES[d.snake.color - 1]}${d.reason}`).join('，');
      }
    } else if (!this.food) {
      this.winner = 3;
      this.winnerReason = '棋盘已被填满';
    }
    return { ok: true, ate: moves.some((m) => m.eats), deaths: deaths.length, winner: this.winner };
  }

  snapshot() {
    return {
      kind: 'snake',
      cols: this.cols,
      rows: this.rows,
      size: this.size,
      speedMs: this.speedMs,
      tickMs: this.speedMs,
      wrap: this.wrap,
      snakes: this.snakes.map((s) => ({
        color: s.color,
        dir: s.dir,
        nextDir: s.nextDir,
        alive: s.alive,
        score: s.score,
        body: s.body.map((p) => ({ x: p.x, y: p.y })),
      })),
      food: this.food ? { ...this.food } : null,
      current: 0,
      winner: this.winner,
      winLine: [],
      lastMove: null,
      moveCount: this.moveCount,
      winnerReason: this.winnerReason || '',
      eatSeq: this.eatSeq,
      lastEat: this.lastEat ? { ...this.lastEat } : null,
    };
  }
}

const snakeDef = {
  id: 'snake',
  name: '双人贪吃蛇',
  family: 'realtime',
  familyName: '实时对战',
  view: 'snake',
  tagline: '实时对抗 · 吃果成长',
  desc: '服务端按固定节奏推进的双人贪吃蛇：吃果实变长得分，撞墙、撞蛇身或迎头相撞即出局，可切换穿墙循环规则。',
  tags: ['实时对战', '反应', '休闲'],
  seatNames: SEAT_NAMES,
  fields: [
    { key: 'size', label: '竞技场尺寸', type: 'select', options: [15, 19, 23, 27].map((n) => ({ id: n, name: `${n}×${n}` })) },
    { key: 'speedMs', label: '移动节奏（每步间隔）', type: 'select', options: SPEED_OPTIONS },
    { key: 'wrap', label: '边界规则', type: 'select', options: [{ id: 0, name: '撞墙淘汰' }, { id: 1, name: '穿墙循环' }] },
  ],
  defaults: { ...DEFAULTS },
  presets: [
    { id: 'classic', name: '标准 19×19', cfg: { size: 19, speedMs: 110, wrap: 0 } },
    { id: 'blitz', name: '疾速 15×15', cfg: { size: 15, speedMs: 80, wrap: 0 } },
    { id: 'wrap', name: '穿墙 23×23', cfg: { size: 23, speedMs: 110, wrap: 1 } },
    { id: 'chill', name: '悠闲慢速 27×27', cfg: { size: 27, speedMs: 200, wrap: 0 } },
  ],
  sanitize,
  describe(cfg) {
    const c = sanitize(cfg, DEFAULTS);
    return `${c.size}×${c.size} 竞技场 · ${speedLabel(c.speedMs)} · ${c.wrap ? '穿墙循环' : '撞墙淘汰'}`;
  },
  createEngine(cfg) {
    return new SnakeGame(cfg);
  },
  tickMs(cfg) {
    return sanitize(cfg, DEFAULTS).speedMs;
  },
};

module.exports = { SnakeGame, snakeDef, sanitizeSnake: sanitize, DIR_NAMES };
