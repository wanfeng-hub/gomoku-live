'use strict';

// ---------- 本机身份（localStorage 持久化，用于断线重连） ----------
function genToken() {
  return 'p_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}
let myToken = localStorage.getItem('gomoku_token');
if (!myToken) {
  myToken = genToken();
  localStorage.setItem('gomoku_token', myToken);
}
const nameInput = document.getElementById('nameInput');
nameInput.value = localStorage.getItem('gomoku_name') || '';

function getName() {
  const name = (nameInput.value || '').trim() || '玩家' + myToken.slice(-4);
  localStorage.setItem('gomoku_name', name);
  return name;
}

// ---------- DOM 引用 ----------
const $ = (id) => document.getElementById(id);
const lobby = $('lobby'), roomView = $('room');
const connDot = $('connDot'), connText = $('connText');
const toast = $('toast'), reconnectBanner = $('reconnectBanner');
const canvas = $('board'), ctx = canvas.getContext('2d');

// ---------- 状态 ----------
let socket = null;
let room = null;      // 当前房间公开状态
let youAre = -1;      // 我的座位 0/1
let reconnectAttempts = 0;
let inviteCode = new URLSearchParams(location.search).get('room') || '';

// ---------- 工具 ----------
let toastTimer;
function showToast(msg, type = '') {
  toast.textContent = msg;
  toast.className = 'toast ' + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 2600);
}
function setConn(online, text) {
  connDot.classList.toggle('online', online);
  connText.textContent = text;
}
function nop() {}
function emit(event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, (res) => resolve(res || { ok: true })));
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
  });

  socket.on('disconnect', () => {
    setConn(false, '连接断开');
    if (room) showReconnect();
  });

  socket.on('connect_error', () => setConn(false, '连接失败'));

  socket.on('room-update', (data) => {
    room = data;
    youAre = typeof data.youAre === 'number' ? data.youAre : youAre;
    if (roomView.classList.contains('hidden')) enterRoomView();
    renderRoom();
  });

  socket.on('opponent-away', (data) => showToast(`${data.name} 断线了，等待其重连…`, 'error'));
  socket.on('opponent-left', (data) => showToast(`${data.name} 离开了房间`));
  socket.on('game-start', () => showToast('对局开始，黑棋先手！', 'success'));
  socket.on('server-restarting', (data) => showToast(data?.reason || '服务正在更新…', 'success'));
  socket.on('room-dissolved', (data) => {
    showToast(data.reason, 'error');
    setTimeout(backToLobby, 1500);
  });
}

function showReconnect() {
  reconnectAttempts += 1;
  $('reconnectCount').textContent = `（第 ${reconnectAttempts} 次）`;
  reconnectBanner.classList.remove('hidden');
}

// ---------- 视图切换 ----------
function enterRoomView() {
  lobby.classList.add('hidden');
  roomView.classList.remove('hidden');
}
function backToLobby() {
  socket?.emit('leave-room', {}, nop);
  room = null;
  youAre = -1;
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
    const myTurn = room.game.current === (youAre === 0 ? 1 : 2);
    $('turnBanner').textContent = myTurn ? '轮到你落子' : '对手思考中…';
    $('turnBanner').classList.toggle('active', myTurn);
  } else {
    readyBtn.classList.add('hidden');
    showResult();
  }
  drawBoard();
}

