'use strict';

/* 端到端自测：规则引擎 + 两个 socket 客户端跑通主链路 */
process.env.PORT = process.env.PORT || '3123';
process.env.PUBLIC_BASE_URL = `http://localhost:${process.env.PORT}`;

const assert = require('assert');
const { io } = require('socket.io-client');
const { Gomoku } = require('../server/gomoku');

require('../server/index.js'); // 启动服务（同进程）

const URL = `http://localhost:${process.env.PORT}`;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function emit(sock, event, payload) {
  return new Promise((resolve) => sock.emit(event, payload, (res) => resolve(res)));
}
function connect() {
  const sock = io(URL, { transports: ['websocket'], forceNew: true });
  return new Promise((resolve, reject) => {
    sock.once('connect', () => resolve(sock));
    sock.once('connect_error', reject);
  });
}

function testRules() {
  const g = new Gomoku();
  assert.strictEqual(g.play(7, 7, 1).ok, true, '黑先手');
  assert.strictEqual(g.play(7, 7, 2).ok, false, '禁止重复落子');
  assert.strictEqual(g.play(100, 0, 2).ok, false, '禁止越界');
  assert.strictEqual(g.play(5, 5, 2).ok, true, '白棋落子');
  assert.strictEqual(g.play(8, 8, 2).ok, false, '当前应黑棋走，白棋连续落子须被拒绝');
  console.log('  ✓ 规则引擎：先后手/重复/越界/回合校验');

  const g2 = new Gomoku();
  const seq = [[7,7,1],[0,0,2],[8,8,1],[1,0,2],[9,9,1],[2,0,2],[10,10,1],[3,0,2],[11,11,1]];
  let last;
  for (const [x, y, c] of seq) last = g2.play(x, y, c);
  assert.strictEqual(last.ok, true);
  assert.strictEqual(g2.winner, 1, '对角线五连黑胜');
  assert.strictEqual(g2.winLine.length, 5);
  console.log('  ✓ 规则引擎：五连判胜与连线高亮');
}

async function main() {
  console.log('\n[1/2] 规则引擎单元测试');
  testRules();

  console.log('\n[2/2] 双客户端联机链路测试');
  const a = await connect();
  const b = await connect();
  const tokenA = 'test-token-A';
  const tokenB = 'test-token-B';

  const created = await emit(a, 'create-room', { name: '玩家A', token: tokenA });
  assert.strictEqual(created.ok, true, '创建房间');
  const code = created.room.code;
  assert.match(created.room.shareUrl, new RegExp(`\\?room=${code}$`), '分享链接带房间号');
  console.log(`  ✓ 创建房间 ${code}，分享链接 ${created.room.shareUrl}`);

  const joined = await emit(b, 'join-room', { code, name: '玩家B', token: tokenB });
  assert.strictEqual(joined.ok, true, '加入房间');
  assert.strictEqual(joined.room.players.filter(Boolean).length, 2, '房间内两人');
  console.log('  ✓ 通过房间号加入，房间内 2 人');

  const full = await emit(await connect(), 'join-room', { code, name: '路人', token: 'x' });
  assert.strictEqual(full.ok, false, '满员房间拒绝第三人');
  console.log('  ✓ 满员房间拒绝第三人');

  let updatesA = 0;
  a.on('room-update', () => { updatesA += 1; });

  assert.strictEqual((await emit(a, 'ready')).ok, true);
  assert.strictEqual((await emit(b, 'ready')).ok, true);
  await delay(100);
  assert.ok(updatesA > 0, '状态广播到达客户端');
  console.log('  ✓ 双方准备后开局，状态广播正常');

  const badTurn = await emit(b, 'move', { x: 7, y: 7 });
  assert.strictEqual(badTurn.ok, false, '服务端拒绝非当前回合落子');
  console.log('  ✓ 服务端权威校验：拒绝抢先落子');

  const moves = [[7,7,a],[0,0,b],[8,8,a],[1,0,b],[9,9,a],[2,0,b],[10,10,a],[3,0,b],[11,11,a]];
  for (const [x, y, sock] of moves) {
    const res = await emit(sock, 'move', { x, y });
    assert.strictEqual(res.ok, true, `落子 (${x},${y})`);
  }
  const final = (await emit(a, 'ready')).error; // 已结束，ready 应报错
  assert.ok(final, '对局结束后不能再 ready');
  console.log('  ✓ 五连胜判定：黑棋对角线取胜，对局锁定');

  // 断线重连：A 断开后用同一 token 恢复座位
  const away = new Promise((resolve) => b.once('opponent-away', resolve));
  a.disconnect();
  await away;
  console.log('  ✓ 断线事件通知到对手');

  const a2 = await connect();
  const rejoined = await emit(a2, 'rejoin', { token: tokenA });
  assert.strictEqual(rejoined.ok, true, '重连恢复座位');
  assert.strictEqual(rejoined.room.players[0].name, '玩家A');
  console.log('  ✓ 换 socket 后凭 token 恢复原座位与对局状态');

  a2.disconnect();
  b.disconnect();
  console.log('\n全部测试通过 ✅\n');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n测试失败 ❌', err);
  process.exit(1);
});
