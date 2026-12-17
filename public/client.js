'use strict';

// =====================================================================
// 集成页面主逻辑：匹配链接区（大厅 / 房间 / 棋盘 / 运行链路监控）+ 与创作区的联动
// =====================================================================
const $ = (id) => document.getElementById(id);

// ---------- 本机身份（localStorage 持久化，用于断线重连） ----------
function genToken() {
  return 'p_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
let myToken = localStorage.getItem('gomoku_token');
if (!myToken) {
  myToken = genToken();
  localStorage.setItem('gomoku_token', myToken);
}
const nameInput = $('nameInput');
nameInput.value = localStorage.getItem('gomoku_name') || '';
function getName() {
  const name = (nameInput.value || '').trim() || '玩家' + myToken.slice(-4);
  localStorage.setItem('gomoku_name', name);
  return name;
}

// ---------- DOM 引用 ----------
const lobby = $('lobby');
const roomView = $('room');
const connDot = $('connDot');
const connText = $('connText');
const toast = $('toast');
const reconnectBanner = $('reconnectBanner');
const canvas = $('board');
const ctx = canvas.getContext('2d');

// ---------- 状态 ----------
let socket = null;
let room = null;      // 当前房间公开状态
let youAre = -1;      // 我的座位 0/1
let reconnectAttempts = 0;
const inviteCode = new URLSearchParams(location.search).get('room') || '';
let winKey = '';
let ops = null;
let announceTimer = null;
let animUntil = 0;
let animRunning = false;

// ---------- 工具 ----------
let toastTimer;
function showToast(msg, type = '') {
  toast.textContent = msg;
  toast.className = 'toast ' + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 2800);
}
function setConn(online, text) {
  connDot.classList.toggle('online', online);
  connText.textContent = text;
}
function nop() {}
function emit(event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, (res) => resolve(res || { ok: true })));
}
async function postAdmin(path, body) {
  const opts = body === undefined
    ? { method: 'POST' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) throw new Error(data.error || `操作失败（${res.status}）`);
  return data;
}

// ---------- Socket 连接 ----------
function connect() {
  socket = io({ reconnection: true, reconnectionDelay: 800, reconnectionDelayMax: 4000 });

  socket.on('connect', async () => {
    reconnectAttempts = 0;
    reconnectBanner.classList.add('hidden');
    setConn(true, '已连接');
    // 刷新页面后自动恢复到原房间
    if (room && room.code) {
      const res = await emit('rejoin', { token: myToken });
      if (!res.ok) { showToast('原对局已结束', 'error'); backToLobby(); }
    }
    loadOps();
  });

  socket.on('disconnect', () => {
    setConn(false, '连接断开');
    if (room) showReconnect();
  });

  socket.on('connect_error', () => setConn(false, '连接失败'));

  // 创作区广播
  window.Studio?.bindSocket(socket);

  socket.on('room-update', onRoomUpdate);
  socket.on('opponent-away', (data) => showToast(`${data.name} 断线了，等待其重连…`, 'error'));
  socket.on('opponent-left', (data) => showToast(`${data.name} 离开了房间`));
  socket.on('game-start', (data) => {
    const cfg = data && data.size ? `（${data.size}×${data.size} · ${data.winLength} 连）` : '';
    showToast('对局开始，黑棋先手！' + cfg, 'success');
  });
  socket.on('server-restarting', (data) => showToast(data?.reason || '服务正在更新…', 'success'));
  socket.on('turn-timeout', (data) => {
    const myColor = youAre === 0 ? 1 : 2;
    if (data && data.color) showToast(`${data.color === myColor ? '你' : '对手'}超时，服务端已自动落子`, '');
  });
  socket.on('room-dissolved', (data) => {
    showToast(data.reason || '房间已解散', 'error');
    setTimeout(backToLobby, 1500);
  });
  socket.on('ops-changed', () => loadOps());
  socket.on('announce', showAnnounce);
  socket.on('force-refresh', () => {
    showToast('管理员触发「全员加载新版」，即将刷新页面…', 'success');
    $('updateBanner').classList.remove('hidden');
    setTimeout(() => location.reload(), 1200);
  });
}

function showReconnect() {
  reconnectAttempts += 1;
  $('reconnectCount').textContent = `（第 ${reconnectAttempts} 次）`;
  reconnectBanner.classList.remove('hidden');
}

