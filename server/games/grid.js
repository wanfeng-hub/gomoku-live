'use strict';

/**
 * 通用「网格落子」引擎（服务端权威）
 * 覆盖一大类回合制网格游戏：五子棋 / 四子棋（重力掉落）/ 井字棋 等。
 * 坐标约定：board[y][x]，x = 0..cols-1（列），y = 0..rows-1（行）。
 * 胜负判定：任意方向（横 / 竖 / 两条斜线）连成 winLength 子即胜；棋盘落满为平局（winner = 3）。
 *
 * 插件契约（房间层只依赖这套接口）：
 *   reset(cfg?)        重开一局；传入 cfg 时同时应用新规则
 *   input(color, p)    处理玩家输入，p = { x, y }
 *   autoMove(color)    托管 / 超时自动行动（服务端代为落子）
 *   snapshot()         发给客户端的公开快照
 *   current / winner / moveCount / lastMove  对局公共状态
 */

const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;

/** 整数且落在区间内才接受，否则回退 fallback */
function intIn(value, min, max, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

class GridGame {
  /**
   * @param {object} cfg 规则配置（由各游戏插件的 sanitize 归一化）
   * @param {{ sanitize: Function, gravity?: boolean }} opts
   */
  constructor(cfg = {}, opts = {}) {
    this.sanitize = typeof opts.sanitize === 'function' ? opts.sanitize : (input, base) => ({ ...(base || {}), ...(input || {}) });
    this.gravityDefault = !!opts.gravity;
    this.cfg = null;
    this.reset(cfg);
  }

  _norm(cfg) {
    const input = cfg || {};
    const out = this.sanitize(input, this.cfg || null);
    const size = out.size;
    const cols = out.cols !== undefined ? out.cols : size;
    const rows = out.rows !== undefined ? out.rows : size;
    return {
      store: out,
      cols,
      rows,
      winLength: out.winLength,
      firstPlayer: out.firstPlayer,
      gravity: out.gravity !== undefined ? !!out.gravity : this.gravityDefault,
    };
  }

  reset(cfg) {
    if (cfg !== undefined) {
      const c = this._norm(cfg);
      this.cfg = c.store;
      this.cols = c.cols;
      this.rows = c.rows;
      this.winLength = c.winLength;
      this.firstPlayer = c.firstPlayer;
      this.gravity = c.gravity;
    }
    this.board = Array.from({ length: this.rows }, () => Array(this.cols).fill(EMPTY));
    this.starter = this.firstPlayer === 0 ? (Math.random() < 0.5 ? BLACK : WHITE) : this.firstPlayer;
    this.current = this.starter;
    this.winner = 0;       // 0 未结束 / 1 先手方胜 / 2 后手方胜 / 3 平局
    this.winLine = [];     // 获胜连线的坐标（长度 = winLength）
    this.lastMove = null;  // { x, y, color, auto? }
    this.moveCount = 0;
  }

  get size() {
    return this.cols === this.rows ? this.cols : 0;
  }

  get isOver() {
    return this.winner !== 0;
  }

  /** 在指定列找到重力模式下的落点行号（无空位返回 -1） */
  _dropRow(x) {
    for (let r = this.rows - 1; r >= 0; r -= 1) {
      if (this.board[r][x] === EMPTY) return r;
    }
    return -1;
  }

  place(color, x, y) {
    if (this.winner !== 0) return { ok: false, reason: '对局已结束' };
    if (color !== this.current) return { ok: false, reason: '还没轮到你落子' };
    if (!Number.isInteger(x)) return { ok: false, reason: '坐标非法' };
    const { cols, rows } = this;
    let py = y;
    if (this.gravity) {
      if (x < 0 || x >= cols) return { ok: false, reason: '落子超出棋盘' };
      py = this._dropRow(x);
      if (py === -1) return { ok: false, reason: '该列已满' };
    } else {
      if (!Number.isInteger(y)) return { ok: false, reason: '坐标非法' };
      if (x < 0 || x >= cols || y < 0 || y >= rows) return { ok: false, reason: '落子超出棋盘' };
      if (this.board[y][x] !== EMPTY) return { ok: false, reason: '该位置已有棋子' };
    }

    this.board[py][x] = color;
    this.lastMove = { x, y: py, color };
    this.moveCount += 1;

    const line = this._findWinLine(x, py, color);
    if (line) {
      this.winner = color;
      this.winLine = line;
      return { ok: true, x, y: py, winLine: line };
    }
    if (this.moveCount === cols * rows) {
      this.winner = 3;
      return { ok: true, x, y: py, draw: true };
    }
    this.current = color === BLACK ? WHITE : BLACK;
    return { ok: true, x, y: py };
  }

  _findWinLine(x, y, color) {
    const { cols, rows, board } = this;
    const need = this.winLength;
    if (need <= 1) return [{ x, y }];
    const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (const [dx, dy] of dirs) {
      const cells = [{ x, y }];
      for (const sign of [1, -1]) {
        let nx = x + dx * sign;
        let ny = y + dy * sign;
        while (nx >= 0 && nx < cols && ny >= 0 && ny < rows && board[ny][nx] === color) {
          if (sign === 1) cells.push({ x: nx, y: ny });
          else cells.unshift({ x: nx, y: ny });
          nx += dx * sign;
          ny += dy * sign;
        }
      }
      if (cells.length >= need) {
        const center = cells.findIndex((c) => c.x === x && c.y === y);
        const start = Math.min(Math.max(center - Math.floor((need - 1) / 2), 0), cells.length - need);
        return cells.slice(start, start + need);
      }
    }
    return null;
  }

  /** 统一输入入口：网格类游戏坐标为 { x, y }（重力模式只看 x） */
  input(color, payload = {}) {
    return this.place(color, payload.x, payload.y);
  }

  /** 超时 / 托管：随机挑一个合法位置落子 */
  autoMove(color) {
    if (this.winner !== 0) return { ok: false, reason: '对局已结束' };
    if (color !== this.current) return { ok: false, reason: '还没轮到该方' };
    const cands = [];
    if (this.gravity) {
      for (let c = 0; c < this.cols; c += 1) {
        const r = this._dropRow(c);
        if (r !== -1) cands.push({ x: c, y: r });
      }
    } else {
      for (let y = 0; y < this.rows; y += 1) {
        for (let x = 0; x < this.cols; x += 1) {
          if (this.board[y][x] === EMPTY) cands.push({ x, y });
        }
      }
    }
    if (!cands.length) return { ok: false, reason: '无处落子' };
    const cell = cands[Math.floor(Math.random() * cands.length)];
    const res = this.place(color, cell.x, cell.y);
    if (res.ok && this.lastMove) this.lastMove.auto = true;
    return res;
  }

  snapshot() {
    return {
      kind: 'grid',
      cols: this.cols,
      rows: this.rows,
      size: this.size,
      winLength: this.winLength,
      firstPlayer: this.starter,
      gravity: this.gravity,
      board: this.board.map((row) => row.slice()),
      current: this.current,
      winner: this.winner,
      winLine: this.winLine.map((p) => ({ ...p })),
      lastMove: this.lastMove ? { ...this.lastMove } : null,
      moveCount: this.moveCount,
    };
  }
}

module.exports = { GridGame, intIn, EMPTY, BLACK, WHITE };
