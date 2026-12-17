'use strict';

/**
 * 黑白棋（Reversi / Othello）引擎 + 游戏插件定义
 * 与「连珠类」不同的回合制机制：落子必须夹住并翻转对方棋子，无可下位置自动跳过，
 * 双方都无子可下时按棋子数定胜负 —— 用来验证插件契约不只适用于「N 连」规则。
 */

const { intIn } = require('./grid');

const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

const DEFAULTS = { size: 8, firstPlayer: 1, turnSeconds: 0 };
const SEAT_NAMES = ['黑棋', '白棋'];

const firstPlayerOptions = [
  { id: 1, name: '黑棋先手' },
  { id: 2, name: '白棋先手' },
  { id: 0, name: '随机先手' },
];
const turnOptions = [
  { id: 0, name: '不限时' },
  { id: 15, name: '15 秒' },
  { id: 30, name: '30 秒' },
  { id: 60, name: '60 秒' },
];
const firstLabel = (v) => (v === 1 ? '黑棋先手' : v === 2 ? '白棋先手' : '随机先手');
const turnLabel = (v) => (v > 0 ? `每步 ${v} 秒` : '不限时');

function sanitize(input = {}, base = DEFAULTS) {
  const b = base || DEFAULTS;
  const size = intIn(input.size, 6, 12, b.size);
  const rawFirst = Number(input.firstPlayer);
  const firstPlayer = rawFirst === 0 || rawFirst === 1 || rawFirst === 2 ? rawFirst : b.firstPlayer;
  const turnSeconds = intIn(input.turnSeconds, 0, 300, b.turnSeconds);
  return { size, firstPlayer, turnSeconds };
}

class ReversiGame {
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
    this.board = Array.from({ length: n }, () => Array(n).fill(EMPTY));
    const c = Math.floor(n / 2);
    // 标准开局：中央 2×2 交叉摆放
    this.board[c - 1][c - 1] = WHITE;
    this.board[c][c] = WHITE;
    this.board[c - 1][c] = BLACK;
    this.board[c][c - 1] = BLACK;
    this.firstPlayer = this.cfg.firstPlayer;
    this.starter = this.firstPlayer === 0 ? (Math.random() < 0.5 ? BLACK : WHITE) : this.firstPlayer;
    this.current = this.starter;
    this.winner = 0;
    this.winLine = [];
    this.lastMove = null;
    this.moveCount = 0;
    this.passed = false; // 上一步后对手无子可下，跳过轮到另一方
    this.legal = [];
    this.counts = { 1: 0, 2: 0 };
    this._refreshLegal();
    this._count();
  }

  get isOver() {
    return this.winner !== 0;
  }

  _inBounds(x, y) {
    return x >= 0 && x < this.size && y >= 0 && y < this.size;
  }

  _flipsFor(color, x, y) {
    if (!this._inBounds(x, y) || this.board[y][x] !== EMPTY) return null;
    const opp = color === BLACK ? WHITE : BLACK;
    const flips = [];
    for (const [dx, dy] of DIRS) {
      let nx = x + dx;
      let ny = y + dy;
      const line = [];
      while (this._inBounds(nx, ny) && this.board[ny][nx] === opp) {
        line.push({ x: nx, y: ny });
        nx += dx;
        ny += dy;
      }
      if (line.length && this._inBounds(nx, ny) && this.board[ny][nx] === color) flips.push(...line);
    }
    return flips.length ? flips : null;
  }

  _legalFor(color) {
    const out = [];
    for (let y = 0; y < this.size; y += 1) {
      for (let x = 0; x < this.size; x += 1) {
        const flips = this._flipsFor(color, x, y);
        if (flips) out.push({ x, y, flips: flips.length });
      }
    }
    return out;
  }

  _refreshLegal() {
    this.legal = this._legalFor(this.current);
  }

  _count() {
    let a = 0;
    let b = 0;
    for (const row of this.board) {
      for (const v of row) {
        if (v === BLACK) a += 1;
        else if (v === WHITE) b += 1;
      }
    }
    this.counts = { 1: a, 2: b };
    return this.counts;
  }

  _finish() {
    const { 1: a, 2: b } = this._count();
    this.winner = a === b ? 3 : a > b ? BLACK : WHITE;
    this.legal = [];
  }

  place(color, x, y) {
    if (this.winner !== 0) return { ok: false, reason: '对局已结束' };
    if (color !== this.current) return { ok: false, reason: '还没轮到你落子' };
    if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: false, reason: '坐标非法' };
    if (!this._inBounds(x, y)) return { ok: false, reason: '落子超出棋盘' };
    const flips = this._flipsFor(color, x, y);
    if (!flips) return { ok: false, reason: '此处必须夹住并翻转对方棋子' };

    this.board[y][x] = color;
    for (const p of flips) this.board[p.y][p.x] = color;
    this.lastMove = { x, y, color, flips: flips.map((p) => ({ ...p })) };
    this.moveCount += 1;
    this.passed = false;
    this._count();

    const opp = color === BLACK ? WHITE : BLACK;
    const next = this._legalFor(opp);
    if (next.length) {
      this.current = opp;
    } else {
      const again = this._legalFor(color);
      if (!again.length) {
        this._finish();
        return { ok: true, x, y, flips: this.lastMove.flips };
      }
      // 对手无处可下：继续由当前玩家落子
      this.passed = true;
    }
    this._refreshLegal();
    if (!this.legal.length) this._finish();
    return { ok: true, x, y, flips: this.lastMove.flips };
  }

  input(color, payload = {}) {
    return this.place(color, payload.x, payload.y);
  }

  autoMove(color) {
    if (this.winner !== 0) return { ok: false, reason: '对局已结束' };
    if (color !== this.current) return { ok: false, reason: '还没轮到该方' };
    if (!this.legal.length) this._refreshLegal();
    if (!this.legal.length) return { ok: false, reason: '无处落子' };
    const cell = this.legal[Math.floor(Math.random() * this.legal.length)];
    const res = this.place(color, cell.x, cell.y);
    if (res.ok && this.lastMove) this.lastMove.auto = true;
    return res;
  }

  snapshot() {
    return {
      kind: 'grid',
      variant: 'reversi',
      cols: this.size,
      rows: this.size,
      size: this.size,
      winLength: 0,
      firstPlayer: this.starter,
      gravity: false,
      board: this.board.map((row) => row.slice()),
      current: this.current,
      winner: this.winner,
      winLine: [],
      lastMove: this.lastMove ? { ...this.lastMove, flips: this.lastMove.flips.map((p) => ({ ...p })) } : null,
      moveCount: this.moveCount,
      legal: this.legal.map((m) => ({ x: m.x, y: m.y })),
      counts: { ...this.counts },
      passed: this.passed,
    };
  }
}