function showAnnounce(data) {
  if (!data || !data.text) return;
  $('announceText').textContent = data.text;
  const bar = $('announceBar');
  bar.classList.remove('hidden');
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => bar.classList.add('hidden'), 15000);
}
$('btnAnnounceClose').addEventListener('click', () => $('announceBar').classList.add('hidden'));

// ---------- 视图切换 ----------
function enterRoomView() {
  lobby.classList.add('hidden');
  roomView.classList.remove('hidden');
}
function backToLobby() {
  socket?.emit('leave-room', {}, nop);
  room = null;
  youAre = -1;
  winKey = '';
  roomView.classList.add('hidden');
  lobby.classList.remove('hidden');
}

// ---------- 大厅动作 ----------
async function startRoom(kind) {
  const name = getName();
  let res;
  if (kind === 'create') res = await emit('create-room', { name, token: myToken });
  else if (kind === 'quick') res = await emit('quick-match', { name, token: myToken });
  else {
    const code = ($('codeInput').value || '').trim().toUpperCase();
    if (code.length !== 6) return showToast('请输入 6 位房间号', 'error');
    res = await emit('join-room', { code, name, token: myToken });
  }
  if (!res.ok) return showToast(res.error || '操作失败', 'error');
  room = res.room;
  enterRoomView();
  renderRoom();
  history.replaceState(null, '', '/?room=' + room.code);
  loadOps();
}

$('btnCreate').addEventListener('click', () => startRoom('create'));
$('btnQuick').addEventListener('click', () => startRoom('quick'));
$('btnJoin').addEventListener('click', () => startRoom('join'));
$('codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') startRoom('join'); });

// 邀请链接：先展示邀请条，输入昵称后加入
if (inviteCode) {
  $('inviteCode').textContent = inviteCode;
  $('inviteBanner').classList.remove('hidden');
  $('btnCreate').textContent = '创建新房间（忽略邀请）';
}
$('btnInviteJoin').addEventListener('click', async () => {
  const name = getName();
  const res = await emit('join-room', { code: inviteCode, name, token: myToken });
  if (!res.ok) return showToast(res.error || '加入失败', 'error');
  room = res.room;
  enterRoomView();
  renderRoom();
  history.replaceState(null, '', '/?room=' + room.code);
});

// ---------- 房间状态更新（含落子 / 胜利特效触发） ----------
function onRoomUpdate(data) {
  const prev = room;
  const sameRoom = prev && prev.code === data.code;
  room = data;
  youAre = typeof data.youAre === 'number' ? data.youAre : youAre;
  if (roomView.classList.contains('hidden')) enterRoomView();
  renderRoom();

  const g = data.game;
  // 落子动效 + 落子音效
  if (sameRoom && data.status === 'playing' && prev.status === 'playing' && g.lastMove && g.moveCount === prev.game.moveCount + 1) {
    window.Studio?.triggerPlace(g.lastMove);
  }
  // 胜利特效 + 胜利音效
  if (sameRoom && prev.status === 'playing' && data.status === 'finished' && (g.winner === 1 || g.winner === 2)) {
    const key = data.code + ':' + g.moveCount + ':' + g.winner;
    if (winKey !== key) {
      winKey = key;
      const myColor = youAre === 0 ? 1 : 2;
      window.Studio?.triggerWin(g.winner === myColor);
    }
  }
  if (data.status !== 'finished') winKey = '';
}

// ---------- 房间渲染 ----------
function renderRoom() {
  if (!room) return;
  $('roomCode').textContent = room.code;
  const seats = room.players;

  for (let i = 0; i < 2; i += 1) {
    const el = $('seat' + i);
    const p = seats[i];
    const nameEl = el.querySelector('.player-name');
    const statusEl = el.querySelector('.player-status');
    const readyEl = el.querySelector('.ready-tag');
    if (p) {
      nameEl.textContent = p.name + (youAre === i ? '（你）' : '');
      statusEl.textContent = (p.color === 1 ? '黑棋' : '白棋') + (p.isHost ? ' · 房主' : '') + (p.connected ? '' : ' · 已断线');
      readyEl.classList.toggle('hidden', !p.ready);
    } else {
      nameEl.textContent = '等待加入…';
      statusEl.textContent = i === 0 ? '黑棋 · 房主' : '白棋';
      readyEl.classList.add('hidden');
    }
    el.classList.toggle('active', youAre === i);
  }

  const g = room.game;
  const N = g.size || 15;
  const firstText = g.firstPlayer === 2 ? '白棋先手' : '黑棋先手';
  $('boardHint').textContent = `${N}×${N} · ${g.winLength || 5} 连获胜 · ${firstText} · 点击交叉点落子`;

  const readyBtn = $('btnReady');
  const me = seats[youAre];
  if (room.status === 'waiting') {
    readyBtn.classList.remove('hidden');
    readyBtn.textContent = me?.ready ? '取消准备' : '准备开始';
    readyBtn.disabled = !me || !me.connected;
    $('resultOverlay').classList.add('hidden');
    $('turnBanner').textContent = me?.ready ? '已准备，等待对手…' : (seats.every(Boolean) ? '双方就位，点击准备开始' : '等待玩家加入…');
    $('turnBanner').classList.remove('active');
  } else if (room.status === 'playing') {
    readyBtn.classList.add('hidden');
    $('resultOverlay').classList.add('hidden');
    const myColor = youAre === 0 ? 1 : 2;
    const myTurn = g.current === myColor;
    $('turnBanner').textContent = myTurn ? '轮到你落子' : '对手思考中…';
    $('turnBanner').classList.toggle('active', myTurn);
  } else {
    readyBtn.classList.add('hidden');
    showResult();
  }
  drawBoard();
}

