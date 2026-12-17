'use strict';

/**
 * 房间与对局编排（与具体玩法解耦）
 * - 通过游戏注册表按 gameId 创建引擎；规则从创作区实时读取
 * - 回合制家族（family = 'turn'）：步时倒计时，超时由服务端 autoMove 自动行动
 * - 实时家族（family = 'realtime'）：固定间隔 tick 推进，玩家输入只改方向/操作
 * - 匹配、分享链接、断线重连、再来一局、维护开关、逻辑热更新对各游戏类型一致
 */

const { registry: defaultRegistry } = require('./games');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉易混淆字符
const RECONNECT_WINDOW_MS = 60 * 1000;
const ROOM_TTL_MS = 30 * 60 * 1000; // 空房间 30 分钟后回收
const PAUSED_MSG = '服务器维护中（已暂停新对局），请稍后再试';

class RoomManager {
  constructor(io, opts = {}) {
    this.io = io;
    this.registry = opts.registry || defaultRegistry;
    this.getLogic = typeof opts.getLogic === 'function' ? opts.getLogic : () => ({});
    this.rooms = new Map();         // code -> room
    this.byToken = new Map();       // playerToken -> { code, seat }
    this.retreatTimers = new Map(); // `${code}:${seat}` -> Timeout
    this.socketIndex = new Map();   // socket.id -> { code, seat }
    this.paused = false;            // 维护开关：暂停新对局
  }

  _generateCode() {
    let code;
    do {
      code = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    } while (this.rooms.has(code));
    return code;
  }

  _cfgFor(room) {
    const cfg = this.getLogic(room.gameId);
    return cfg && typeof cfg === 'object' ? cfg : room.def.defaults;
  }

  _summary(room) {
    try {
      return room.def.describe(room.game && room.game.cfg ? room.game.cfg : this._cfgFor(room));
    } catch (_) {
      return '';
    }
  }

  // ---------- 计时器：步时（回合制） / 心跳 tick（实时） ----------
  _clearTurnTimer(room) {
    if (room?.turnTimer) {
      clearTimeout(room.turnTimer);
      room.turnTimer = null;
    }
  }

  _clearTickTimer(room) {
    if (room?.tickTimer) {
      clearInterval(room.tickTimer);
      room.tickTimer = null;
    }
  }

  _clearTimers(room) {
    this._clearTurnTimer(room);
    this._clearTickTimer(room);
  }

  _resetGame(room) {
    this._clearTimers(room);
    room.game.reset(this._cfgFor(room));
    room.turnSeq = (room.turnSeq || 0) + 1;
  }

