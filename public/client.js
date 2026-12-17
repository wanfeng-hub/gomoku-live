'use strict';

// =====================================================================
// 集成页面主逻辑：匹配链接区（选游戏 / 大厅 / 房间 / 通用渲染器）
// + 运行链路监控 + 与创作区的多游戏联动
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

// 游戏目录（来自 /api/studio 的 catalog.games）
let catalog = null;
let selectedGame = localStorage.getItem('wb_game') || '';

function gameMeta(gameId) {
  const list = (catalog && catalog.games) || [];
  return list.find((g) => g.id === gameId) || null;
}

/** 通用规则摘要：按插件声明的 fields 逐项取选项名拼接（与服务端 describe 同源同参） */
function summaryOf(meta, cfg) {
  if (!meta || !Array.isArray(meta.fields) || !cfg) return '';
  return meta.fields
    .map((f) => {
      const hit = (f.options || []).find((o) => String(o.id) === String(cfg[f.key]));
      return hit ? hit.name : '';
    })
    .filter(Boolean)
    .join(' · ');
}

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

// ---------- 大厅：游戏类型选择 ----------
function initGameSelection() {
  const games = (catalog && catalog.games) || [];
  if (!games.length) return;
  if (!selectedGame || !games.some((g) => g.id === selectedGame)) {
    selectedGame = catalog.defaultGame || games[0].id;
  }
  renderGamePicker();
}

