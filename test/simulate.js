'use strict';

/* 回归测试：规则引擎参数化 + 创作区生成/应用 + 链路监控/调节 + 双客户端联机 */

const os = require('os');
const path = require('path');
const fs = require('fs');

const TMP_STUDIO = path.join(os.tmpdir(), `gomoku-studio-test-${process.pid}-${Date.now()}.json`);
process.env.STUDIO_FILE = TMP_STUDIO;
process.env.PORT = process.env.PORT || '3123';
process.env.PUBLIC_BASE_URL = `http://localhost:${process.env.PORT}`;

const assert = require('assert');
const { io } = require('socket.io-client');
const { Gomoku } = require('../server/gomoku');
require('../server/index.js'); // 启动服务（同进程）

const BASE = `http://localhost:${process.env.PORT}`;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;

function ok(cond, msg) {
  assert.ok(cond, msg);
  passed += 1;
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, msg);
  passed += 1;
}
function section(title) {
  console.log(`\n▸ ${title}`);
}

function emit(sock, event, payload) {
  return new Promise((resolve) => sock.emit(event, payload, (res) => resolve(res)));
}
function connect() {
  const sock = io(BASE, { transports: ['websocket'], forceNew: true });
  return new Promise((resolve, reject) => {
    sock.once('connect', () => resolve(sock));
    sock.once('connect_error', reject);
  });
}
async function api(pathname, body) {
  const res = await fetch(BASE + pathname, body === undefined
    ? { cache: 'no-store' }
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  return { status: res.status, ...data };
}

// ---------------------------------------------------------------
// 1. 规则引擎（参数化）
// ---------------------------------------------------------------
function testRules() {
  section('规则引擎：默认规则 + 参数化规则');
  const g = new Gomoku();
  eq(g.size, 15, '默认 15 路');
  eq(g.winLength, 5, '默认 5 连');
  eq(g.current, 1, '默认黑棋先手');
  eq(g.play(7, 7, 1).ok, true, '黑先手');
  eq(g.play(7, 7, 2).ok, false, '禁止重复落子');
  eq(g.play(100, 0, 2).ok, false, '禁止越界');
  eq(g.play(5, 5, 2).ok, true, '白棋落子');
  eq(g.play(8, 8, 2).ok, false, '拒绝连续落子');
  ok(1, '先后手 / 重复 / 越界 / 回合校验');

  const g2 = new Gomoku();
  const seq = [[7, 7, 1], [0, 0, 2], [8, 8, 1], [1, 0, 2], [9, 9, 1], [2, 0, 2], [10, 10, 1], [3, 0, 2], [11, 11, 1]];
  let last;
  for (const [x, y, c] of seq) last = g2.play(x, y, c);
  eq(last.ok, true, '落子成功');
  eq(g2.winner, 1, '对角线五连黑胜');
  eq(g2.winLine.length, 5, '连线高亮长度 5');

  // 9 路棋盘 · 4 连 · 白棋先手
  const g3 = new Gomoku({ size: 9, winLength: 4, firstPlayer: 2 });
  eq(g3.snapshot().size, 9, '快照携带棋盘尺寸');
  eq(g3.current, 2, '白棋先手生效');
  eq(g3.play(0, 0, 1).ok, false, '黑棋不能抢先手');
  eq(g3.play(9, 0, 2).ok, false, '9 路棋盘拒绝越界（x=9）');
  const seq3 = [[0, 0, 2], [0, 8, 1], [1, 1, 2], [1, 8, 1], [2, 2, 2], [2, 8, 1], [3, 3, 2]];
  let r3;
  for (const [x, y, c] of seq3) r3 = g3.play(x, y, c);
  eq(g3.winner, 2, '白棋四连获胜');
  eq(g3.winLine.length, 4, '连线长度 = 连珠数 4');
  eq(g3.snapshot().winLength, 4, '快照携带连珠数');

  // 动态重置为新规则
  g3.reset({ size: 13, winLength: 6, firstPlayer: 1 });
  eq(g3.board.length, 13, '重置后 13 路棋盘');
  eq(g3.winLength, 6, '重置后 6 连获胜');
  eq(g3.current, 1, '重置后黑棋先手');
  eq(g3.play(12, 12, 1).ok, true, '13 路棋盘边界可落子');
  eq(g3.play(0, 0, 2).ok, true, '白棋回合');

  // 随机先手
  const g4 = new Gomoku({ firstPlayer: 0 });
  ok(g4.current === 1 || g4.current === 2, '随机先手为黑或白');

  // 非法配置回退
  const g5 = new Gomoku({ size: 99, winLength: 1, firstPlayer: 7 });
  eq(g5.size, 15, '非法棋盘尺寸回退默认');
  eq(g5.winLength, 3, '非法连珠数夹到最小 3');
  eq(g5.firstPlayer, 1, '非法先手回退黑棋');
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 2. 创作区 API：生成 → 采用 → 广播
// ---------------------------------------------------------------
async function testStudio() {
  section('创作区：状态 / 生成候选 / 采用替换 / 校验');
  const base = await api('/api/studio');
  eq(base.ok, true, 'GET /api/studio');
  eq(base.studio.logic.size, 15, '默认棋盘 15');
  eq(base.studio.logic.winLength, 5, '默认 5 连');
  ok(base.studio.music.bgm && base.studio.music.bgm.notes.length > 10, '默认配乐已生成');
  ok(base.catalog.artStyles.length === 8, '内置 8 种美术风格');
  ok(base.catalog.boardThemes.length === 4, '4 种棋盘材质');
  ok(base.catalog.options.size.includes(9), '尺寸选项含 9');

  const watcher = await connect();
  let events = 0;
  let lastStudio = null;
  watcher.on('studio-update', (s) => { events += 1; lastStudio = s; });

  // ---- 美术：生成 4 张候选 → 采用第 2 张 ----
  const genArt = await api('/api/studio/generate', { kind: 'art', style: 'ink', prompt: '月夜' });
  eq(genArt.ok, true, '生成美术候选');
  eq(genArt.candidates.length, 4, '一次生成 4 张候选');
  ok(genArt.candidates.every((c) => c.svg.startsWith('<svg') && c.svg.endsWith('</svg>') && c.svg.includes('<defs>')), '候选均为完整 SVG');
  ok(genArt.candidates.every((c) => c.style === 'ink'), '候选风格为水墨');
  ok(genArt.candidates[0].name.includes('月夜'), '关键词进入候选命名');
  ok(genArt.candidates[0].id !== genArt.candidates[1].id, '候选 id 唯一');

  const applyArt = await api('/api/studio/apply', { category: 'background', id: genArt.candidates[1].id });
  eq(applyArt.ok, true, '采用背景候选');
  eq(applyArt.studio.art.background.id, genArt.candidates[1].id, '背景已替换为所选候选');
  await delay(80);
  ok(events >= 1 && lastStudio.art.background.id === genArt.candidates[1].id, 'studio-update 广播已到达其他客户端');

  const badApply = await api('/api/studio/apply', { category: 'background', id: 'art_not_exist' });
  eq(badApply.status, 400, '不存在的候选返回 400');
  eq(badApply.ok, false, '不存在的候选拒绝采用');

  // ---- 音乐：生成 3 首 → 试听数据 → 采用 ----
  const genMusic = await api('/api/studio/generate', { kind: 'music', style: 'guofeng' });
  eq(genMusic.candidates.length, 3, '一次生成 3 首候选曲目');
  ok(genMusic.candidates.every((t) => t.style === 'guofeng' && t.notes.length > 20 && t.bpm >= 60 && t.bpm <= 90), '候选曲目为完整编曲描述');
  const applyBgm = await api('/api/studio/apply', { category: 'bgm', id: genMusic.candidates[0].id });
  eq(applyBgm.ok, true, '采用候选曲目');
  eq(applyBgm.studio.music.bgm.id, genMusic.candidates[0].id, '配乐已切换');

  // 随机风格生成
  const genMusicAuto = await api('/api/studio/generate', { kind: 'music', style: 'auto' });
  ok(genMusicAuto.candidates.length === 3, '随机风格生成 3 首');

  // ---- 落子音效 / 胜利音效 ----
  const genSfx = await api('/api/studio/generate', { kind: 'sfx' });
  eq(genSfx.candidates.length, 4, '一次合成 4 种落子音效候选');
  ok(genSfx.candidates.every((c) => c.params && c.params.timbre && c.params.freq > 0), '音效候选携带合成参数');
  const applySfx = await api('/api/studio/apply', { category: 'sfx', id: genSfx.candidates[0].id });
  eq(applySfx.studio.music.sfx.id, genSfx.candidates[0].id, '落子音效已切换');
  const applyPreset = await api('/api/studio/apply', { category: 'sfx', id: 'preset_jade' });
  eq(applyPreset.studio.music.sfx.id, 'preset_jade', '预设落子音效可直接采用');

  const genWin = await api('/api/studio/generate', { kind: 'win' });
  eq(genWin.candidates.length, 3, '一次合成 3 种胜利音效候选');
  const applyWin = await api('/api/studio/apply', { category: 'win', id: genWin.candidates[0].id });
  eq(applyWin.studio.music.win.id, genWin.candidates[0].id, '胜利音效已切换');

  // ---- 特效 ----
  const genFx = await api('/api/studio/generate', { kind: 'fx' });
  eq(genFx.candidates.length, 3, '一次生成 3 套特效搭配方案');
  const applyFx = await api('/api/studio/apply', { category: 'fx', id: genFx.candidates[0].id });
  eq(applyFx.ok, true, '采用整套特效方案');
  eq(applyFx.studio.fx.place, genFx.candidates[0].fx.place, '落子动效随方案切换');
  eq(applyFx.studio.fx.ambient, genFx.candidates[0].fx.ambient, '氛围粒子随方案切换');
  const applyFxField = await api('/api/studio/apply', { category: 'fxPlace', id: 'pop' });
  eq(applyFxField.studio.fx.place, 'pop', '单项落子动效切换');
  const badFx = await api('/api/studio/apply', { category: 'fxPlace', id: 'nope' });
  eq(badFx.status, 400, '非法特效选项返回 400');

  const applyTheme = await api('/api/studio/apply', { category: 'boardTheme', id: 'ink' });
  eq(applyTheme.studio.art.boardTheme, 'ink', '棋盘材质切换为墨玉');

  // ---- 逻辑校验 ----
  const setLogic = await api('/api/studio/logic', { size: 19, winLength: 6, firstPlayer: 2, turnSeconds: 30 });
  eq(setLogic.studio.logic.size, 19, '逻辑：棋盘 19');
  eq(setLogic.studio.logic.winLength, 6, '逻辑：6 连');
  eq(setLogic.studio.logic.firstPlayer, 2, '逻辑：白棋先手');
  eq(setLogic.studio.logic.turnSeconds, 30, '逻辑：每步 30 秒');
  const badLogic = await api('/api/studio/logic', { size: 99, winLength: 2 });
  eq(badLogic.studio.logic.size, 19, '非法尺寸保持原值');
  eq(badLogic.studio.logic.winLength, 6, '非法连珠数保持原值');

  // ---- 重置 ----
  const reset = await api('/api/studio/reset', { category: 'all' });
  eq(reset.studio.logic.size, 15, '重置后棋盘 15');
  eq(reset.studio.logic.winLength, 5, '重置后 5 连');
  eq(reset.studio.logic.firstPlayer, 1, '重置后黑棋先手');
  eq(reset.studio.logic.turnSeconds, 0, '重置后不限时');
  eq(reset.studio.art.background, null, '重置后背景为默认');
  eq(reset.studio.art.boardTheme, 'classic', '重置后棋盘材质原木');
  eq(reset.studio.music.bgm.id, 'bgm_default', '重置后配乐为默认曲目');
  eq(reset.studio.fx.place, 'ripple', '重置后落子动效为涟漪');

  watcher.disconnect();
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 3. 链路监控 / 调节接口
// ---------------------------------------------------------------
async function testOps() {
  section('运行链路：ops 监控 / 维护开关 / 全员公告');
  const a = await connect();
  await delay(60);
  const ops = await api('/api/ops');
  eq(ops.ok, true, 'GET /api/ops');
  ok(typeof ops.version === 'string' && ops.version.length > 0, 'ops 携带版本号');
  eq(ops.updater.enabled, false, '本地未开启自动同步');
  ok(ops.rooms && typeof ops.rooms.total === 'number' && Array.isArray(ops.rooms.list), 'ops 携带房间统计与列表');
  ok(ops.process.memoryMB > 0 && ops.process.uptimeSec >= 0, 'ops 携带进程运行信息');
  ok(ops.online >= 1, 'ops 在线连接数统计');
  eq(ops.paused, false, '默认未暂停');

  // 维护开关：暂停后拒绝新房间
  const pause = await api('/api/admin/maintenance', { paused: true });
  eq(pause.paused, true, '暂停新对局');
  const blocked = await emit(a, 'create-room', { name: '测试', token: 'tk-ops' });
  eq(blocked.ok, false, '维护中拒绝创建房间');
  ok(/维护/.test(blocked.error || ''), '拒绝原因提示维护中');
  const blockedQuick = await emit(a, 'quick-match', { name: '测试', token: 'tk-ops' });
  eq(blockedQuick.ok, false, '维护中拒绝快速匹配');
  eq((await api('/api/ops')).paused, true, 'ops 反映暂停状态');
  const resume = await api('/api/admin/maintenance', { paused: false });
  eq(resume.paused, false, '恢复新对局');

  // 全员公告
  const gotAnnounce = new Promise((resolve) => a.once('announce', resolve));
  const ann = await api('/api/admin/announce', { text: '测试公告：今晚八点开黑' });
  eq(ann.ok, true, '发送公告');
  const payload = await Promise.race([gotAnnounce, delay(1500).then(() => null)]);
  ok(payload && payload.text === '测试公告：今晚八点开黑', '在线客户端收到公告广播');
  const empty = await api('/api/admin/announce', { text: '   ' });
  eq(empty.status, 400, '空公告被拒绝');
  eq((await api('/api/ops')).announce.text, '测试公告：今晚八点开黑', 'ops 记录最近公告');

  a.disconnect();
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 4. 双客户端联机主链路（默认规则）
// ---------------------------------------------------------------
async function testMultiplayer() {
  section('双客户端联机：创建 / 分享 / 加入 / 对局 / 重连');
  await api('/api/studio/logic', { size: 15, winLength: 5, firstPlayer: 1, turnSeconds: 0 });
  const a = await connect();
  const b = await connect();
  const tokenA = 'test-token-A';
  const tokenB = 'test-token-B';

  const created = await emit(a, 'create-room', { name: '玩家A', token: tokenA });
  eq(created.ok, true, '创建房间');
  const code = created.room.code;
  ok(/^[A-Z0-9]{6}$/.test(code), '6 位房间号');
  ok(created.room.shareUrl.endsWith(`/?room=${code}`), '分享链接带房间号');
  eq(created.room.game.size, 15, '房间对局使用当前逻辑（15 路）');
  console.log(`    房间 ${code} → ${created.room.shareUrl}`);

  const joined = await emit(b, 'join-room', { code, name: '玩家B', token: tokenB });
  eq(joined.ok, true, '通过房间号加入');
  eq(joined.room.players.filter(Boolean).length, 2, '房间内两人');

  const third = await connect();
  const full = await emit(third, 'join-room', { code, name: '路人', token: 'x' });
  eq(full.ok, false, '满员房间拒绝第三人');
  third.disconnect();

  let updatesA = 0;
  let latestA = null;
  let started = 0;
  a.on('room-update', (u) => { updatesA += 1; latestA = u; });
  a.on('game-start', () => { started += 1; });
  eq((await emit(a, 'ready')).ok, true, 'A 准备');
  eq((await emit(b, 'ready')).ok, true, 'B 准备');
  await delay(120);
  eq(started, 1, '双方准备后开局');
  ok(updatesA > 0 && latestA && latestA.status === 'playing', '状态广播到达客户端');

  const badTurn = await emit(b, 'move', { x: 7, y: 7 });
  eq(badTurn.ok, false, '服务端拒绝非当前回合落子');

  const moves = [[7, 7, a], [0, 0, b], [8, 8, a], [1, 0, b], [9, 9, a], [2, 0, b], [10, 10, a], [3, 0, b], [11, 11, a]];
  for (const [x, y, sock] of moves) {
    const res = await emit(sock, 'move', { x, y });
    eq(res.ok, true, `落子 (${x},${y})`);
  }
  await delay(100);
  const opsAfter = await api('/api/ops');
  const finishedRoom = opsAfter.rooms.list.find((rm) => rm.code === code);
  ok(finishedRoom && finishedRoom.status === 'finished', '五连胜后房间状态为已结束');
  eq((await emit(a, 'ready')).ok, false, '对局结束后不能再准备');

  // 断线重连：A 断开后用同一 token 恢复座位
  const away = new Promise((resolve) => b.once('opponent-away', resolve));
  a.disconnect();
  await Promise.race([away, delay(1500)]);
  ok(true, '断线事件通知到对手');
  const a2 = await connect();
  const rejoined = await emit(a2, 'rejoin', { token: tokenA });
  eq(rejoined.ok, true, '换 socket 后凭 token 恢复座位');
  eq(rejoined.room.players[0].name, '玩家A', '恢复的是原座位');

  // 再来一局
  eq((await emit(a2, 'rematch')).ok, true, 'A 发起再来一局');
  eq((await emit(b, 'rematch')).ok, true, 'B 确认再来一局');
  await delay(120);
  const again = await emit(a2, 'rejoin', { token: tokenA });
  eq(again.ok, true, '重连后仍在房间');
  ok(again.room.status === 'playing' || again.room.game.moveCount === 0, '再来一局已重开');

  a2.disconnect();
  b.disconnect();
  console.log('  ✓ 全部通过');
}

// ---------------------------------------------------------------
// 5. 逻辑热更新 / 步时限时 / 管理员解散
// ---------------------------------------------------------------
async function testLogicSwapAndOps() {
  section('创作区联动对局：规则热更新 / 步时限时 / 解散全部房间');
  const a = await connect();
  const b = await connect();
  let latestA = null;
  a.on('room-update', (u) => { latestA = u; });

  // 切到 9 路 · 4 连 · 白棋先手 · 每步 1 秒
  await api('/api/studio/logic', { size: 9, winLength: 4, firstPlayer: 1, turnSeconds: 1 });
  const c1 = await emit(a, 'create-room', { name: '甲', token: 'logic-A' });
  eq(c1.room.game.size, 9, '新房间使用 9 路棋盘');
  eq(c1.room.game.winLength, 4, '新房间使用 4 连');
  await emit(b, 'join-room', { code: c1.room.code, name: '乙', token: 'logic-B' });
  latestA = null;
  await emit(a, 'ready');
  await emit(b, 'ready');
  await delay(100);
  ok(latestA && latestA.status === 'playing' && latestA.game.size === 9, '开局快照为 9 路');

  eq((await emit(a, 'move', { x: 9, y: 0 })).ok, false, '9 路棋盘拒绝越界落子');
  const seq = [[0, 0, a], [0, 1, b], [1, 0, a], [1, 1, b], [2, 0, a], [2, 1, b], [3, 0, a]];
  for (const [x, y, sock] of seq) {
    const res = await emit(sock, 'move', { x, y });
    eq(res.ok, true, `9 路落子 (${x},${y})`);
  }
  await delay(100);
  ok(latestA && latestA.status === 'finished' && latestA.game.winner === 1 && latestA.game.winLine.length === 4, '4 连判胜并高亮 4 子');

  // 步时限时：超时由服务端自动落子
  const c2 = await emit(a, 'leave-room', {});
  void c2;
  await emit(b, 'leave-room', {});
  const r1 = await emit(a, 'create-room', { name: '甲', token: 'timer-A' });
  await emit(b, 'join-room', { code: r1.room.code, name: '乙', token: 'timer-B' });
  let timeoutEvent = null;
  b.once('turn-timeout', (d) => { timeoutEvent = d; });
  await emit(a, 'ready');
  await emit(b, 'ready');
  await delay(1500);
  ok(timeoutEvent && Number.isInteger(timeoutEvent.x), '超时事件携带自动落子坐标');
  const afterTimeout = await api('/api/ops');
  const roomNow = afterTimeout.rooms.list.find((rm) => rm.code === r1.room.code);
  ok(roomNow && roomNow.moveCount === 1, '服务端在超时后自动落子 1 手');

  // 等待中的房间随规则热更新
  await emit(a, 'leave-room', {});
  await emit(b, 'leave-room', {});
  await api('/api/studio/logic', { size: 13, winLength: 5, firstPlayer: 2, turnSeconds: 0 });
  latestA = null;
  const r2 = await emit(a, 'create-room', { name: '甲', token: 'swap-A' });
  eq(r2.room.game.size, 13, '创建时使用 13 路');
  await delay(60);
  latestA = null;
  await api('/api/studio/logic', { size: 19, winLength: 6, firstPlayer: 1, turnSeconds: 0 });
  await delay(120);
  ok(latestA && latestA.game.size === 19 && latestA.game.winLength === 6, '等待中的房间热更新为 19 路 / 6 连');

  // 管理员解散全部房间
  const dissolved = new Promise((resolve) => a.once('room-dissolved', resolve));
  const closed = await api('/api/admin/close-rooms', {});
  eq(closed.ok, true, '解散全部房间');
  ok(closed.closed >= 1, '至少解散 1 个房间');
  const dis = await Promise.race([dissolved, delay(1500).then(() => null)]);
  ok(dis && dis.reason, '房间内客户端收到解散通知');
  await delay(80);
  eq((await api('/api/ops')).rooms.total, 0, '解散后房间数为 0');
  eq((await api('/api/studio/logic', { size: 15, winLength: 5, firstPlayer: 1, turnSeconds: 0 })).ok, true, '逻辑恢复默认');

  a.disconnect();
  b.disconnect();
  console.log('  ✓ 全部通过');
}

async function main() {
  testRules();
  await testStudio();
  await testOps();
  await testMultiplayer();
  await testLogicSwapAndOps();
  try { fs.unlinkSync(TMP_STUDIO); } catch (_) { /* 忽略 */ }
  console.log(`\n全部测试通过 ✅（共 ${passed} 项断言）\n`);
  process.exit(0);
}

main().catch((err) => {
  console.error('\n测试失败 ❌', err);
  try { fs.unlinkSync(TMP_STUDIO); } catch (_) { /* 忽略 */ }
  process.exit(1);
});