function showResult() {
  const g = room.game;
  const winner = g.winner;
  const iWon = (winner === 1 && youAre === 0) || (winner === 2 && youAre === 1);
  $('resultIcon').textContent = winner === 3 ? '🤝' : iWon ? '🏆' : '😔';
  $('resultText').textContent = winner === 3 ? '平局！棋盘已满' : iWon ? '你赢了！' : '你输了，再来一局？';
  $('resultOverlay').classList.remove('hidden');
  $('turnBanner').textContent = '对局结束';
  $('turnBanner').classList.remove('active');
}

$('btnReady').addEventListener('click', async () => {
  const res = await emit('ready', {});
  if (!res.ok) showToast(res.error || '操作失败', 'error');
});
$('btnRematch').addEventListener('click', async () => {
  const res = await emit('rematch', {});
  if (!res.ok) showToast(res.error || '操作失败', 'error');
  else showToast('已准备，等待对手确认…', 'success');
});

$('btnShare').addEventListener('click', async () => {
  const url = location.origin + '/?room=' + room.code;
  try {
    await navigator.clipboard.writeText(url);
    showToast('分享链接已复制，发给好友即可对战！', 'success');
  } catch (_) {
    prompt('复制下面的链接分享给好友：', url);
  }
});
$('btnLeave').addEventListener('click', backToLobby);

// ---------- Canvas 棋盘（尺寸/材质随创作区实时变化） ----------
function starPoints(n) {
  const pts = [];
  if (n < 9) return pts;
  const lo = n >= 15 ? 3 : 2;
  const hi = n - lo - 1;
  const mid = (n - 1) / 2;
  const coords = Number.isInteger(mid) ? [lo, mid, hi] : [lo, hi];
  for (const y of coords) for (const x of coords) pts.push([x, y]);
  return pts;
}

function ensureAnim(ms) {
  animUntil = Math.max(animUntil, performance.now() + ms);
  if (animRunning) return;
  animRunning = true;
  const tick = () => {
    drawBoard();
    if (performance.now() < animUntil) requestAnimationFrame(tick);
    else animRunning = false;
  };
  requestAnimationFrame(tick);
}