  _armTurnTimer(room) {
    this._clearTurnTimer(room);
    if (room.def.family !== 'turn') return;
    if (room.status !== 'playing') return;
    const cfg = this._cfgFor(room);
    const sec = Number(cfg.turnSeconds) || 0;
    if (sec <= 0) return;
    const seq = room.turnSeq || 0;
    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      if (this.rooms.get(room.code) !== room || room.status !== 'playing' || (room.turnSeq || 0) !== seq) return;
      const color = room.game.current;
      const res = room.game.autoMove(color);
      if (!res || !res.ok) return;
      if (room.game.winner !== 0) {
        room.status = 'finished';
        this._clearTimers(room);
      }
      this.io.to(room.code).emit('turn-timeout', { color, x: res.x, y: res.y, pass: !!res.pass, gameId: room.gameId });
      this.broadcast(room);
      if (room.status === 'playing') this._armTurnTimer(room);
    }, sec * 1000);
    room.turnTimer.unref?.();
  }

  _startTick(room) {
    this._clearTickTimer(room);
    const cfg = this._cfgFor(room);
    const ms = Math.max(30, Number(room.def.tickMs(cfg)) || 120);
    const seq = room.turnSeq || 0;
    room.tickTimer = setInterval(() => {
      if (this.rooms.get(room.code) !== room || room.status !== 'playing' || (room.turnSeq || 0) !== seq) {
        this._clearTickTimer(room);
        return;
      }
      const res = room.game.tick();
      if (!res || res.ok === false) return;
      if (room.game.winner !== 0) {
        room.status = 'finished';
        this._clearTimers(room);
      }
      this.broadcast(room);
    }, ms);
    room.tickTimer.unref?.();
  }

  _startGame(room) {
    this._clearTimers(room);
    room.game.reset(this._cfgFor(room));
    room.turnSeq = (room.turnSeq || 0) + 1;
    room.status = 'playing';
    room.seats.forEach((s) => { if (s) s.ready = false; });
    const cfg = this._cfgFor(room);
    this.io.to(room.code).emit('game-start', {
      gameId: room.gameId,
      name: room.def.name,
      family: room.def.family,
      summary: this._summary(room),
      turnSeconds: room.def.family === 'turn' ? Number(cfg.turnSeconds) || 0 : 0,
      tickMs: room.def.family === 'realtime' ? Number(room.def.tickMs(cfg)) || 0 : 0,
    });
    if (room.def.family === 'realtime') this._startTick(room);
    else this._armTurnTimer(room);
  }

  _newRoom(host, def) {
    const code = this._generateCode();
    const room = {
      code,
      gameId: def.id,
      def,
      seats: [
        { token: host.token, name: host.name, color: 1, connected: true, socketId: host.socketId, ready: false },
        null,
      ],
      game: def.createEngine(this.getLogic(def.id) || def.defaults),
      status: 'waiting', // waiting | playing | finished
      createdAt: Date.now(),
      lastActive: Date.now(),
      turnTimer: null,
      tickTimer: null,
      turnSeq: 0,
    };
    this.rooms.set(code, room);
    this.byToken.set(host.token, { code, seat: 0 });
    this._bindSocket(host.socketId, code, 0);
    return room;
  }

  _bindSocket(socketId, code, seat) {
    this.socketIndex.set(socketId, { code, seat });
    const room = this.rooms.get(code);
    if (room) this.io.sockets.sockets.get(socketId)?.join(code);
  }

  _cancelRetreat(code, seat) {
    const key = `${code}:${seat}`;
    const timer = this.retreatTimers.get(key);
    if (timer) {
      clearTimeout(timer);
      this.retreatTimers.delete(key);
    }
  }

  _scheduleRetreat(code, seat) {
    const key = `${code}:${seat}`;
    this._cancelRetreat(code, seat);
    const timer = setTimeout(() => {
      this.retreatTimers.delete(key);
      const room = this.rooms.get(code);
      if (!room || !room.seats[seat] || room.seats[seat].connected) return;
      if (room.status === 'waiting') {
        const token = room.seats[seat].token;
        room.seats[seat] = null;
        this.byToken.delete(token);
        this.broadcast(room);
      } else {
        this.io.to(code).emit('room-dissolved', { reason: '对手长时间未重连，房间已解散' });
        this._deleteRoom(code);
      }
    }, RECONNECT_WINDOW_MS);
    timer.unref?.();
    this.retreatTimers.set(key, timer);
  }

  _deleteRoom(code) {
    const room = this.rooms.get(code);
    if (!room) return;
    this._clearTimers(room);
    room.seats.forEach((s, i) => {
      if (s) this.byToken.delete(s.token);
      this._cancelRetreat(code, i);
    });
    for (const [socketId, info] of this.socketIndex) {
      if (info.code === code) this.socketIndex.delete(socketId);
    }
    this.rooms.delete(code);
  }

  publicRoom(room) {
    return {
      code: room.code,
      status: room.status,
      gameId: room.gameId,
      gameName: room.def.name,
      family: room.def.family,
      view: room.def.view,
      summary: this._summary(room),
      players: room.seats.map((s, i) =>
        s
          ? {
            name: s.name,
            color: s.color,
            label: (room.def.seatNames || [])[i] || '',
            connected: s.connected,
            ready: s.ready,
            isHost: i === 0,
          }
          : null
      ),
      game: room.game.snapshot(),
      shareUrl: this._shareUrl(room.code),
    };
  }

  _shareUrl(code) {
    const host = process.env.PUBLIC_BASE_URL || '';
    return `${host}/?room=${code}`;
  }

  broadcast(room) {
    room.lastActive = Date.now();
    const snapshot = this.publicRoom(room);
    // 按 socket 单独下发，附带该玩家自己的座位号，不暴露 token
    for (let seat = 0; seat < room.seats.length; seat += 1) {
      const player = room.seats[seat];
      if (player?.socketId && player.connected) {
        this.io.to(player.socketId).emit('room-update', { ...snapshot, youAre: seat });
      }
    }
  }

  _pickDefForNewRoom(gameId) {
    if (gameId === undefined || gameId === null || gameId === '') return { def: this.registry.defaultDef() };
    const def = this.registry.get(gameId);
    if (!def) return { error: `未知的游戏类型：${gameId}` };
    return { def };
  }

  createRoom(player) {
    if (this.paused) return { error: PAUSED_MSG };
    const picked = this._pickDefForNewRoom(player.game);
    if (picked.error) return { error: picked.error };
    const room = this._newRoom(player, picked.def);
    this.broadcast(room);
    return { room };
  }

  joinRoom(code, player) {
    if (this.paused) return { error: PAUSED_MSG };
    const room = this.rooms.get(code?.toUpperCase());
    if (!room) return { error: '房间不存在或已解散' };
    if (room.status !== 'waiting') return { error: '对局已经开始，无法加入' };

    const emptySeat = room.seats.findIndex((s) => s === null);
    if (emptySeat === -1) return { error: '房间已满' };

    const seat = {
      token: player.token,
      name: player.name,
      color: emptySeat === 0 ? 1 : 2,
      connected: true,
      socketId: player.socketId,
      ready: false,
    };
    room.seats[emptySeat] = seat;
    this.byToken.set(player.token, { code: room.code, seat: emptySeat });
    this._bindSocket(player.socketId, room.code, emptySeat);
    this._cancelRetreat(room.code, emptySeat);
    this.broadcast(room);
    return { room };
  }

  quickMatch(player) {
    if (this.paused) return { error: PAUSED_MSG };
    const picked = this._pickDefForNewRoom(player.game);
    if (picked.error) return { error: picked.error };
    const def = picked.def;
    for (const room of this.rooms.values()) {
      if (room.gameId === def.id && room.status === 'waiting' && room.seats[0]?.connected && room.seats[1] === null) {
        return this.joinRoom(room.code, player);
      }
    }
    return this.createRoom({ ...player, game: def.id });
  }

  // 通过稳定 token 恢复断线前的座位（含 socket.id 变化的情况）
  rejoin(token, socketId) {
    const ref = this.byToken.get(token);
    if (!ref) return { error: '没有可恢复的对局' };
    const room = this.rooms.get(ref.code);
    if (!room || !room.seats[ref.seat]) {
      this.byToken.delete(token);
      return { error: '对局已结束' };
    }
    const seat = room.seats[ref.seat];
    seat.socketId = socketId;
    seat.connected = true;
    this._bindSocket(socketId, room.code, ref.seat);
    this._cancelRetreat(room.code, ref.seat);
    this.broadcast(room);
    return { room };
  }

  getBySocket(socketId) {
    return this.socketIndex.get(socketId);
  }

  handleDisconnect(socketId) {
    const info = this.socketIndex.get(socketId);
    if (!info) return;
    this.socketIndex.delete(socketId);
    const room = this.rooms.get(info.code);
    if (!room || !room.seats[info.seat]) return;
    const seat = room.seats[info.seat];
    seat.connected = false;
    seat.socketId = null;
    seat.ready = false;
    this.io.to(info.code).emit('opponent-away', { name: seat.name, seat: info.seat });
    this._scheduleRetreat(info.code, info.seat);
    this.broadcast(room);
  }

  ready(socketId) {
    const info = this.getBySocket(socketId);
    if (!info) return { error: '你不在任何房间' };
    const room = this.rooms.get(info.code);
    if (!room) return { error: '房间已解散' };
    const seat = room.seats[info.seat];
    if (!seat) return { error: '你已离开房间' };
    if (room.status !== 'waiting') return { error: '对局已经开始或结束' };
    seat.ready = !seat.ready;
    const bothReady = room.seats.every((s) => s && s.connected && s.ready);
    if (bothReady) this._startGame(room);
    this.broadcast(room);
    return { ok: true };
  }

  /** 统一输入入口：payload 结构由各游戏引擎解释（网格 {x,y} / 贪吃蛇 {dir} …） */
  move(socketId, payload = {}) {
    const info = this.getBySocket(socketId);
    if (!info) return { error: '你不在任何房间' };
    const room = this.rooms.get(info.code);
    if (!room) return { error: '房间已解散' };
    if (room.status !== 'playing') return { error: '对局尚未开始或已结束' };
    const seat = room.seats[info.seat];
    if (!seat || !seat.connected) return { error: '连接已断开' };

    const result = room.game.input(seat.color, payload || {});
    if (!result || !result.ok) return { error: (result && result.reason) || '操作无效' };
    if (room.def.family === 'turn') {
      if (room.game.winner !== 0) {
        room.status = 'finished';
        this._clearTimers(room);
      } else {
        this._armTurnTimer(room);
      }
    }
    this.broadcast(room);
    return { ok: true };
  }

  rematch(socketId) {
    const info = this.getBySocket(socketId);
    if (!info) return { error: '你不在任何房间' };
    const room = this.rooms.get(info.code);
    if (!room || room.status !== 'finished') return { error: '当前不能发起再来一局' };
    const seat = room.seats[info.seat];
    if (!seat) return { error: '你已离开房间' };
    seat.ready = !seat.ready;
    const bothReady = room.seats.every((s) => s && s.connected && s.ready);
    if (bothReady) this._startGame(room);
    this.broadcast(room);
    return { ok: true };
  }

  leave(socketId) {
    const info = this.socketIndex.get(socketId);
    if (!info) return { ok: true };
    this.socketIndex.delete(socketId);
    const room = this.rooms.get(info.code);
    if (!room) return { ok: true };
    this._cancelRetreat(info.code, info.seat);
    const seat = room.seats[info.seat];
    if (seat) this.byToken.delete(seat.token);
    room.seats[info.seat] = null;
    this.io.sockets.sockets.get(socketId)?.leave(info.code);

    const remaining = room.seats.filter(Boolean).length;
    if (remaining === 0) {
      this._deleteRoom(info.code);
    } else {
      room.status = 'waiting';
      this._resetGame(room);
      this.io.to(info.code).emit('opponent-left', { name: seat?.name || '对手', seat: info.seat });
      this.broadcast(room);
    }
    return { ok: true };
  }

  // ---------- 宏观调节 ----------
  /**
   * 某游戏的逻辑配置变更后：
   * - 该游戏「等待中」的房间立刻按新规则重开；
   * - 对局中的房间保持本局规则，下一局（再来一局 / 重新准备）生效；
   * - 其他游戏的房间不受影响。传 '*' 或缺省表示全部游戏（重置全部配置时）。
   */
  applyLogic(gameId = '*') {
    for (const room of this.rooms.values()) {
      if (gameId && gameId !== '*' && room.gameId !== gameId) continue;
      if (room.status === 'waiting') {
        this._resetGame(room);
        this.broadcast(room);
      }
    }
  }

  setPaused(paused) {
    this.paused = !!paused;
    return this.paused;
  }

  closeAll(reason = '管理员已解散全部房间') {
    let closed = 0;
    for (const code of [...this.rooms.keys()]) {
      this.io.to(code).emit('room-dissolved', { reason });
      this._deleteRoom(code);
      closed += 1;
    }
    return closed;
  }

  stats() {
    let waiting = 0;
    let playing = 0;
    let finished = 0;
    let seated = 0;
    let players = 0;
    for (const room of this.rooms.values()) {
      if (room.status === 'waiting') waiting += 1;
      else if (room.status === 'playing') playing += 1;
      else finished += 1;
      for (const s of room.seats) {
        if (!s) continue;
        seated += 1;
        if (s.connected) players += 1;
      }
    }
    return {
      rooms: this.rooms.size,
      waiting,
      playing,
      finished,
      players,                      // 在座且在线的玩家数
      seated,
      sockets: this.socketIndex.size,
      uptime: Math.floor((Date.now() - this._startedAt) / 1000),
    };
  }

  countByGame() {
    const counts = {};
    for (const def of this.registry.all()) counts[def.id] = 0;
    for (const room of this.rooms.values()) {
      counts[room.gameId] = (counts[room.gameId] || 0) + 1;
    }
    return counts;
  }

  list() {
    return [...this.rooms.values()]
      .map((room) => ({
        code: room.code,
        gameId: room.gameId,
        gameName: room.def.name,
        summary: this._summary(room),
        status: room.status,
        moveCount: room.game.moveCount,
        size: room.game.size || room.game.cols || 0,
        winLength: room.game.winLength || 0,
        createdAt: room.createdAt,
        lastActive: room.lastActive,
        connected: room.seats.filter((s) => s && s.connected).length,
        players: room.seats.filter(Boolean).map((s) => ({ name: s.name, connected: s.connected, ready: s.ready })),
      }))
      .sort((a, b) => b.lastActive - a.lastActive);
  }

  _startedAt = Date.now();

  startCleanup() {
    setInterval(() => {
      const now = Date.now();
      for (const [code, room] of this.rooms) {
        if (now - room.lastActive > ROOM_TTL_MS && room.seats.every((s) => !s || !s.connected)) {
          this._deleteRoom(code);
        }
      }
    }, 60 * 1000).unref();
  }
}

module.exports = { RoomManager };
