'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { RoomManager } = require('./rooms');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling'],
});

const rooms = new RoomManager(io);

// 静态站点
app.use(express.static(path.join(__dirname, '..', 'public')));

// 健康检查 & 运维信息
app.get('/health', (_req, res) => {
  res.json({ ok: true, ...rooms.stats() });
});
app.get('/api/rooms', (_req, res) => {
  res.json([...rooms.rooms.values()].map((r) => rooms.publicRoom(r)));
});

io.on('connection', (socket) => {
  socket.on('create-room', (payload, ack) => {
    const room = rooms.createRoom({ socketId: socket.id, ...normalize(payload) });
    ack?.({ ok: true, room: rooms.publicRoom(room) });
  });

  socket.on('join-room', (payload, ack) => {
    const result = rooms.joinRoom(payload?.code, { socketId: socket.id, ...normalize(payload) });
    if (result.error) return ack?.({ ok: false, error: result.error });
    ack?.({ ok: true, room: rooms.publicRoom(result.room) });
  });

  socket.on('quick-match', (payload, ack) => {
    const result = rooms.quickMatch({ socketId: socket.id, ...normalize(payload) });
    if (result.error) return ack?.({ ok: false, error: result.error });
    ack?.({ ok: true, room: rooms.publicRoom(result.room) });
  });

  socket.on('rejoin', (payload, ack) => {
    const result = rooms.rejoin(payload?.token, socket.id);
    if (result.error) return ack?.({ ok: false, error: result.error });
    ack?.({ ok: true, room: rooms.publicRoom(result.room) });
  });

  socket.on('ready', (_payload, ack) => {
    const result = rooms.ready(socket.id);
    if (result.error) return ack?.({ ok: false, error: result.error });
    ack?.({ ok: true });
  });

  socket.on('move', (payload, ack) => {
    const result = rooms.move(socket.id, payload?.x, payload?.y);
    if (result.error) return ack?.({ ok: false, error: result.error });
    ack?.({ ok: true });
  });

  socket.on('rematch', (_payload, ack) => {
    const result = rooms.rematch(socket.id);
    if (result.error) return ack?.({ ok: false, error: result.error });
    ack?.({ ok: true });
  });

  socket.on('leave-room', (_payload, ack) => {
    rooms.leave(socket.id);
    ack?.({ ok: true });
  });

  socket.on('disconnect', () => rooms.handleDisconnect(socket.id));
});

function normalize(payload) {
  return {
    name: String(payload?.name || '匿名玩家').slice(0, 16),
    token: String(payload?.token || ''),
  };
}

rooms.startCleanup();

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[gomoku-live] 服务已启动: http://0.0.0.0:${PORT}`);
  console.log(`[gomoku-live] 健康检查: http://localhost:${PORT}/health`);
});