function showResult() {
  const winner = room.game.winner;
  const iWon = winner === 1 && youAre === 0 || winner === 2 && youAre === 1;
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

// ---------- Canvas 棋盘 ----------
const GRID = 15;
function drawBoard() {
  if (!room) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const size = rect.width;
  if (size === 0) return;
  canvas.width = size * dpr;
  canvas.height = size * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const pad = size * 0.065;
  const cell = (size - pad * 2) / (GRID - 1);

  // 木质棋盘底
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#e7bc63');
  grad.addColorStop(1, '#cf9a35');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // 网格线
  ctx.strokeStyle = 'rgba(80, 50, 10, .55)';
  ctx.lineWidth = Math.max(1, size / 480);
  ctx.beginPath();
  for (let i = 0; i < GRID; i += 1) {
    const p = pad + i * cell;
    ctx.moveTo(pad, p); ctx.lineTo(size - pad, p);
    ctx.moveTo(p, pad); ctx.lineTo(p, size - pad);
  }
  ctx.stroke();

  // 星位
  ctx.fillStyle = 'rgba(70, 40, 5, .75)';
  const stars = [[3,3],[11,3],[3,11],[11,11],[7,7]];
  for (const [x, y] of stars) {
    ctx.beginPath();
    ctx.arc(pad + x * cell, pad + y * cell, Math.max(2, cell * 0.09), 0, Math.PI * 2);
    ctx.fill();
  }

  // 棋子
  const board = room.game.board;
  const r = cell * 0.44;
  for (let y = 0; y < GRID; y += 1) {
    for (let x = 0; x < GRID; x += 1) {
      if (board[y][x] === 0) continue;
      const cx = pad + x * cell, cy = pad + y * cell;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      const pg = ctx.createRadialGradient(cx - r * .35, cy - r * .35, r * .1, cx, cy, r);
      if (board[y][x] === 1) { pg.addColorStop(0, '#6b6b6b'); pg.addColorStop(1, '#0d0d0d'); }
      else { pg.addColorStop(0, '#ffffff'); pg.addColorStop(1, '#cfcfcf'); }
      ctx.fillStyle = pg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.25)';
      ctx.lineWidth = .6;
      ctx.stroke();
    }
  }

  // 最后一手标记
  const last = room.game.lastMove;
  if (last) {
    const cx = pad + last.x * cell, cy = pad + last.y * cell;
    ctx.beginPath();
    ctx.arc(cx, cy, r * .38, 0, Math.PI * 2);
    ctx.fillStyle = last.color === 1 ? '#fff' : '#e74c3c';
    ctx.fill();
  }

  // 胜利连线
  const winLine = room.game.winLine;
  if (winLine && winLine.length >= 2) {
    ctx.beginPath();
    ctx.moveTo(pad + winLine[0].x * cell, pad + winLine[0].y * cell);
    for (const p of winLine.slice(1)) ctx.lineTo(pad + p.x * cell, pad + p.y * cell);
    ctx.strokeStyle = 'rgba(231, 76, 60, .9)';
    ctx.lineWidth = Math.max(2, cell * .14);
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

// 点击落子
canvas.addEventListener('click', async (e) => {
  if (!room || room.status !== 'playing') return;
  const myColor = youAre === 0 ? 1 : 2;
  if (room.game.current !== myColor) return showToast('还没轮到你');
  const rect = canvas.getBoundingClientRect();
  const pad = rect.width * 0.065;
  const cell = (rect.width - pad * 2) / (GRID - 1);
  const x = Math.round((e.clientX - rect.left - pad) / cell);
  const y = Math.round((e.clientY - rect.top - pad) / cell);
  if (x < 0 || x >= GRID || y < 0 || y >= GRID) return;
  const res = await emit('move', { x, y });
  if (!res.ok) showToast(res.error || '落子失败', 'error');
});

window.addEventListener('resize', () => drawBoard());

// ---------- 版本检查：改进部署后提示用户刷新即可运行新版本 ----------
let currentVersion = null;
function setVerBadge(v) {
  const el = $('verBadge');
  if (el && v) el.textContent = 'v ' + v;
}
async function checkVersion() {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (currentVersion === null) { currentVersion = data.version; setVerBadge(data.version); return; }
    if (data.version !== currentVersion) {
      currentVersion = data.version;
      setVerBadge(data.version);
      $('updateBanner').classList.remove('hidden');
      showToast('已上线改进版本，点击顶部「点击刷新」即可体验', 'success');
    }
  } catch (_) { /* 网络波动，下次再查 */ }
}
$('btnReload').addEventListener('click', () => location.reload());

// ---------- 启动 ----------
connect();
checkVersion();
setInterval(checkVersion, 20000);
