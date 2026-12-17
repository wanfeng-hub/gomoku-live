'use strict';

// 五子棋规则引擎（服务端权威）
// 坐标约定：board[y][x]，x 为列（0..size-1），y 为行（0..size-1）
// 规则参数（棋盘尺寸 / 连珠数 / 先手）由创作区「底层逻辑」实时下发，每局开始时重置生效
const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;

const DEFAULT_CFG = { size: 15, winLength: 5, firstPlayer: BLACK };

function sanitizeCfg(cfg = {}) {
  const rawSize = Number(cfg.size);
  const size = Number.isInteger(rawSize) && rawSize >= 5 && rawSize <= 25 ? rawSize : DEFAULT_CFG.size;
  const rawWin = Number(cfg.winLength);
  let winLength = Number.isInteger(rawWin) ? rawWin : DEFAULT_CFG.winLength;
  winLength = Math.min(Math.max(winLength, 3), Math.min(size, 8));
  const rawFirst = Number(cfg.firstPlayer);
  const firstPlayer = rawFirst === WHITE || rawFirst === 0 ? rawFirst : BLACK; // 0 = 每局随机
  return { size, winLength, firstPlayer };
}

class Gomoku {
  constructor(cfg = {}) {
    const c = sanitizeCfg(cfg);
    this.size = c.size;
    this.winLength = c.winLength;
    this.firstPlayer = c.firstPlayer; // 配置：1 黑先 / 2 白先 / 0 随机
    this.starter = BLACK;             // 本局实际先手
    this.reset();
  }

  /** 仅更新配置，不重开对局 */
  configure(cfg = {}) {
    const c = sanitizeCfg({
      size: cfg.size !== undefined ? cfg.size : this.size,
      winLength: cfg.winLength !== undefined ? cfg.winLength : this.winLength,
      firstPlayer: cfg.firstPlayer !== undefined ? cfg.firstPlayer : this.firstPlayer,
    });
    this.size = c.size;
    this.winLength = c.winLength;
    this.firstPlayer = c.firstPlayer;
  }

  /** 重开一局；传入 cfg 时同时应用新规则 */
  reset(cfg) {
    if (cfg) this.configure(cfg);
    const n = this.size;
    this.board = Array.from({ length: n }, () => Array(n).fill(EMPTY));
    this.starter = this.firstPlayer === 0 ? (Math.random() < 0.5 ? BLACK : WHITE) : this.firstPlayer;
    this.current = this.starter;
    this.winner = 0;      // 0=未结束, 1=黑胜, 2=白胜, 3=平局
    this.winLine = [];    // 胜负连线坐标（长度 = 连珠数）
    this.lastMove = null; // {x, y, color, auto?}
    this.moveCount = 0;
  }

  get isOver() {
    return this.winner !== 0;
  }

  // 校验并执行一步落子。返回 { ok, reason, winLine }
  play(x, y, color) {
    const N = this.size;
    if (this.winner !== 0) return { ok: false, reason: '对局已结束' };
    if (color !== this.current) return { ok: false, reason: '还没轮到你落子' };
    if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: false, reason: '坐标非法' };
    if (x < 0 || x >= N || y < 0 || y >= N) return { ok: false, reason: '落子超出棋盘' };
    if (this.board[y][x] !== EMPTY) return { ok: false, reason: '该位置已有棋子' };

    this.board[y][x] = color;
    this.lastMove = { x, y, color };
    this.moveCount += 1;

    const line = this._findWinLine(x, y, color);
    if (line) {
      this.winner = color;
      this.winLine = line;
      return { ok: true, winLine: line };
    }

    if (this.moveCount === N * N) {
      this.winner = 3;
      return { ok: true, draw: true };
    }

    this.current = color === BLACK ? WHITE : BLACK;
    return { ok: true };
  }

  _findWinLine(x, y, color) {
    const N = this.size;
    const need = this.winLength;
    if (need <= 1) return [{ x, y }];
    const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (const [dx, dy] of dirs) {
      const cells = [{ x, y }];
      for (const sign of [1, -1]) {
        let nx = x + dx * sign;
        let ny = y + dy * sign;
        while (nx >= 0 && nx < N && ny >= 0 && ny < N && this.board[ny][nx] === color) {
          if (sign === 1) cells.push({ x: nx, y: ny });
          else cells.unshift({ x: nx, y: ny });
          nx += dx * sign;
          ny += dy * sign;
        }
      }
      if (cells.length >= need) {
        // 取包含刚落子点在内、恰好 need 个的连线用于高亮
        const center = cells.findIndex((c) => c.x === x && c.y === y);
        const start = Math.min(Math.max(center - Math.floor((need - 1) / 2), 0), cells.length - need);
        return cells.slice(start, start + need);
      }
    }
    return null;
  }

  // 发给客户端的公开快照（不暴露内部实现）
  snapshot() {
    return {
      board: this.board.map((row) => row.slice()),
      current: this.current,
      winner: this.winner,
      winLine: this.winLine.map((p) => ({ ...p })),
      lastMove: this.lastMove ? { ...this.lastMove } : null,
      moveCount: this.moveCount,
      size: this.size,
      winLength: this.winLength,
      firstPlayer: this.starter,
    };
  }
}

module.exports = { Gomoku, sanitizeCfg, DEFAULT_CFG, BLACK, WHITE, EMPTY };