function renderGamePicker() {
  const wrap = $('gameCards');
  if (!wrap || !catalog) return;
  const games = catalog.games || [];
  const st = window.Studio?.getState?.();
  wrap.textContent = '';
  games.forEach((g) => {
    const cfg = st && st.logic ? st.logic[g.id] : g.defaults;
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'game-card' + (g.id === selectedGame ? ' active' : '');
    card.setAttribute('role', 'radio');
    card.setAttribute('aria-checked', g.id === selectedGame ? 'true' : 'false');
    card.dataset.game = g.id;

    const top = document.createElement('div');
    top.className = 'game-card-top';
    const name = document.createElement('strong');
    name.textContent = g.name;
    const badge = document.createElement('span');
    badge.className = 'game-badge ' + g.family;
    badge.textContent = g.familyName || g.family;
    top.append(name, badge);

    const tagline = document.createElement('div');
    tagline.className = 'game-card-tagline';
    tagline.textContent = g.tagline || '';

    const rule = document.createElement('div');
    rule.className = 'game-card-rule';
    rule.textContent = summaryOf(g, cfg) || g.summary || '';

    card.append(top, tagline, rule);
    card.title = g.desc || '';
    card.addEventListener('click', () => {
      selectedGame = g.id;
      localStorage.setItem('wb_game', selectedGame);
      renderGamePicker();
      updateLobbyRule();
    });
    wrap.appendChild(card);
  });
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
    const d = data || {};
    const cfg = d.summary ? ` · ${d.summary}` : '';
    const tip = d.family === 'realtime' ? '（方向键 / WASD 控制）' : '';
    showToast(`${d.name || '对局'}开始！${cfg}${tip}`, 'success');
  });
  socket.on('server-restarting', (data) => showToast(data?.reason || '服务正在更新…', 'success'));
  socket.on('turn-timeout', (data) => {
    const myColor = youAre === 0 ? 1 : 2;
    if (data && data.color) showToast(`${data.color === myColor ? '你' : '对手'}超时，服务端已自动行动`, '');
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
  $('snakePad').classList.add('hidden');
  roomView.classList.add('hidden');
  lobby.classList.remove('hidden');
}

// ---------- 大厅动作 ----------
async function startRoom(kind) {
  const name = getName();
  let res;
  if (kind === 'create') res = await emit('create-room', { name, token: myToken, game: selectedGame });
  else if (kind === 'quick') res = await emit('quick-match', { name, token: myToken, game: selectedGame });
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

// 邀请链接：先展示邀请条，输入昵称后加入（游戏类型由房间决定）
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

// ---------- 房间状态更新（含行动 / 胜利特效触发，按渲染类型分派） ----------
function onRoomUpdate(data) {
  const prev = room;
  const sameRoom = prev && prev.code === data.code;
  room = data;
  youAre = typeof data.youAre === 'number' ? data.youAre : youAre;
  if (roomView.classList.contains('hidden')) enterRoomView();
  renderRoom();

  const g = data.game;
  const pg = sameRoom && prev.game ? prev.game : null;
  if (pg && data.status === 'playing' && prev.status === 'playing') {
    if (g.kind === 'grid' && g.lastMove && g.moveCount === pg.moveCount + 1) {
      window.Studio?.triggerPlace(g.lastMove);
    } else if (g.kind === 'snake' && (g.eatSeq || 0) > (pg.eatSeq || 0) && g.lastEat) {
      window.Studio?.triggerPlace(g.lastEat);
    }
  }
  // 胜利 / 终局特效 + 音效
  if (sameRoom && prev.status === 'playing' && data.status === 'finished' && g.winner !== 0) {
    const key = data.code + ':' + g.moveCount + ':' + g.winner + ':' + (g.winnerReason || '');
    if (winKey !== key) {
      winKey = key;
      const myColor = youAre === 0 ? 1 : 2;
      window.Studio?.triggerWin(g.winner === myColor);
    }
  }
  if (data.status !== 'finished') winKey = '';
}

// ---------- 房间渲染 ----------
function starterText(g, meta) {
  const names = (meta && meta.seatNames) || ['先手方', '后手方'];
  return g.firstPlayer === 2 ? `${names[1]}先手` : `${names[0]}先手`;
}

function hintText() {
  const g = room.game;
  const meta = gameMeta(room.gameId);
  if (room.view === 'snake') {
    return `${g.cols}×${g.rows} 竞技场 · 每步 ${g.speedMs}ms · ${g.wrap ? '穿墙循环' : '撞墙淘汰'} · 方向键 / WASD 或屏幕方向键控制`;
  }
  if (g.variant === 'reversi') {
    const c = g.counts || { 1: 0, 2: 0 };
    return `${g.cols}×${g.rows} 黑白棋 · 落子夹击翻转 · 黑 ${c[1]} : 白 ${c[2]} · 点击高亮空位落子`;
  }
  if (g.gravity) {
    return `${g.cols} 列 × ${g.rows} 行 · ${g.winLength} 连获胜 · ${starterText(g, meta)} · 点击列投放棋子（落至最低空位）`;
  }
  return `${g.cols}×${g.rows} · ${g.winLength} 连获胜 · ${starterText(g, meta)} · 点击交叉点落子`;
}

function renderRoom() {
  if (!room) return;
  const meta = gameMeta(room.gameId);
  const seats = room.players;
  $('roomCode').textContent = room.code;
  $('roomGameTag').textContent = room.gameName || (meta && meta.name) || '对局';

  for (let i = 0; i < 2; i += 1) {
    const el = $('seat' + i);
    const p = seats[i];
    const nameEl = el.querySelector('.player-name');
    const statusEl = el.querySelector('.player-status');
    const readyEl = el.querySelector('.ready-tag');
    const defaultLabel = (meta && meta.seatNames && meta.seatNames[i]) || (i === 0 ? '先手方' : '后手方');
    if (p) {
      nameEl.textContent = p.name + (youAre === i ? '（你）' : '');
      statusEl.textContent = (p.label || defaultLabel) + (p.isHost ? ' · 房主' : '') + (p.connected ? '' : ' · 已断线');
      readyEl.classList.toggle('hidden', !p.ready);
    } else {
      nameEl.textContent = '等待加入…';
      statusEl.textContent = defaultLabel + (i === 0 ? ' · 房主' : '');
      readyEl.classList.add('hidden');
    }
    el.classList.toggle('active', youAre === i);
  }

  const g = room.game;
  $('boardHint').textContent = hintText();

  const readyBtn = $('btnReady');
  const me = seats[youAre];
  const myColor = youAre === 0 ? 1 : 2;
  const turnBanner = $('turnBanner');
  $('snakePad').classList.toggle('hidden', !(room.view === 'snake' && room.status === 'playing'));

  if (room.status === 'waiting') {
    readyBtn.classList.remove('hidden');
    readyBtn.textContent = me?.ready ? '取消准备' : '准备开始';
    readyBtn.disabled = !me || !me.connected;
    $('resultOverlay').classList.add('hidden');
    turnBanner.textContent = me?.ready ? '已准备，等待对手…' : (seats.every(Boolean) ? '双方就位，点击准备开始' : '等待玩家加入…');
    turnBanner.classList.remove('active');
  } else if (room.status === 'playing') {
    readyBtn.classList.add('hidden');
    $('resultOverlay').classList.add('hidden');
    if (room.view === 'snake') {
      const mine = (g.snakes || []).find((s) => s.color === myColor);
      const alive = g.snakes ? g.snakes.filter((s) => s.alive).length : 2;
      turnBanner.textContent = mine && mine.alive
        ? `对局进行中 · 你的长度 ${mine.body.length} · 得分 ${mine.score}`
        : (alive > 0 ? '你已出局，观战中…' : '对局结束');
      turnBanner.classList.toggle('active', !!(mine && mine.alive));
    } else {
      const myTurn = g.current === myColor;
      if (myTurn && g.passed) turnBanner.textContent = '对手无处可下，继续由你行动';
      else turnBanner.textContent = myTurn ? '轮到你行动' : '对手思考中…';
      turnBanner.classList.toggle('active', myTurn);
    }
  } else {
    readyBtn.classList.add('hidden');
    showResult();
  }
  drawBoard();
}

function showResult() {
  const g = room.game;
  const winner = g.winner;
  const myColor = youAre === 0 ? 1 : 2;
  const iWon = winner === myColor;
  $('resultIcon').textContent = winner === 3 ? '🤝' : iWon ? '🏆' : '😔';
  $('resultText').textContent = winner === 3 ? '平局！' : iWon ? '你赢了！' : '你输了，再来一局？';
  $('resultSub').textContent = g.winnerReason || (winner === 3 ? '势均力敌' : '');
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

// =====================================================================
// 通用 Canvas 渲染器：按 room.view / game.kind 分派（网格棋类 / 贪吃蛇竞技场）
// =====================================================================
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

/** 网格几何：交叉点布局（五子棋/井字棋）或格子布局（四子棋/黑白棋） */
function gridGeom(g, S) {
  const cellBased = !!g.gravity || g.variant === 'reversi';
  if (cellBased) {
    const pad = S * 0.035;
    const cell = Math.min((S - pad * 2) / g.cols, (S - pad * 2) / g.rows);
    const ox = (S - cell * g.cols) / 2;
    const oy = (S - cell * g.rows) / 2;
    return {
      cellBased: true, cols: g.cols, rows: g.rows, cell, pad, ox, oy, stoneR: cell * 0.4,
      pos: (x, y) => ({ x: ox + (x + 0.5) * cell, y: oy + (y + 0.5) * cell }),
    };
  }
  const pad = S * 0.065;
  const cell = (S - pad * 2) / (g.cols - 1);
  return {
    cellBased: false, cols: g.cols, rows: g.rows, cell, pad, ox: pad, oy: pad, stoneR: cell * 0.44,
    pos: (x, y) => ({ x: pad + x * cell, y: pad + y * cell }),
  };
}

function drawPlaceAnim(geom, pal) {
  const pa = window.Studio?.placeAnim;
  if (!pa) return;
  if (pa.x >= geom.cols || pa.y >= geom.rows || pa.x < 0 || pa.y < 0) return;
  const age = (performance.now() - pa.ts) / 560;
  if (age >= 1.12) return;
  const type = window.Studio?.getState()?.fx?.place || 'none';
  if (type === 'none') return;
  const p = geom.pos(pa.x, pa.y);
  const r = geom.cell * (geom.cellBased ? 0.38 : 0.44);
  const k = Math.max(0, Math.min(1, age));
  if (type === 'ripple') {
    for (let i = 0; i < 2; i += 1) {
      const rr = r * (1 + k * 2.2 + i * 0.6);
      ctx.globalAlpha = Math.max(0, 1 - k) * (i === 0 ? 0.75 : 0.4);
      ctx.strokeStyle = pal.markOnBlack || '#ffffff';
      ctx.lineWidth = Math.max(1.2, r * 0.14 * (1 - k * 0.5));
      ctx.beginPath();
      ctx.arc(p.x, p.y, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (type === 'pop') {
    ctx.globalAlpha = Math.max(0, 1 - k);
    ctx.strokeStyle = pal.markOnWhite || '#ffd166';
    ctx.lineWidth = Math.max(1.5, r * 0.2 * (1 - k));
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * (1.15 + Math.sin(k * Math.PI) * 0.5), 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(255,255,255,${(0.34 * (1 - k)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r * Math.max(0, 1 - k), 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'spark') {
    for (let i = 0; i < 10; i += 1) {
      const ang = (Math.PI * 2 * i) / 10 + pa.x * 0.7 + pa.y * 0.3;
      const dist = r * 0.5 + k * r * 3.2;
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.fillStyle = i % 2 === 0 ? '#ffd166' : '#fff1c9';
      ctx.beginPath();
      ctx.arc(p.x + Math.cos(ang) * dist, p.y + Math.sin(ang) * dist, Math.max(0.6, r * 0.18 * (1 - k * 0.7)), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  ensureAnim(600);
}

function stoneDisc(cx, cy, r, kind) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  const pg = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.32, r * 0.1, cx, cy, r);
  if (kind === 'black') { pg.addColorStop(0, '#6b6b6b'); pg.addColorStop(1, '#0d0d0d'); }
  else if (kind === 'white') { pg.addColorStop(0, '#ffffff'); pg.addColorStop(1, '#cfcfcf'); }
  else if (kind === 'red') { pg.addColorStop(0, '#ff8a8a'); pg.addColorStop(1, '#b91c1c'); }
  else { pg.addColorStop(0, '#fff3a3'); pg.addColorStop(1, '#d69e00'); }
  ctx.fillStyle = pg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.28)';
  ctx.lineWidth = Math.max(0.8, r * 0.045);
  ctx.stroke();
}

function drawGrid(g, S) {
  const pal = window.Studio?.boardPalette() || { from: '#ecc36d', to: '#cf9a35', line: 'rgba(80,50,10,.55)', star: 'rgba(70,40,5,.78)', markOnBlack: '#ffffff', markOnWhite: '#e74c3c' };
  const geom = gridGeom(g, S);
  const { cols, rows, cell, pos } = geom;
  const isReversi = g.variant === 'reversi';

  // 棋盘底
  const grad = ctx.createLinearGradient(0, 0, S, S);
  grad.addColorStop(0, pal.from);
  grad.addColorStop(1, pal.to);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  if (geom.cellBased) {
    // 格子类：四子棋槽位 / 黑白棋棋盘格
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        const p = pos(x, y);
        if (isReversi) {
          ctx.fillStyle = (x + y) % 2 === 0 ? 'rgba(255,255,255,.09)' : 'rgba(0,0,0,.16)';
          ctx.fillRect(p.x - cell / 2, p.y - cell / 2, cell, cell);
        } else {
          // 四子棋：每格一个圆角槽
          const inset = cell * 0.06;
          ctx.fillStyle = 'rgba(0,0,0,.14)';
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(p.x - cell / 2 + inset, p.y - cell / 2 + inset, cell - inset * 2, cell - inset * 2, cell * 0.16);
          else ctx.rect(p.x - cell / 2 + inset, p.y - cell / 2 + inset, cell - inset * 2, cell - inset * 2);
          ctx.fill();
        }
      }
    }
    if (!isReversi) {
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = Math.max(1, S / 420);
      ctx.strokeRect(geom.ox, geom.oy, cell * cols, cell * rows);
    }
  } else {
    // 交叉点类：网格线 + 星位
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = Math.max(1, S / 480);
    ctx.beginPath();
    for (let i = 0; i < cols; i += 1) {
      const p = geom.pad + i * cell;
      ctx.moveTo(geom.pad, p);
      ctx.lineTo(S - geom.pad, p);
      ctx.moveTo(p, geom.pad);
      ctx.lineTo(p, S - geom.pad);
    }
    ctx.stroke();
    if (cols === rows) {
      ctx.fillStyle = pal.star;
      for (const [sx, sy] of starPoints(cols)) {
        const p = pos(sx, sy);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(2, cell * 0.09), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 棋子
  const board = g.board || [];
  const r = geom.stoneR;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const v = board[y] && board[y][x];
      if (!v) continue;
      const p = pos(x, y);
      let kind;
      if (isReversi) kind = v === 1 ? 'black' : 'white';
      else if (g.gravity) kind = v === 1 ? 'red' : 'yellow';
      else kind = v === 1 ? 'black' : 'white';
      stoneDisc(p.x, p.y, r, kind);
      if (g.gravity) {
        // 四子棋中心孔
        ctx.beginPath();
        ctx.arc(p.x, p.y, r * 0.34, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,.22)';
        ctx.fill();
      }
    }
  }

  // 黑白棋：当前玩家合法落点提示
  if (isReversi && room.status === 'playing' && g.current === (youAre === 0 ? 1 : 2) && Array.isArray(g.legal)) {
    for (const m of g.legal) {
      const p = pos(m.x, m.y);
      ctx.beginPath();
      ctx.arc(p.x, p.y, cell * 0.13, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 209, 102, .9)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  // 行动动效
  drawPlaceAnim(geom, pal);

  // 最后一手标记
  const last = g.lastMove;
  const markType = window.Studio?.getState()?.fx?.last || 'dot';
  if (last && markType !== 'none') {
    const p = pos(last.x, last.y);
    let col;
    if (isReversi) col = '#ffd166';
    else if (g.gravity) col = last.color === 1 ? '#ffffff' : '#3f2d00';
    else col = last.color === 1 ? (pal.markOnBlack || '#fff') : (pal.markOnWhite || '#e74c3c');
    if (markType === 'ring') {
      ctx.strokeStyle = col;
      ctx.lineWidth = Math.max(1.5, r * 0.16);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.14, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 0.3, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    }
  }

  // 胜利连线
  const winLine = g.winLine;
  if (winLine && winLine.length >= 2) {
    const a = pos(winLine[0].x, winLine[0].y);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    for (const pt of winLine.slice(1)) {
      const q = pos(pt.x, pt.y);
      ctx.lineTo(q.x, q.y);
    }
    ctx.strokeStyle = 'rgba(231, 76, 60, .9)';
    ctx.lineWidth = Math.max(2, cell * 0.14);
    ctx.lineCap = 'round';
    ctx.stroke();
  }
}

function drawSnake(g, S) {
  const pal = window.Studio?.boardPalette() || { from: '#ecc36d', to: '#cf9a35', line: 'rgba(80,50,10,.55)' };
  const pad = S * 0.028;
  const cell = (S - pad * 2) / g.cols;
  const pos = (x, y) => ({ x: pad + (x + 0.5) * cell, y: pad + (y + 0.5) * cell });
  const geom = { cellBased: true, cols: g.cols, rows: g.rows, cell, pad, ox: pad, oy: pad, stoneR: cell * 0.36, pos };

  // 竞技场底
  const grad = ctx.createLinearGradient(0, 0, S, S);
  grad.addColorStop(0, pal.from);
  grad.addColorStop(1, pal.to);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // 细网格
  ctx.strokeStyle = 'rgba(0,0,0,.10)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= g.cols; i += 1) {
    const p = pad + i * cell;
    ctx.moveTo(p, pad);
    ctx.lineTo(p, S - pad);
    ctx.moveTo(pad, p);
    ctx.lineTo(S - pad, p);
  }
  ctx.stroke();

  // 边界：穿墙模式用虚线提示
  ctx.strokeStyle = g.wrap ? 'rgba(255,255,255,.75)' : 'rgba(0,0,0,.45)';
  ctx.lineWidth = Math.max(2, S / 220);
  ctx.setLineDash(g.wrap ? [cell * 0.5, cell * 0.35] : []);
  ctx.strokeRect(pad, pad, cell * g.cols, cell * g.rows);
  ctx.setLineDash([]);

  // 果实
  if (g.food) {
    const p = pos(g.food.x, g.food.y);
    const t = performance.now() / 1000;
    const rr = cell * (0.3 + 0.04 * Math.sin(t * 6));
    const fg = ctx.createRadialGradient(p.x - rr * 0.3, p.y - rr * 0.3, rr * 0.1, p.x, p.y, rr);
    fg.addColorStop(0, '#ffd1d1');
    fg.addColorStop(0.5, '#ff5d73');
    fg.addColorStop(1, '#b91c1c');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(p.x, p.y, rr, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.ellipse(p.x + rr * 0.35, p.y - rr * 0.75, rr * 0.38, rr * 0.18, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }

  // 蛇身（先尾后头）
  const baseColor = { 1: ['#22d3ee', '#0e7490', '#a5f3fc'], 2: ['#fb923c', '#c2410c', '#fed7aa'] };
  for (const s of g.snakes || []) {
    const [bodyCol, edgeCol, headCol] = baseColor[s.color] || baseColor[1];
    const body = s.body || [];
    for (let i = body.length - 1; i >= 0; i -= 1) {
      const p = pos(body[i].x, body[i].y);
      const isHead = i === 0;
      const rr = cell * (isHead ? 0.46 : 0.4);
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(p.x - rr, p.y - rr, rr * 2, rr * 2, rr * 0.42);
      else ctx.rect(p.x - rr, p.y - rr, rr * 2, rr * 2);
      if (!s.alive) ctx.fillStyle = 'rgba(100,116,139,.55)';
      else ctx.fillStyle = isHead ? headCol : bodyCol;
      ctx.fill();
      ctx.strokeStyle = s.alive ? edgeCol : 'rgba(51,65,85,.7)';
      ctx.lineWidth = Math.max(1, cell * 0.06);
      ctx.stroke();

      if (isHead) {
        const d = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }[s.dir] || { x: 1, y: 0 };
        const px = -d.y;
        const py = d.x;
        for (const sign of [1, -1]) {
          const ex = p.x + d.x * rr * 0.34 + px * sign * rr * 0.38;
          const ey = p.y + d.y * rr * 0.34 + py * sign * rr * 0.38;
          ctx.beginPath();
          ctx.arc(ex, ey, Math.max(1.5, rr * 0.22), 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(ex + d.x * rr * 0.06, ey + d.y * rr * 0.06, Math.max(0.8, rr * 0.11), 0, Math.PI * 2);
          ctx.fillStyle = '#0f172a';
          ctx.fill();
        }
      }
    }
  }

  // 吃果实特效（复用创作区行动动效）
  drawPlaceAnim(geom, pal);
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
  if (g.kind === 'snake') drawSnake(g, S);
  else if (g.kind === 'grid') drawGrid(g, S);
}

// ---------- 输入：网格点击 / 贪吃蛇方向键 ----------
canvas.addEventListener('click', async (e) => {
  if (!room || room.status !== 'playing') return;
  const g = room.game;
  if (g.kind !== 'grid') return;
  const myColor = youAre === 0 ? 1 : 2;
  if (g.current !== myColor) return showToast('还没轮到你');
  const rect = canvas.getBoundingClientRect();
  const geom = gridGeom(g, rect.width);
  const px = (e.clientX - rect.left - geom.ox) / geom.cell;
  const py = (e.clientY - rect.top - geom.oy) / geom.cell;
  let payload;
  if (geom.cellBased) {
    const x = Math.floor(px);
    const y = Math.floor(py);
    if (x < 0 || x >= g.cols) return;
    if (g.gravity) {
      payload = { x };
    } else {
      if (y < 0 || y >= g.rows) return;
      payload = { x, y };
    }
  } else {
    const x = Math.round(px);
    const y = Math.round(py);
    if (x < 0 || x >= g.cols || y < 0 || y >= g.rows) return;
    if (Math.abs(px - x) > 0.45 || Math.abs(py - y) > 0.45) return;
    payload = { x, y };
  }
  const res = await emit('input', payload);
  if (!res.ok) showToast(res.error || '操作失败', 'error');
});

const KEY_DIR = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  w: 'up', s: 'down', a: 'left', d: 'right',
};

function sendDir(dir) {
  if (!room || room.status !== 'playing' || room.view !== 'snake') return;
  emit('input', { dir }).then((res) => {
    if (res && res.ok === false && res.error && !/掉头|出局|结束/.test(res.error)) showToast(res.error, 'error');
  }).catch(() => {});
}

window.addEventListener('keydown', (e) => {
  if (!room || room.status !== 'playing' || room.view !== 'snake') return;
  const dir = KEY_DIR[e.key] || KEY_DIR[String(e.key || '').toLowerCase()];
  if (!dir) return;
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  e.preventDefault();
  sendDir(dir);
});

document.querySelectorAll('#snakePad button').forEach((btn) => {
  btn.addEventListener('click', () => sendDir(btn.dataset.dir));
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
      const unit = rm.gameId === 'snake' ? '步' : '手';
      info.textContent = `${rm.gameName || '对局'} · ${who} · ${rm.summary || ''} · ${rm.moveCount ?? 0} ${unit}`;
      info.title = info.textContent;
      row.append(code, st, info);
      listEl.appendChild(row);
    });
  }
  const dist = $('opsGameDist');
  if (dist) {
    const games = Array.isArray(o.games) ? o.games : [];
    dist.textContent = games.length ? '游戏分布：' + games.map((g) => `${g.name} ${g.rooms ?? 0}`).join(' · ') : '';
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
// 大厅规则条：跟随「当前选中的游戏类型」与创作区对应游戏的逻辑配置
function updateLobbyRule() {
  const bar = $('lobbyRule');
  const meta = gameMeta(selectedGame);
  const st = window.Studio?.getState?.();
  if (!bar) return;
  if (!meta) { bar.textContent = '正在加载游戏引擎…'; return; }
  const cfg = (st && st.logic && st.logic[selectedGame]) || meta.defaults;
  bar.textContent = `${meta.name} · ${summaryOf(meta, cfg) || meta.summary}`;
}

window.Studio?.onAnim?.(ensureAnim);
window.Studio?.onStateChange?.(() => {
  renderGamePicker();
  updateLobbyRule();
  drawBoard();
});
window.Studio?.init?.()
  .then(() => {
    catalog = window.Studio.getCatalog();
    initGameSelection();
    updateLobbyRule();
    drawBoard();
  })
  .catch((err) => showToast('创作区初始化失败：' + err.message, 'error'));

connect();
checkVersion();
setInterval(checkVersion, 20000);
loadOps();
setInterval(loadOps, 3000);
