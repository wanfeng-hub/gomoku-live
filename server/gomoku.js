'use strict';

// 五子棋规则引擎（服务端权威）
// 坐标约定：board[y][x]，x 为列（0..14），y 为行（0..14）
const SIZE = 15;
const EMPTY = 0;
const BLACK = 1;
const WHITE = 2;

class Gomoku {
  constructor() {
    this.reset();
  }

  reset() {
    this.board = Array.from({ length: SIZE }, () => Array(SIZE).fill(EMPTY));
    this.current = BLACK; // 黑棋先手
    this.winner = 0;      // 0=未结束, 1=黑胜, 2=白胜, 3=平局
    this.winLine = [];    // 胜负连线坐标
    this.lastMove = null; // {x, y, color}
    this.moveCount = 0;
  }

  get isOver() {
    return this.winner !== 0;
  }

  // 校验并执行一步落子。返回 { ok, reason, winLine }
  play(x, y, color) {
    if (this.winner !== 0) return { ok: false, reason: '对局已结束' };
    if (color !== this.current) return { ok: false, reason: '还没轮到你落子' };
    if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: false, reason: '坐标非法' };
    if (x < 0 || x >= SIZE || y < 0 || y >= SIZE) return { ok: false, reason: '落子超出棋盘' };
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

    if (this.moveCount === SIZE * SIZE) {
      this.winner = 3;
      return { ok: true, draw: true };
    }

    this.current = color === BLACK ? WHITE : BLACK;
    return { ok: true };
  }

  _findWinLine(x, y, color) {
    const dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (const [dx, dy] of dirs) {
      const cells = [{ x, y }];
      for (const sign of [1, -1]) {
        let nx = x + dx * sign;
        let ny = y + dy * sign;
        while (nx >= 0 && nx < SIZE && ny >= 0 && ny < SIZE && this.board[ny][nx] === color) {
          cells.push({ x: nx, y: ny });
          nx += dx * sign;
          ny += dy * sign;
        }
      }
      if (cells.length >= 5) {
        // 取恰好 5 连用于高亮
        return cells.slice(0, 5);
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
    };
  }
}

module.exports = { Gomoku, SIZE, BLACK, WHITE, EMPTY };
