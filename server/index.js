'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { RoomManager } = require('./rooms');
const updater = require('./updater');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling'],
});

const rooms = new RoomManager(io);

// 静态站点：no-cache 让前端资源在代码更新后，用户刷新页面即可拿到新版本
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders(res) { res.setHeader('Cache-Control', 'no-cache'); },
}));

// 健康检查 & 运维信息
app.get('/health', (_req, res) => {
  res.json({ ok: true, ...rooms.stats(), ...updater.status() });
});
app.get('/api/rooms', (_req, res) => {
  res.json([...rooms.rooms.values()].map((r) => rooms.publicRoom(r)));
});

// 版本信息：前端据此判断"新版本已就绪"并提示刷新
app.get('/api/version', async (_req, res) => {
  res.json({ version: await updater.currentVersion(), ...updater.status() });
});

// 主动触发一次更新检查（可选保护：设置 UPDATE_TOKEN 后需带 x-update-token 头）
app.post('/api/admin/update', async (req, res) => {
  const token = process.env.UPDATE_TOKEN;
  if (token && req.get('x-update-token') !== token) {
    return res.status(401).json({ ok: false, error: '未授权' });
  }
  try {
    res.json({ ok: true, ...await updater.checkNow() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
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

// 自更新：后端代码变化时通知客户端并优雅退出，由 K8s 拉起新容器
updater.start({
  onRestart: () => {
    io.emit('server-restarting', { reason: '新版本已部署，正在重启' });
    setTimeout(() => {
      io.close();
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 3000); // 兜底，避免挂起
    }, 800);
  },
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[gomoku-live] 服务已启动: http://0.0.0.0:${PORT}`);
  console.log(`[gomoku-live] 健康检查: http://localhost:${PORT}/health`);
});