const reversiDef = {
  id: 'reversi',
  name: '黑白棋',
  family: 'turn',
  familyName: '回合制',
  view: 'grid',
  tagline: '夹击翻转 · 终局数子',
  desc: '经典黑白棋：落子必须夹住并翻转对方棋子，无处可下自动跳过，双方都无子可下时棋子多者获胜。',
  tags: ['回合制', '棋类', '策略'],
  seatNames: SEAT_NAMES,
  fields: [
    { key: 'size', label: '棋盘尺寸', type: 'select', options: [6, 8, 10].map((n) => ({ id: n, name: `${n}×${n}` })) },
    { key: 'firstPlayer', label: '先手', type: 'select', options: firstPlayerOptions },
    { key: 'turnSeconds', label: '每步限时（超时自动落子）', type: 'select', options: turnOptions },
  ],
  defaults: { ...DEFAULTS },
  presets: [
    { id: 'classic', name: '标准 8×8', cfg: { size: 8, firstPlayer: 1, turnSeconds: 0 } },
    { id: 'quick', name: '快局 6×6', cfg: { size: 6, firstPlayer: 1, turnSeconds: 0 } },
    { id: 'blitz', name: '10×10 · 限时 30 秒', cfg: { size: 10, firstPlayer: 1, turnSeconds: 30 } },
  ],
  sanitize,
  describe(cfg) {
    const c = sanitize(cfg, DEFAULTS);
    return `${c.size}×${c.size} 棋盘 · ${firstLabel(c.firstPlayer)} · ${turnLabel(c.turnSeconds)}`;
  },
  createEngine(cfg) {
    return new ReversiGame(cfg);
  },
  tickMs: () => 0,
};

module.exports = { ReversiGame, reversiDef, sanitizeReversi: sanitize };