function drawPlaceAnim(N, pad, cell, r, pal) {
  const pa = window.Studio?.placeAnim;
  if (!pa) return;
  const age = (performance.now() - pa.ts) / 560;
  if (age >= 1.12) return;
  const type = window.Studio?.getState()?.fx?.place || 'none';
  if (type === 'none') return;
  const cx = pad + pa.x * cell;
  const cy = pad + pa.y * cell;
  const k = Math.max(0, Math.min(1, age));
  if (type === 'ripple') {
    for (let i = 0; i < 2; i += 1) {
      const rr = r * (1 + k * 2.2 + i * 0.6);
      ctx.globalAlpha = Math.max(0, 1 - k) * (i === 0 ? 0.75 : 0.4);
      ctx.strokeStyle = pal.markOnBlack || '#ffffff';
      ctx.lineWidth = Math.max(1.2, r * 0.14 * (1 - k * 0.5));
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (type === 'pop') {
    ctx.globalAlpha = Math.max(0, 1 - k);
    ctx.strokeStyle = pal.markOnWhite || '#ffd166';
    ctx.lineWidth = Math.max(1.5, r * 0.2 * (1 - k));
    ctx.beginPath();
    ctx.arc(cx, cy, r * (1.15 + Math.sin(k * Math.PI) * 0.5), 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(255,255,255,${(0.34 * (1 - k)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(cx, cy, r * Math.max(0, 1 - k), 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'spark') {
    for (let i = 0; i < 10; i += 1) {
      const ang = (Math.PI * 2 * i) / 10 + pa.x * 0.7 + pa.y * 0.3;
      const dist = r * 0.5 + k * r * 3.2;
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.fillStyle = i % 2 === 0 ? '#ffd166' : '#fff1c9';
      ctx.beginPath();
      ctx.arc(cx + Math.cos(ang) * dist, cy + Math.sin(ang) * dist, Math.max(0.6, r * 0.18 * (1 - k * 0.7)), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ensureAnim(600);
}

function drawBoard() {
  if (!room) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const S = rect.width;
  if (S === 0) return;
  const px = Math.max(1, Math.floor(S * dpr));
  if (canvas.width !== px || canvas.height !== px) {
    canvas.width = px;
    canvas.height = px;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const g = room.game;
  const N = g.size || 15;
  const pal = window.Studio?.boardPalette() || { from: '#ecc36d', to: '#cf9a35', line: 'rgba(80,50,10,.55)', star: 'rgba(70,40,5,.78)', markOnBlack: '#ffffff', markOnWhite: '#e74c3c' };
  const pad = S * 0.065;
  const cell = (S - pad * 2) / (N - 1);

  // 棋盘底
  const grad = ctx.createLinearGradient(0, 0, S, S);
  grad.addColorStop(0, pal.from);
  grad.addColorStop(1, pal.to);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // 网格线
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = Math.max(1, S / 480);
  ctx.beginPath();
  for (let i = 0; i < N; i += 1) {
    const p = pad + i * cell;
    ctx.moveTo(pad, p); ctx.lineTo(S - pad, p);
    ctx.moveTo(p, pad); ctx.lineTo(p, S - pad);
  }
  ctx.stroke();

  // 星位
  ctx.fillStyle = pal.star;
  for (const [sx, sy] of starPoints(N)) {
    ctx.beginPath();
    ctx.arc(pad + sx * cell, pad + sy * cell, Math.max(2, cell * 0.09), 0, Math.PI * 2);
    ctx.fill();
  }

  // 棋子
  const board = g.board;
  const r = cell * 0.44;
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const v = board[y] && board[y][x];
      if (!v) continue;
      const cx = pad + x * cell;
      const cy = pad + y * cell;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      const pg = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.35, r * 0.1, cx, cy, r);
      if (v === 1) { pg.addColorStop(0, '#6b6b6b'); pg.addColorStop(1, '#0d0d0d'); }
      else { pg.addColorStop(0, '#ffffff'); pg.addColorStop(1, '#cfcfcf'); }
      ctx.fillStyle = pg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.25)';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }
  }

  // 落子动效
  drawPlaceAnim(N, pad, cell, r, pal);

  // 最后一手标记（样式随创作区变化）
  const last = g.lastMove;
  const markType = window.Studio?.getState()?.fx?.last || 'dot';
  if (last && markType !== 'none') {
    const cx = pad + last.x * cell;
    const cy = pad + last.y * cell;
    const col = last.color === 1 ? (pal.markOnBlack || '#fff') : (pal.markOnWhite || '#e74c3c');
    if (markType === 'ring') {
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1.5, r * 0.16);
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.14, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    }
  }

  // 胜利连线
  const winLine = g.winLine;
  if (winLine && winLine.length >= 2) {
    ctx.beginPath();
    ctx.moveTo(pad + winLine[0].x * cell, pad + winLine[0].y * cell);
    for (const p of winLine.slice(1)) ctx.lineTo(pad + p.x * cell, pad + p.y * cell);
    ctx.strokeStyle = 'rgba(231, 76, 60, .9)';
    ctx.lineWidth = Math.max(2, cell * 0.14);
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

// 点击落子
canvas.addEventListener('click', async (e) => {
  if (!room || room.status !== 'playing') return;
  const g = room.game;
  const N = g.size || 15;
  const myColor = youAre === 0 ? 1 : 2;
  if (g.current !== myColor) return showToast('还没轮到你');
  const rect = canvas.getBoundingClientRect();
  const pad = rect.width * 0.065;
  const cell = (rect.width - pad * 2) / (N - 1);
  const x = Math.round((e.clientX - rect.left - pad) / cell);
  const y = Math.round((e.clientY - rect.top - pad) / cell);
  if (x < 0 || x >= N || y < 0 || y >= N) return;
  const res = await emit('move', { x, y });
  if (!res.ok) showToast(res.error || '落子失败', 'error');
});

window.addEventListener('resize', () => drawBoard());

// =====================================================================
// 运行链路监控与调节（匹配链接区右侧）
// =====================================================================
const STATUS_TEXT = { waiting: '等待中', playing: '对局中', finished: '已结束' };

function fmtUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}天${h}时`;
  if (h > 0) return `${h}时${m}分`;
  return `${m}分${s % 60}秒`;
}

// 指标格子空间有限，用紧凑写法：12m34s / 3h05m / 2d3h
function fmtShort(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d${h}h`;
  if (h > 0) return `${h}h${String(m).padStart(2, '0')}m`;
  return `${m}m${String(s % 60).padStart(2, '0')}s`;
}

function setPipe(id, stateName) {
  const node = $(id);
  if (!node) return;
  node.classList.toggle('ok', stateName === 'ok');
  node.classList.toggle('err', stateName === 'err');
}

function renderOps(o) {
  if (!o) return;
  const u = o.updater || {};
  const r = o.rooms || {};
  const pr = o.process || {};

  $('mVersion').textContent = o.version || '-';
  $('mOnline').textContent = String(o.online ?? 0);
  $('mRooms').textContent = `${r.total ?? 0} / ${r.playing ?? 0}`;
  $('mSync').textContent = u.enabled ? `每 ${Math.max(5, Math.round((u.checkIntervalMs || 15000) / 1000))} 秒` : '未开启';
  $('mUpdates').textContent = String(u.updateCount ?? 0);
  $('mUptime').textContent = `${fmtShort(pr.uptimeSec ?? o.uptime)} · ${pr.memoryMB ?? '-'}MB`;
  $('mUptime').title = `已运行 ${fmtUptime(pr.uptimeSec ?? o.uptime)} · 内存占用 ${pr.memoryMB ?? '-'}MB`;

  $('pipeCodeText').textContent = `${u.branch || 'main'} @ ${o.version || '-'} · 已同步 ${u.updateCount ?? 0} 次`;
  $('pipeSrvText').textContent = `已运行 ${fmtUptime(pr.uptimeSec ?? o.uptime)} · 内存 ${pr.memoryMB ?? '-'}MB · Node ${pr.node || '-'}`;
  $('pipeGameText').textContent = `在线 ${o.online ?? 0} · 房间 ${r.total ?? 0} 个（等待 ${r.waiting ?? 0} / 对局中 ${r.playing ?? 0} / 已结束 ${r.finished ?? 0}）`;

  setPipe('pipeCode', u.lastError ? 'err' : (u.enabled ? 'ok' : ''));
  setPipe('pipeSrv', 'ok');
  setPipe('pipeGame', ((o.online ?? 0) > 0 || (r.total ?? 0) > 0) ? 'ok' : '');

  const errEl = $('opsError');
  if (u.lastError) {
    errEl.textContent = `最近一次同步失败：${u.lastError}${u.enabled ? '（将在下一轮自动重试）' : '（本地开发未开启自动同步）'}`;
    errEl.classList.remove('hidden');
  } else {
    errEl.classList.add('hidden');
  }

  $('pillPaused').classList.toggle('hidden', !o.paused);
  $('btnOpsPause').textContent = o.paused ? '▶ 恢复新对局' : '⏸ 暂停新对局';

  // 活跃房间列表
  const listEl = $('roomList');
  listEl.textContent = '';
  const list = Array.isArray(r.list) ? r.list : [];
  $('roomCount').textContent = String(list.length);
  if (!list.length) {
    listEl.appendChild(Object.assign(document.createElement('div'), { className: 'ops-empty', textContent: '暂无房间：创建或快速匹配后会出现在这里' }));
  } else {
    list.slice(0, 12).forEach((rm) => {
      const row = document.createElement('div');
      row.className = 'ops-room';
      const code = document.createElement('span');
      code.className = 'ops-room-code';
      code.textContent = rm.code;
      const st = document.createElement('span');
      st.className = 'ops-room-status ' + rm.status;
      st.textContent = STATUS_TEXT[rm.status] || rm.status;
      const info = document.createElement('span');
      info.className = 'ops-room-info';
      const who = (rm.players || []).map((p) => p.name + (p.connected ? '' : '(离线)')).join(' vs ') || '空';
      info.textContent = `${who} · ${rm.size}×${rm.size} · ${rm.moveCount} 手`;
      info.title = info.textContent;
      row.append(code, st, info);
      listEl.appendChild(row);
    });
  }

  $('opsTime').textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
}

async function loadOps() {
  try {
    const res = await fetch('/api/ops', { cache: 'no-store' });
    if (!res.ok) return;
    ops = await res.json();
    renderOps(ops);
    noteVersion(ops.version);
  } catch (_) { /* 瞬时网络波动，下次轮询恢复 */ }
}

// 一键链路调节
$('btnOpsUpdate').addEventListener('click', async () => {
  const btn = $('btnOpsUpdate');
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = '检查中…';
  try {
    const d = await postAdmin('/api/admin/update');
    if (d.error) showToast('检查更新失败：' + d.error, 'error');
    else if (d.updated) showToast(`已拉取新版本 ${d.version}${d.restart ? '，后端重启中，页面将自动重连…' : ''}`, 'success');
    else showToast(`已是最新版本（${d.version || '-'}）`);
    loadOps();
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = old;
  }
});

$('btnOpsRefresh').addEventListener('click', async () => {
  if (!confirm('让所有在线页面立即刷新并加载最新版本？\n（进行中的对局页面会回到大厅重新进入）')) return;
  try {
    const d = await postAdmin('/api/admin/broadcast-refresh');
    showToast(`已通知 ${d.clients ?? 0} 个在线页面刷新`, 'success');
  } catch (err) { showToast(err.message, 'error'); }
});

$('btnOpsPause').addEventListener('click', async () => {
  const next = !(ops && ops.paused);
  try {
    const d = await postAdmin('/api/admin/maintenance', { paused: next });
    showToast(d.paused ? '已暂停接受新对局（维护中）；已在进行的对局不受影响' : '已恢复接受新对局', 'success');
    loadOps();
  } catch (err) { showToast(err.message, 'error'); }
});

$('btnOpsClose').addEventListener('click', async () => {
  if (!confirm('解散全部房间并中断所有对局？此操作不可撤销。')) return;
  try {
    const d = await postAdmin('/api/admin/close-rooms');
    showToast(`已解散 ${d.closed ?? 0} 个房间`, 'success');
    loadOps();
  } catch (err) { showToast(err.message, 'error'); }
});

$('btnAnnounce').addEventListener('click', async () => {
  const input = $('announceInput');
  const text = (input.value || '').trim();
  if (!text) return showToast('先输入公告内容', 'error');
  try {
    await postAdmin('/api/admin/announce', { text });
    input.value = '';
    showToast('公告已广播到所有在线页面', 'success');
  } catch (err) { showToast(err.message, 'error'); }
});
$('announceInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnAnnounce').click(); });

// =====================================================================
// 版本检查：改进部署后提示用户刷新即可运行新版本
// =====================================================================
let currentVersion = null;
function setVerBadge(v) {
  const badge = $('verBadge');
  if (badge && v) badge.textContent = 'v ' + v;
}
function noteVersion(v) {
  if (!v) return;
  if (currentVersion === null) {
    currentVersion = v;
    setVerBadge(v);
    return;
  }
  if (v !== currentVersion) {
    currentVersion = v;
    setVerBadge(v);
    $('updateBanner').classList.remove('hidden');
    showToast('已上线改进版本，点击顶部「点击刷新」即可体验', 'success');
  }
}
async function checkVersion() {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    noteVersion(data.version);
  } catch (_) { /* 网络波动，下次再查 */ }
}
$('btnReload').addEventListener('click', () => location.reload());

// =====================================================================
// 启动
// =====================================================================
// 大厅规则条：与创作区「底层逻辑」联动
function updateLobbyRule() {
  const bar = $('lobbyRule');
  const l = window.Studio?.getState?.()?.logic;
  if (!bar || !l) return;
  const first = l.firstPlayer === 1 ? '黑棋先手' : l.firstPlayer === 2 ? '白棋先手' : '随机先手';
  const turn = l.turnSeconds ? `每步 ${l.turnSeconds} 秒` : '不限时';
  bar.textContent = `${l.size}×${l.size} · ${l.winLength} 连获胜 · ${first} · ${turn}`;
}

window.Studio?.onAnim?.(ensureAnim);
window.Studio?.onStateChange?.(() => { drawBoard(); updateLobbyRule(); });
window.Studio?.init?.().then(updateLobbyRule).catch((err) => showToast('创作区初始化失败：' + err.message, 'error'));
connect();
checkVersion();
setInterval(checkVersion, 20000);
loadOps();
setInterval(loadOps, 3000);
