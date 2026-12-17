'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { RoomManager } = require('./rooms');
const { registry } = require('./games');
const studio = require('./studio');
const updater = require('./updater');

const PORT = process.env.PORT || 3000;
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling'],
});
app.use(express.json({ limit: '64kb' }));

// 创作区状态先于房间初始化：房间规则从 studio 实时读取
studio.init({
  onChange: (state, change) => {
    io.emit('studio-update', state);
    if (change?.logic) rooms.applyLogic(change.logic === true ? '*' : change.logic);
  },
});

const rooms = new RoomManager(io, { getLogic: (gameId) => studio.getLogic(gameId) });

// ---------- 线上版本缓存（避免每次请求都起一个 git 子进程） ----------
let cachedVersion = 'dev';
async function refreshVersion() {
  try {
    cachedVersion = await updater.currentVersion();
  } catch (_) { /* 保持旧值 */ }
  return cachedVersion;
}
refreshVersion();
setInterval(refreshVersion, 10000).unref();

// ---------- 静态站点：no-cache 让前端资源在代码更新后，用户刷新页面即可拿到新版本 ----------
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders(res) { res.setHeader('Cache-Control', 'no-cache'); },
}));

// ---------- 健康检查 & 运行链路监控 ----------
app.get('/health', (_req, res) => {
  res.json({ ok: true, ...rooms.stats(), paused: rooms.paused, ...updater.status() });
});

app.get('/api/ops', (_req, res) => {
  const st = rooms.stats();
  const mem = process.memoryUsage();
  const byGame = rooms.countByGame();
  res.json({
    ok: true,
    version: cachedVersion,
    updater: updater.status(),
    rooms: {
      total: st.rooms,
      waiting: st.waiting,
      playing: st.playing,
      finished: st.finished,
      seated: st.seated,
      players: st.players,
      list: rooms.list(),
    },
    online: io.engine?.clientsCount ?? 0,
    paused: rooms.paused,
    announce: lastAnnounce,
    games: registry.list().map((g) => ({ id: g.id, name: g.name, family: g.family, rooms: byGame[g.id] || 0 })),
    process: {
      uptimeSec: Math.floor(process.uptime()),
      memoryMB: Math.round(mem.rss / 1048576),
      heapMB: Math.round(mem.heapUsed / 1048576),
      node: process.version,
    },
    studioRevision: studio.get().revision,
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/rooms', (_req, res) => {
  res.json(rooms.list());
});

// 版本信息：前端据此判断「新版本已就绪」并提示刷新
app.get('/api/version', async (_req, res) => {
  const version = cachedVersion === 'dev' ? await refreshVersion() : cachedVersion;
  res.json({ version, ...updater.status() });
});

// ---------- 游戏创作区 API ----------
function sendError(res, err, code = 400) {
  res.status(code).json({ ok: false, error: err.message || String(err) });
}

app.get('/api/studio', (_req, res) => {
  res.json({ ok: true, studio: studio.get(), catalog: studio.catalog() });
});

app.post('/api/studio/logic', (req, res) => {
  try {
    const body = req.body || {};
    res.json({ ok: true, studio: studio.setLogic(body.game, body) });
  } catch (err) { sendError(res, err); }
});

app.post('/api/studio/generate', (req, res) => {
  try {
    const body = req.body || {};
    res.json({ ok: true, ...studio.generate(body.kind, body) });
  } catch (err) { sendError(res, err); }
});

app.post('/api/studio/apply', (req, res) => {
  try {
    const body = req.body || {};
    res.json({ ok: true, studio: studio.apply(body.category, body.id) });
  } catch (err) { sendError(res, err); }
});

app.post('/api/studio/reset', (req, res) => {
  try {
    const body = req.body || {};
    res.json({ ok: true, studio: studio.reset(body.category || 'all', { game: body.game }) });
  } catch (err) { sendError(res, err); }
});

// ---------- 管理端点（宏观调节；设置 UPDATE_TOKEN 后需带 x-update-token 头） ----------
let lastAnnounce = null;

function adminGuard(req, res, next) {
  const token = process.env.UPDATE_TOKEN;
  if (token && req.get('x-update-token') !== token) {
    return res.status(401).json({ ok: false, error: '未授权' });
  }
  next();
}

// 主动触发一次更新检查
app.post('/api/admin/update', adminGuard, async (req, res) => {
  try {
    const result = await updater.checkNow();
    await refreshVersion();
    res.json({ ok: true, ...result, status: updater.status() });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// 全员公告：广播到所有在线页面
app.post('/api/admin/announce', adminGuard, (req, res) => {
  const text = String(req.body?.text || '').trim().slice(0, 120);
  if (!text) return res.status(400).json({ ok: false, error: '公告内容不能为空' });
  lastAnnounce = { text, at: Date.now() };
  io.emit('announce', lastAnnounce);
  res.json({ ok: true, announce: lastAnnounce });
});

// 让所有在线客户端立即刷新以加载最新版本
app.post('/api/admin/broadcast-refresh', adminGuard, (_req, res) => {
  io.emit('force-refresh', { at: Date.now() });
  res.json({ ok: true, clients: io.engine?.clientsCount ?? 0 });
});

// 维护开关：暂停 / 恢复接受新对局
app.post('/api/admin/maintenance', adminGuard, (req, res) => {
  const paused = rooms.setPaused(req.body?.paused);
  io.emit('ops-changed', { paused });
  res.json({ ok: true, paused });
});

// 解散全部房间（含进行中的对局）
app.post('/api/admin/close-rooms', adminGuard, (_req, res) => {
  const closed = rooms.closeAll('管理员已解散全部房间');
  io.emit('ops-changed', { closed });
  res.json({ ok: true, closed });
});

// ---------- Socket.IO：匹配 / 房间 / 对局 ----------
io.on('connection', (socket) => {
  socket.on('create-room', (payload, ack) => {
    const result = rooms.createRoom({ socketId: socket.id, ...normalize(payload) });
    if (result.error) return ack?.({ ok: false, error: result.error });
    ack?.({ ok: true, room: rooms.publicRoom(result.room) });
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

  // 统一输入事件：payload 由各游戏引擎解释（网格 {x,y} / 贪吃蛇 {dir} …）；保留 move 别名
  const onInput = (payload, ack) => {
    const result = rooms.move(socket.id, payload || {});
    if (result.error) return ack?.({ ok: false, error: result.error });
    ack?.({ ok: true });
  };
  socket.on('input', onInput);
  socket.on('move', onInput);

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
    game: payload?.game === undefined || payload?.game === null ? '' : String(payload.game).slice(0, 24),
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
