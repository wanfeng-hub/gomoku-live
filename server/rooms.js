'use strict';

const { Gomoku } = require('./gomoku');

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉易混淆字符
const RECONNECT_WINDOW_MS = 60 * 1000;
const ROOM_TTL_MS = 30 * 60 * 1000; // 空房间 30 分钟后回收

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map();       // code -> room
    this.byToken = new Map();     // playerToken -> { code, seat }
    this.retreatTimers = new Map(); // `${code}:${seat}` -> Timeout
    this.socketIndex = new Map();  // socket.id -> { code, seat }
  }

  _generateCode() {
    let code;
    do {
      code = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    } while (this.rooms.has(code));
    return code;
  }

  _newRoom(host) {
    const code = this._generateCode();
    const room = {
      code,
      seats: [
        { token: host.token, name: host.name, color: 1, connected: true, socketId: host.socketId, ready: false },
        null,
      ],
      game: new Gomoku(),
      status: 'waiting', // waiting | playing | finished
      createdAt: Date.now(),
      lastActive: Date.now(),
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
    this.retreatTimers.set(key, timer);
  }

  _deleteRoom(code) {
    const room = this.rooms.get(code);
    if (!room) return;
    room.seats.forEach((s) => {
      if (s) this.byToken.delete(s.token);
      this._cancelRetreat(code, room.seats.indexOf(s));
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
      players: room.seats.map((s, i) =>
        s ? { name: s.name, color: s.color, connected: s.connected, ready: s.ready, isHost: i === 0 } : null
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

  createRoom(player) {
    const room = this._newRoom(player);
    this.broadcast(room);
    return room;
  }

  joinRoom(code, player) {
    const room = this.rooms.get(code?.toUpperCase());
    if (!room) return { error: '房间不存在或已解散' };
    if (room.status !== 'waiting') return { error: '对局已经开始，无法加入' };

    const emptySeat = room.seats.findIndex((s) => s === null);
    if (emptySeat === -1) return { error: '房间已满' };

    // 同 token 重入视为重连
    const seat = { token: player.token, name: player.name, color: emptySeat === 0 ? 1 : 2, connected: true, socketId: player.socketId, ready: false };
    room.seats[emptySeat] = seat;
    this.byToken.set(player.token, { code: room.code, seat: emptySeat });
    this._bindSocket(player.socketId, room.code, emptySeat);
    this._cancelRetreat(room.code, emptySeat);
    this.broadcast(room);
    return { room };
  }

  quickMatch(player) {
    for (const room of this.rooms.values()) {
      if (room.status === 'waiting' && room.seats[0]?.connected && room.seats[1] === null) {
        return this.joinRoom(room.code, player);
      }
    }
    return { room: this.createRoom(player) };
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
    if (room.status !== 'waiting') return { error: '对局已经开始' };
    seat.ready = !seat.ready;
    const bothReady = room.seats.every((s) => s && s.connected && s.ready);
    if (bothReady) {
      room.game.reset();
      room.status = 'playing';
      room.seats.forEach((s) => { s.ready = false; });
      this.io.to(room.code).emit('game-start', {});
    }
    this.broadcast(room);
    return { ok: true };
  }

  move(socketId, x, y) {
    const info = this.getBySocket(socketId);
    if (!info) return { error: '你不在任何房间' };
    const room = this.rooms.get(info.code);
    if (!room) return { error: '房间已解散' };
    if (room.status !== 'playing') return { error: '对局尚未开始或已结束' };
    const seat = room.seats[info.seat];
    if (!seat || !seat.connected) return { error: '连接已断开' };

    const result = room.game.play(x, y, seat.color);
    if (!result.ok) return { error: result.reason };
    if (room.game.winner !== 0) room.status = 'finished';
    this.broadcast(room);
    return { ok: true };
  }

  rematch(socketId) {
    const info = this.getBySocket(socketId);
    if (!info) return { error: '你不在任何房间' };
    const room = this.rooms.get(info.code);
    if (!room || room.status !== 'finished') return { error: '当前不能发起再来一局' };
    const seat = room.seats[info.seat];
    seat.ready = !seat.ready;
    const bothReady = room.seats.every((s) => s && s.connected && s.ready);
    if (bothReady) {
      room.game.reset();
      room.status = 'playing';
      room.seats.forEach((s) => { s.ready = false; });
      this.io.to(room.code).emit('game-start', {});
    }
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
      room.game.reset();
      this.io.to(info.code).emit('opponent-left', { name: seat?.name || '对手', seat: info.seat });
      this.broadcast(room);
    }
    return { ok: true };
  }

  stats() {
    return {
      rooms: this.rooms.size,
      players: [...this.socketIndex.keys()].length,
      uptime: Math.floor((Date.now() - this._startedAt) / 1000),
    };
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
