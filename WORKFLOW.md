# 网页联机游戏工作台 · 搭建与迭代工作流（可复用模板）

> **用途**：下次要设计任意网页联机游戏时，调取本文档，按「阶段 0 → 4」顺序执行即可。
> **已验证案例**：gomoku-live（多类型联机游戏工作台 v1.3.0）· GitHub `wanfeng-hub/gomoku-live` · Sealos 杭州区 · https://ofeqljtdcovk.sealoshzh.site/
> **定位（v1.3.0 起）**：**面向所有类型的网页联机游戏框架**，不是五子棋专用。服务端用「游戏插件契约」把规则引擎与房间/创作区/监控解耦；同一套骨架已内置 5 种引擎（回合制网格 4 种 + 实时对战 1 种），接新玩法只需要新增一个插件模块。
> **核心目标**：分享一个网址链接，好友点开即可联机游玩；**打开网址就是一体化集成工作台**（匹配链接区 + 游戏创作区）；后续改进只需对话提需求或直接在创作区点选，刷新网址即见新版本。
> **分工约定**：用户只做「布置需求 + 一次性授权 + 提改进方向」；**建仓库、推代码、建服务器、改代码全部由我直接对接 GitHub / Sealos 完成**。用户不需要本人建仓库。
> **改完即上线**：每一轮改进实现并通过回归测试后，**我立即自己执行 push + 触发线上更新 + 校验版本**（`sh scripts/publish.sh`），**绝不让用户自己推送、自己执行命令或自己部署**；用户只需要刷新网址。若网络受阻，我负责重试并在恢复后第一时间补推，不把命令转交给用户。

---

## 阶段 0 · 需求布置（第一步，不可跳过）

**先把「需求布置表」交给用户填写/确认，得到明确清单后再动手写代码。**

| 项目 | 要问什么 | 默认建议 |
| --- | --- | --- |
| 游戏类型 | 五子棋 / 四子棋 / 井字棋 / 黑白棋 / 贪吃蛇 / 你画我猜 / 坦克大战 / 其他 | **默认接入多游戏框架**：内置 5 类引擎，其余按「阶段 1A 插件契约」新增插件模块 |
| 单局人数 | 2 人 / 多人 / 分队 | 2 人（当前框架按双人座位建模） |
| 胜负与规则 | 胜负条件、回合/实时、棋盘或场地尺寸 | 服务端权威判定；规则参数写成 schema 供创作区调 |
| 实时性 | 回合制（低要求）或帧同步（高要求） | 回合制走 `family:'turn'`，实时走 `family:'realtime'`（服务端定时 tick） |
| 房间机制 | 房间号邀请、快速匹配、观战、准备/开始 | 房间号 + 快速匹配（按游戏类型隔离匹配池） |
| 分享形态 | `?room=CODE` 直达房间 | 必须支持 |
| 视觉与适配 | 美术风格、桌面/移动端 | 原生 Canvas + 响应式；按 `view` 选渲染器（grid / snake，可扩展） |
| 断线重连 | 允许断线多久、凭什么恢复 | 60 秒 + 本机 token |
| 扩展预期 | 以后是否要加别的游戏 | 每局房间只持有 `gameId`，引擎由注册表按插件创建；加玩法不改房间/创作区骨架 |
| **创作区四层**（默认全要） | 底层逻辑 / 美术 / 音乐音效 / 特效氛围，哪些参数要可调 | 逻辑按每个游戏插件自动生成表单；美术/音乐/特效为全局四层 |

**可直接复制的需求布置提示词：**

```
我要做一个「分享链接即可联机游玩」的网页联机游戏。先别写代码，请按下面几项让我布置需求，
我不填的项由你给出推荐值并说明理由，确认清单后再开工：
游戏类型 / 单局人数 / 胜负与规则 / 实时性 / 房间机制 / 分享形态 / 视觉风格与移动端适配 /
断线重连策略 / 后续是否扩展为多游戏工作台 / 创作区要开放哪些可调项。
```

产出：一份双方确认的需求清单（写入 CHANGELOG 或本次会话记录）。

---

## 阶段 1 · 基础版实现

**技术栈约定**（已验证可跑通，不要随意更换）：

- 前端：原生 HTML5 Canvas + 响应式 CSS + WebAudio（复杂游戏可换 Phaser.js）
- 后端：Node.js 22 + Express 4 + Socket.IO 4（WebSocket + polling 回退）
- 房间：服务端权威状态，客户端只发意图、只收快照
- 目录：
  ```
  server/index.js      Express + Socket.IO 入口、事件路由、/health、/api/version、/api/ops、/api/studio*、/api/admin/*
  server/rooms.js      房间管理、断线重连、状态广播、回合计时、实时 tick、按游戏类型热更新
  server/games/index.js    游戏注册表 + 插件定义（gomoku / connect4 / tictactoe 在此，reversi / snake 引入）
  server/games/grid.js     GridGame 通用网格引擎（N 连判胜 + gravity 重力投放，参数化 size/cols/rows/winLength）
  server/games/reversi.js  黑白棋引擎（夹击翻转、无子可下自动跳过 passed、终局数子）
  server/games/snake.js    实时对战引擎（双蛇 tick、食物生长、撞墙/撞身/迎头判定、可选穿墙）
  server/generator.js  创作区资源生成器（程序化 SVG 壁纸、生成式编曲、音效参数、特效搭配）
  server/studio.js     创作区状态：候选草稿池、采用/重置、持久化 data/studio.json
  server/updater.js    在线自更新（阶段 4）
  public/index.html    一体化集成页面（01 匹配链接区 + 02 游戏创作区）
  public/client.js     大厅/房间/棋盘/链路监控与调节/版本检查
  public/studio.js     创作区面板、WebAudio 合成器、特效覆盖层、背景贴图应用
  public/style.css     响应式样式
  scripts/start.sh     幂等启动脚本
  scripts/github-setup.sh  直接对接 GitHub API 建仓 + 推送
  scripts/publish.sh   一键：推送 → 触发更新 → 校验版本
  test/simulate.js     端到端自测
  Dockerfile / sealos/app.yaml / WORKFLOW.md / CHANGELOG.md / README.md
  ```

**必须实现的能力**（缺一不可）：

1. 服务端权威：落子/操作校验、回合控制、胜负判定全在服务端，客户端无法作弊
2. 房间系统：创建房间、6 位房间号加入、快速匹配、准备/开始、再来一局
3. 分享链接：`?room=CODE`，打开即显示邀请横幅，填昵称后自动加入
4. 断线重连：本机 localStorage token，60 秒内刷新自动回到原座位
5. 基础 UI：玩家列表、回合提示、结算界面、连接状态
6. 自更新就绪：`server/updater.js` + `scripts/start.sh` + `/api/version` + 前端刷新横幅
7. **一体化集成页面（阶段 1B）**：打开网址就是工作台——01 匹配链接区（选游戏 / 大厅 / 对局 + 运行链路监控调节）与 02 游戏创作区（底层逻辑 / 美术资源 / 音乐音效 / 特效氛围，全部支持点选即时生效）
8. **生成 + 替换**：美术贴图、背景音乐、落子/胜利音效、特效方案都能「生成候选 → 预览/试听 → 采用替换」，不依赖外部密钥
9. **多游戏插件框架（阶段 1A）**：游戏类型 = 一个插件模块；房间、匹配、断线重连、热更新、创作区底层逻辑表单、渲染器分发、链路统计全部自动适配新游戏

**验收**：`npm test` 全绿；本地起服务后用无头/真实浏览器 + 第二个客户端验证「选类型 → 创建 → 分享 → 双人同步 → 判胜」且控制台零报错。

---

## 阶段 1A · 多游戏类型框架（插件契约，核心）

> 目标：**面向所有类型的游戏**。任何新玩法只写一个插件文件并注册，不改房间管理、页面骨架与监控面板。

### 插件定义（`server/games/*.js` 导出的 def 对象）

```js
{
  id: 'connect4',                 // 唯一标识，房间/配置/统计都用它
  name: '四子棋',
  family: 'turn' | 'realtime',    // 回合制 / 实时制（决定服务端调度方式）
  familyName: '回合制' | '实时对战',
  view: 'grid' | 'snake',         // 前端渲染器类型（可继续扩展新 view）
  tagline: '重力投放 · 四连获胜',   // 卡片副标题
  desc: '……',                     // 规则说明（创作区与卡片 title）
  tags: ['四连', '重力'],
  seatNames: ['红方', '黄方'],      // 两个座位的称呼（玩家徽标/座位卡）
  fields: [                       // 创作区底层逻辑表单 schema（驱动动态渲染）
    { key: 'cols', label: '列数', type: 'select', options: [{ id: 7, name: '7' }] },
    { key: 'winLength', label: '连子数（获胜所需）', type: 'select', options: [...] },
  ],
  presets: [{ id: 'classic', name: '经典 7×6 · 4 连', cfg: {...} }],
  defaults: { cols: 7, rows: 6, winLength: 4, firstPlayer: 1, turnSeconds: 0 },
  sanitize(input, base) { ... },  // 白名单收敛所有输入（非法/越界回退 base），必须纯函数
  describe(cfg) { ... },          // 一句话规则摘要（大厅「当前规则」、房间列表、卡片）
  createEngine(cfg) { ... },      // 返回引擎实例（见下）
  tickMs(cfg) { ... },            // 仅 realtime 需要：每 tick 毫秒数（可由规则字段驱动）
}
```

### 引擎契约（`createEngine(cfg)` 返回的实例）

| 方法 / 字段 | turn 回合制 | realtime 实时制 |
| --- | --- | --- |
| `reset(cfg?)` | 按新规则重开（等待中的房间热更新时调用） | 同左 |
| `input(color, payload)` | 校验并落子，返回 `{ok, ...}` 或 `{ok:false, reason}` | 校验方向/操作，返回 `{ok}` 或 `{ok:false, error}` |
| `autoMove(color)` | 步超时由服务端自动走一步（`turn-timeout` 事件携带 `{color,x,y,pass,gameId}`） | 不需要 |
| `tick()` | 不需要 | 每次定时触发推进一帧，内部判定碰撞/得分/胜负 |
| `snapshot()` | 统一快照（字段见下） | 同左 |

快照公共字段：`kind`（`grid` / `snake`）、`cols`、`rows`、`size`（正方形时=边长，否则 0）、`current`、`winner`（0 未分 / 1 / 2 / 3 平局或双亡）、`moveCount`、`lastMove`、`winLine`、`firstPlayer`。
- `kind:'grid'` 追加：`winLength`、`gravity`、`board`（`board[y][x]`）、`variant:'reversi'`、`counts`、`legal`、`passed`。
- `kind:'snake'` 追加：`snakes:[{color,dir,nextDir,alive,score,body}]`、`food`、`wrap`、`speedMs`、`tickMs`、`eatSeq`、`lastEat`、`winnerReason`。

### 两大家族在服务端的调度（`server/rooms.js`）

| 家族 | 开局 | 推进 | 超时/结束 |
| --- | --- | --- | --- |
| `turn` | `_startGame` 广播 `game-start {gameId,name,family,summary,turnSeconds}` | 客户端 `input`/`move` → `rooms.move()` → `game.input()` → 状态广播 | `_armTurnTimer`：`turnSeconds>0` 时到点调 `autoMove`；`winner!==0` 时清计时器并结算 |
| `realtime` | 同上（带 `tickMs`） | `_startTick`：`setInterval(tickMs)` 调 `game.tick()` 并广播；`input {dir}` 只改朝向 | `winner!==0` 立即停表并结算；离开/解散/热更新时 `_clearTickTimer` 必须清理 |

要点：每个房间保存 `turnSeq`/状态守卫，tick 与计时器回调都要检查 `room.status==='playing'` 与 `turnSeq` 是否过期，防止旧定时器污染重开后的对局；`applyLogic(gameId)` 只重开该游戏的等待中房间（`'*'` 为全部）。

### 内置 5 种引擎（当前落地）

| id | 名称 | family / view | 规则要点 | 可调逻辑字段 |
| --- | --- | --- | --- | --- |
| `gomoku` | 五子棋 | turn / grid（交叉点） | 正方形棋盘 N 连判胜，支持先手/限时 | size 9/13/15/19、winLength 3/4/5/6、firstPlayer、turnSeconds |
| `connect4` | 四子棋 | turn / grid（格子，gravity） | 点列投放落到底行，横竖斜 4 连，列满拒绝 | cols 6/7/8、rows 5/6/7、winLength 3/4/5、firstPlayer、turnSeconds |
| `tictactoe` | 井字棋 | turn / grid（交叉点） | 3×3 起，可扩到 5×5；和棋判 winner=3 | size 3/4/5、winLength 3/4/5、firstPlayer、turnSeconds |
| `reversi` | 黑白棋 | turn / grid（格子，variant:'reversi'） | 开局中央 2×2，夹击翻转；无子可下自动跳过（`passed`）；终局数子定胜负，平局 winner=3 | size 6/8/10、firstPlayer、turnSeconds |
| `snake` | 双人贪吃蛇 | realtime / snake | 双蛇定时移动，吃果实变长得分，撞墙/撞身/迎头出局，存活者胜 | size 15/19/23/27、speedMs 80/110/150/200、wrap 0/1 |

### 房间 / 创作区 / 监控 / 前端如何自动适配

- **房间**：`create-room / quick-match / join-room` 带 `game`（缺省=默认游戏）；未知类型返回 `{ok:false,error:'未知的游戏类型：…'}`；`quickMatch` 只匹配同 `gameId` 的等待中房间；`publicRoom()` 带 `gameId/gameName/family/view/summary` 与 `players[i].label = seatNames[i]`。
- **创作区**：`studio.logic` 按 `gameId` 分桶（`{gomoku:{…}, snake:{…}}`）；读取旧版扁平配置时自动迁移到 `logic.gomoku`；`POST /api/studio/logic {game, ...}` 只改该游戏并广播 `studio-update`；`POST /api/studio/reset {category:'logic', game}` 单游戏重置（缺 `game` 或 `'all'` 则全部）。
- **监控**：`GET /api/ops` 增加 `games:[{id,name,family,rooms}]`；面板「游戏分布」按类型计数；活跃房间行显示 `游戏名 · 玩家 · 规则摘要 · 手数`。
- **前端**：`selectedGame` 持久化在 `localStorage.wb_game`；大厅游戏卡片渲染 `name/徽章/简介/规则`；`#panel-logic` 由 `#logicGameTabs`（游戏页签）+ `#logicFields`（schema 动态表单）+ `#logicPresets`（预设）组成；棋盘渲染按 `room.game.kind` 分发 `drawGrid` / `drawSnake`；输入：`grid` → 画布点击（交叉点取整 / 格子布局取 floor；`gravity` 只传 `{x}`），`snake` → 方向键/WASD/屏幕方向键 `#snakePad` 发 `{dir}`；动效按 `moveCount` 增量（蛇用 `eatSeq` 增量）触发。

### 新增一种游戏类型（清单）

1. 新建 `server/games/<id>.js`：导出 def + 引擎类（照抄 `snake.js` 或 `grid.js` 的骨架）。
2. 在 `server/games/index.js` 的 `defs` 里注册；需要新 `view` 时在 `public/client.js` 的 `drawBoard` 与输入处加分支，在 `public/index.html`/`style.css` 加对应提示或控件。
3. 写单测（`test/simulate.js` 增加该引擎的规则用例 + 房间双人链路用例，覆盖非法输入、胜负、重开）。
4. 跑 `npm test` → 起本地服务 → 无头浏览器验证选卡、建房、双人同步、结算、移动端。
5. 更新本表与 `CHANGELOG.md`，推送上线（阶段 4）。

---

## 阶段 1B · 一体化集成页面规范（打开网址即见，硬性）

> 用户明确要求：**打开后就是集成页面**，不设独立后台、不要求登录。核心逻辑沿用上面的阶段 0→4，页面本身承载「匹配链接区」与「游戏创作区」。

### 总体布局

- 单页滚动 + 顶部吸顶栏（品牌、锚点导航「匹配链接区 / 游戏创作区」、音乐开关、连接状态、版本角标）。
- **01 匹配链接区**：左列 = 游戏类型卡片（选玩法）+ 大厅/房间/棋盘；右列 = 运行链路监控与调节面板（桌面端 sticky，窄屏自动堆叠到下方）。
- **02 游戏创作区**：标签页切换四个分页（底层逻辑 / 美术资源 / 音乐音效 / 特效氛围），底部有「重置全部创作配置」；其中底层逻辑带游戏页签，按插件 schema 自动生成控件。
- 支持 `?tab=art|music|fx|logic` 直接定位创作区分页，便于分享与验收。

### 01 匹配链接区

**对局流程**（沿用阶段 1）：**先选游戏类型卡片**（5 张：五子棋 / 四子棋 / 井字棋 / 黑白棋 / 双人贪吃蛇，附族别徽章与当前规则摘要）→ 创建房间 / 快速匹配（只匹配同类型）/ 6 位房间号加入 → 复制分享链接（`?room=CODE`）→ 双方准备 → 操作/结算/再来一局；等待中的房间在该游戏规则变更后自动重开；回合制限时到点由服务端自动落子（`turn-timeout` 事件），实时制由服务端定时 tick 广播快照。
- 房间页显示游戏徽章 `#roomGameTag`；座位名来自插件 `seatNames`（黑棋/白棋、红方/黄方、青蛇/橙蛇）；棋盘下方提示与输入方式随 `view` 变化（网格点击 / 方向键·WASD·屏幕方向键 `#snakePad`）；结算浮层副标题显示 `winnerReason`。

**运行链路监控（宏观监控）**：把「代码源 → 运行容器 → 在线对局」三段画成链路节点（带状态灯），数据来自 `GET /api/ops`（前端每 3 秒轮询 + 操作后立即刷新）：

| 指标 | 含义 |
| --- | --- |
| 线上版本 / 分支 | `/api/version` 同源（git 短 commit，10 秒缓存，避免频繁起子进程） |
| 自动同步 | `updater.enabled` 与轮询间隔（每 15 秒） |
| 已更新次数 / 最近同步时间 / 最近错误 | `updater.status()` |
| 在线连接 | `io.engine.clientsCount` |
| 房间 / 对局中 / 等待 / 已结束 | `rooms.stats()` |
| 活跃房间列表 | 游戏名、房间号、状态、玩家（含离线标记）、规则摘要、手数，最多 12 条 |
| 游戏分布 | `ops.games[]` 按游戏类型统计房间数（面板 `#opsGameDist`） |
| 运行时长 / 内存 / Node 版本 | `process.uptime()`、`process.memoryUsage().rss` |

**链路调节（宏观调节）**：

| 操作 | 接口 | 行为 |
| --- | --- | --- |
| 立即检查更新 | `POST /api/admin/update` | 主动执行一次 `updater.checkNow()`，提示是否拉到新版本/是否重启 |
| 全员加载新版 | `POST /api/admin/broadcast-refresh` | `io.emit('force-refresh')`，所有客户端提示后 1.2 秒刷新 |
| 暂停/恢复新对局 | `POST /api/admin/maintenance {paused}` | 维护开关：拒绝 `create-room / quick-match / join-room`，进行中的对局不受影响；顶栏显示「维护中」徽标 |
| 解散全部房间 | `POST /api/admin/close-rooms` | 向每个房间发 `room-dissolved` 并清空（二次确认） |
| 全员公告 | `POST /api/admin/announce {text}` | `io.emit('announce')`，所有在线页面顶部显示公告条 15 秒，`/api/ops` 记录最近一条 |

> `/api/admin/*` 复用 `UPDATE_TOKEN` 保护：未设置时工作台按钮直接可用；若设置了 token，则请求需带 `x-update-token`，否则 401。

### 02 游戏创作区（四层，缺一不可）

**通用机制 —— 「生成 → 选择 → 采用」**：
1. `POST /api/studio/generate {kind, ...}`：服务端生成候选并放入**草稿池**（内存 Map，上限 160 条，先进先出淘汰），返回候选数组；**不改正式配置**。
2. 前端展示候选缩略图 / 试听按钮 / 说明标签，让用户比较。
3. `POST /api/studio/apply {category, id}`：只有被采用的候选才写入正式配置 → 自增 `revision` → 持久化 → `io.emit('studio-update', state)` 广播到所有在线页面即时生效。
4. `POST /api/studio/reset {category}`：按层或全部恢复默认。

**生成原则**：全部本地确定性生成（seeded PRNG，同 seed 可复现），**不依赖外部素材与 API Key**。若用户想要写实级贴图/复杂编曲，在对话框提「用 AI 生成一张 XX 背景」，由我用图像生成能力产出后作为素材提交上线（不走实时生成服务）。

**同时面向全部游戏**：美术、音乐音效、特效三层是**全局资源**（对所有游戏房间、所有玩家一致生效）；底层逻辑按游戏类型分桶保存（`studio.logic[gameId]`），切换页签即可分别调参，互不影响。

| 分页 | 可调项 | 生成服务 | 生效方式 |
| --- | --- | --- | --- |
| **底层逻辑** | 游戏页签切换（内置 5 种，来自 `catalog.games`）；每个游戏的字段由插件 `fields` schema 动态渲染（如五子棋：棋盘 9/13/15/19、连珠 3/4/5/6、先手、步时限时；四子棋：列/行/连子/先手/限时；黑白棋：棋盘/先手/限时；贪吃蛇：竞技场尺寸、移动节奏、边界规则）+ 每个插件的 `presets` 一键套用 | —（`POST /api/studio/logic {game, …}`） | 写入 `studio.logic[gameId]` 并广播 `studio-update`；服务端 `rooms.applyLogic(gameId)` 只重开该游戏等待中的房间（对局中下一局生效）；引擎按 `sanitize` 白名单收敛非法值；旧版扁平逻辑自动迁移为 `logic.gomoku` |
| **美术资源** | 棋盘材质 4 种（原木/墨玉/青瓷/暮紫）；背景贴图 | `kind:'art'`：8 种程序化 SVG 风格（水墨/极光/星河/木纹/赛博/林间/熔岩/宣纸）+ 关键词（进入命名）+ 随机混搭；一次 4 张；`background` 应用 `draftId`，`'default'` 恢复深空渐变 | 背景写入 `#bgArt` 的 `background-image: url("data:image/svg+xml;charset=utf-8,...")` + 暗色蒙版保证可读性；采用后的 SVG 随配置持久化；棋盘材质由 Canvas 绘制时读取调色板（各游戏共用） |
| **音乐音效** | 背景音乐（BGM 循环）、行动音效（落子 / 投放 / 吃果实共用）、胜利音效；顶栏本地静音开关（偏好存 localStorage） | `kind:'music'`：5 种风格（国风/空灵/街机/摇篮/漫游/随机）→ 3 首候选；每首是「编曲描述」（scale/bpm/root/timbre/bars/notes[{b,d,m,v}]），前端 WebAudio 合成（pluck/bell/pad/bass/arcade 音色）。`kind:'sfx'`：4 种行动音效候选（timbre/freq/decay/sweep/noise）+ 5 个预设；`kind:'win'`：3 种胜利琶音候选（base/steps/gap/decay）+ 4 个预设 | 试听只在本地临时播放（14 秒后自动回到当前曲目）；「采用」后所有页面按新曲目重启调度器；预设点击即采用并试听 |
| **特效氛围** | 行动动效（涟漪/弹跳/星屑/无）、最后一手标记（朱砂点/呼吸环/无）、胜利特效（粒子烟花/彩带雨/光环扩散/无）、氛围粒子（浮尘/萤火/星屑/无） | `kind:'fx'`：6 套风格随机搭配 → 3 套整套方案候选，一键采用 | `fxPlace / fxWin / fxLast / fxAmbient` 单项应用；落子/吃果实动效画在棋盘 Canvas 内（网格按 `lastMove`/`moveCount`，贪吃蛇按 `eatSeq`/`lastEat`），胜利特效与氛围粒子画在固定全屏 `#fxCanvas` 覆盖层；改胜利特效时本页立即演示一次 |

**实时联动与持久化**：
- 正式配置写入 `data/studio.json`（**必须加入 `.gitignore`**，属于未跟踪文件，`git reset --hard` 不会清除，所以自动更新后用户调好的配置仍保留）；可用 `STUDIO_FILE` 指定路径，`STUDIO_PERSIST=0` 关闭持久化（测试用）。
- 草稿池只存在内存：服务重启/自动更新后，未采用的候选 id 失效，需要重新生成；已采用的正式配置不受影响。
- 客户端收到 `studio-update` 后：切背景、换棋盘调色板、重启配乐调度、更新特效设置与全部分页控件高亮（其他玩家也能看到创作者的新配置）。
- 浏览器自动播放策略：`AudioContext` 在首次 `pointerdown` 时 `resume()`；配乐默认开启但静音偏好可本地保存。

### 创作区接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/studio` | `{ studio: 正式配置, catalog: { variant:'multi-game-framework', defaultGame, games:[def 列表], …选项目录 } }` |
| POST | `/api/studio/logic` | `{ game, ...字段 }` 更新指定游戏的规则参数（未知游戏 400，非法值保持原值） |
| POST | `/api/studio/generate` | `{kind:'art'\|'music'\|'sfx'\|'win'\|'fx', style?, prompt?, seed?}` → 候选数组（全局资源） |
| POST | `/api/studio/apply` | `{category, id}`；category ∈ `background \| boardTheme \| bgm \| sfx \| win \| fx \| fxPlace \| fxWin \| fxLast \| fxAmbient` |
| POST | `/api/studio/reset` | `{category: 'all' \| 'logic' \| 'art' \| 'background' \| 'music' \| 'fx', game?}`；`logic` 带 `game` 只重置该游戏 |

### 验收清单（阶段 1B）

- 打开根地址即见两个区，无独立登录/后台页；桌面 1440px 与移动端 390px 均无横向溢出。
- 大厅显示 5 张游戏类型卡（族别徽章 + 当前规则摘要），点卡后「当前规则」同步变化；创作区底层逻辑页签随之切换。
- 链路面板：版本、在线数、房间列表（含游戏名）、游戏分布、内存实时刷新；公告能到达所有页面；暂停后创建房间被拒绝并提示；解散后 `rooms.total` 归零。
- 底层逻辑：切到贪吃蛇改 19×19 / 150ms / 撞墙，再各自建房——五子棋房间仍按五子棋规则、贪吃蛇房间按新节奏 tick；等待中的房间随规则热更新，其他游戏房间不受影响。
- 四子棋：选卡 → 创建房间（徽章「四子棋」、座位 红方/黄方）→ 点击列投放到最低空位 → 横向四连判胜并弹出结算浮层。
- 贪吃蛇：选卡 → 创建房间 → 双人准备后自动 tick 推进（`moveCount` 递增）→ 键盘方向键 / 屏幕方向键转向生效、掉头被拒 → 一方撞墙出局后立即结算（副标题显示「青蛇获胜」等 `winnerReason`）。
- 美术：生成 4 张候选 → 采用后全站背景替换并持久化；刷新后仍是新背景；棋类与贪吃蛇场景都生效。
- 音乐：生成 3 首候选 → 试听 → 采用后 `bgmCur` 变化；音效预设/候选点击可听。
- 特效：整套方案或单项切换后即时生效；棋类落子/贪吃蛇吃果实触发行动动效，取胜时播放新胜利特效。
- `npm test` 全绿（当前 330 项断言），浏览器控制台零报错。

---

## 阶段 2 · GitHub 建立资源库（**用户不建仓库，只授权**）

**硬性约定：建仓、推送全部由我直接对接 GitHub 完成。用户全程不需要打开 github.com/new、不需要手动建空仓库、不需要填表单。用户唯一要做的是「授权」一次。**

**顺序要求：基础版跑通之后才建仓、才推送。**

### 授权方式（用户只做这一步）

| 方式 | 用户动作 | 我能做什么 |
| --- | --- | --- |
| **PAT 授权（唯一可建仓路径，推荐）** | 在 https://github.com/settings/tokens/new 生成 classic PAT、勾选 `repo`，把 token 发我一次 | 用 `POST /user/repos` 自动建仓 + `git push` 全自动，无需用户再介入 |
| GitHub 连接器授权 | 在连接器管理里连接/信任 GitHub（或完成设备码授权） | 只能用于**读取**仓库信息；**不能建仓**（见下方平台限制），建仓一律回退 PAT |
| 已授权浏览器 | 完成一次 GitHub 网页登录授权（登录态保留在内置浏览器） | 由我在已授权的内置浏览器里操作网页完成建仓，**用户不动手** |

> 授权凭据只走环境变量（`GH_TOKEN`）或连接器通道，**绝不写入仓库文件**；推送结束后立即把 remote 改回无凭据 URL。

### 我来执行的动作

1. 一条命令完成：`GH_TOKEN=<授权> sh scripts/github-setup.sh [owner/repo]`
   （`GET /user` 校验身份 → `GET /repos/...` 判断存在 → 不存在则 `POST /user/repos` 建公开空仓库 → 配置临时 remote → `git push main` → 清除凭据）
2. 仓库名小写连字符（如 `gomoku-live`），**必须 Public**（Sealos 容器要能 clone），分支 `main`。
3. 建仓即幂等：仓库已存在会跳过创建，因此「改进对话」每轮推送可复用同一脚本，不会重复建仓。
4. 仓库内容必须包含 `scripts/start.sh`（幂等启动脚本）与 `server/updater.js`，否则阶段 4 的"刷新即生效"不成立；**`.gitignore` 必须忽略 `data/`**（创作区运行期配置不能入库，否则每次同步会覆盖用户配置）。

### 权限边界（重要，避免白试）

- GitHub **连接器**的 `create_repository` / `push_files` / `create_or_update_file` 在本账号下返回 **403 `Resource not accessible by integration`**：GitHub App 的 installation token 无法用于 `/user/repos` 这类用户级端点，属**平台限制**，重连授权不改变 App 定义（已实测：重连后仍 403）→ **不要反复重试，也不要让用户去改 App 权限，直接用 PAT 路径**。用户只需给一次 PAT，建仓推送全由我完成。
- 本机代理到 `github.com` / `api.github.com` 偶发 502 / 超时（间歇性）。不通时重试即可；线上 Sealos 服务不受影响，仍正常可用。
- 若连 API 也不通且用户已授权浏览器，可由我在已授权的内置浏览器里完成，**仍然不需要用户本人建仓库**。

---

## 阶段 3 · Sealos 建立服务器（**注意选择合适地区**）

### 地区选择规则（踩过坑，务必先确认）

| 地区 | 结论 |
| --- | --- |
| **Singapore** | ❌ **已下线**，页面明确提示"新应用已被禁止创建"，不要选 |
| **Hangzhou H**（`hzh.sealos.run`） | ✅ 推荐：国内访问快，与用户 `My Workspace` 对应 |
| **Beijing A**（`bja.sealos.run`） | ✅ 备选，火山引擎 |

> 同一个账号在不同区域会落到不同 workspace：新加坡显示 `Private Team`，切到杭州才显示用户熟悉的 `My Workspace`。
> 部署前先在控制台确认「区域 + workspace + 余额」与用户截图一致，避免部署到错误团队下。

### App Launchpad 部署参数（已验证）

| 字段 | 值 |
| --- | --- |
| 应用名称 | 项目名（如 `gomoku-live`） |
| 镜像 | `node:22`（公开镜像，Debian 版自带 git） |
| Command | `/bin/sh -c` |
| Arguments | `scripts/start.sh` 的完整内容（幂等：有 `.git` 则 fetch+reset，否则 clone） |
| 容器端口 | `3000`（**不能留默认 80**） |
| 公网访问 | **必须开启**，否则只有内网地址 |
| 实例数 | 固定 1 |

**启动脚本要点**：
```sh
if [ -d "$APP_DIR/.git" ]; then cd "$APP_DIR"; git fetch --depth 1 origin "$BRANCH"; git reset --hard FETCH_HEAD;
else rm -rf "$APP_DIR"; git clone --depth 1 -b "$BRANCH" "$REPO_URL" "$APP_DIR"; cd "$APP_DIR"; fi
npm install --omit=dev --no-audit --no-fund
export AUTO_UPDATE=1 REPO_DIR="$APP_DIR"
exec node server/index.js
```
`exec` 让 node 成为 PID 1，容器退出时 K8s 才能正确拉起；分支/仓库地址/目录都可用环境变量覆盖。

**取公网域名的正确姿势**：地址文本会被 CSS 截断，**点旁边的「复制」按钮**拿完整域名（本项目曾把 `ofeqljtdcovk.sealoshzh.site` 误读成 `ofeqjtdcovk.sealoszh.site`，白折腾很久）。复制后可用系统剪贴板读取确认。

**验收顺序**：`/health` 返回 `{"ok":true,...}` → 主页渲染出两个区 → 生成一张背景并采用 → 创建房间得到 `?room=XXXXXX` → 第二个浏览器凭该链接加入 → 双方状态实时同步。

**成本**：约 0.21 元/天（CPU 0.13 + 内存 0.08，外网端口免费）。不用时「暂停」省钱，注意别误点右上角「暂停」。

---

## 阶段 4 · 游戏修改对话（改进闭环）

**目标：用户添加改进方向（或在创作区直接点选）→ 我实现代码 → 用户刷新网址后即可运行改进的版本。**

### 对话约定

用户按下面格式提改进，我逐条实现并回报，最后统一提示"刷新网址即可体验"：

```
改进：
① 悔棋功能，需对手同意
② 增加聊天框
③ 背景换成深色水墨风，连珠改成 4 连
```

我会：拆需求 → 改本地代码 → `npm test` 回归 → 推送 GitHub → 触发线上更新 → 回报改动清单与刷新提示 → 记入 `CHANGELOG.md`。

**创作区也是改进对话的一部分**：
- 规则参数、棋盘材质、背景贴图、配乐、音效、特效这类「调参型」改进，用户可以直接在工作台点选完成，**不需要我改代码**；改动即时生效并持久化在 `data/studio.json`。
- 「增加新的可调项/新风格/新生成算法」属于创作区能力扩展：我在 `server/generator.js`（风格/预设/生成公式）、`server/studio.js`（校验与持久化）、`public/studio.js`（渲染/合成/特效）里扩展后推送；`npm test` 需覆盖新增类别的生成与采用。
- 「加一种新玩法」按阶段 1A 插件契约新增 `server/games/<id>.js` 并注册，房间/监控/逻辑面板自动适配；若引入新 `view` 再扩展渲染器与输入分支。
- 用户对程序化生成不满意时（如"这张背景不好看，用 AI 画一张"）：我用图像生成工具生成更高质量的贴图 → 作为内置素材提交进仓库（或由用户生成后我接入候选列表）→ 推送上线。

### 自动更新链路（无需用户或我手动重启容器）

```
我推代码到 GitHub main
   ↓（容器每 15s 轮询 git ls-remote）
server/updater.js 发现新 commit
   ↓ git fetch + reset --hard
磁盘文件更新到最新（data/studio.json 属于未跟踪文件，不受影响）
   ├─ public/* 前端资源：立即生效 → 用户刷新页面即见新 UI / 新逻辑
   ├─ package.json 变化：自动 npm install
   └─ server/* 变化：优雅退出 → K8s 拉起新容器 → Socket.IO 客户端自动重连
   ↓
前端每 20s 查 /api/version（ops 面板每 3s 刷新也会发现），版本变化即显示「✨ 新版本已就绪，点击刷新」
```

- 一键发布脚本 `scripts/publish.sh`：推送 → 触发更新 → 校验线上版本（`PUBLIC_BASE_URL` / `UPDATE_TOKEN` 可覆盖）。
- **已实测闭环（2026-12-17）**：`git push` 后约 15 秒，容器自动 `fetch + reset`；`/api/version` 的 `version` 变化、`updateCount` 递增、`lastError: null`；全程无需操作 Sealos。线上已切为幂等启动命令 + `AUTO_UPDATE=1`。
- 也可 `POST /api/admin/update` 主动立即触发一次检查（工作台「⟳ 立即检查更新」按钮）。
- 线上首次从旧版本升级时，需在 Sealos 应用管理里**重启一次容器**（之后闭环全自动）。
- 静态资源响应带 `Cache-Control: no-cache`，保证刷新必拿最新版本。
- 后端重启时通过 `server-restarting` 事件提示客户端，对局中不会静默断线。

### 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `AUTO_UPDATE` | 关闭 | 由 `scripts/start.sh` 设为 `1` 开启，本地开发不开启 |
| `REPO_DIR` | `process.cwd()` | 容器内 git 仓库根目录 |
| `UPDATE_BRANCH` | `main` | 跟踪分支 |
| `UPDATE_CHECK_MS` | `15000` | 轮询间隔，最小 5 秒 |
| `UPDATE_TOKEN` | 空 | 保护 `/api/admin/*`；设置后工作台调节按钮需带 `x-update-token`（未配置客户端 token 时会 401，建议线上不设） |
| `STUDIO_FILE` | `data/studio.json` | 创作区正式配置持久化路径（须在 `.gitignore` 内） |
| `STUDIO_PERSIST` | 开启 | 设为 `0` 仅内存运行（测试用） |

---

## 交付物清单（每次新建游戏都按此对齐）

1. GitHub 公开仓库：完整源码 + README + WORKFLOW.md + CHANGELOG.md + Dockerfile（`.gitignore` 含 `data/`）
2. 本地可运行环境与 `npm test` 自测（规则 / 创作区生成与采用 / ops / 联机 / 规则热更新 / 解散）
3. Sealos 部署配置（`scripts/start.sh`、`sealos/app.yaml`、启动参数说明）
4. 可直接分享的联机网址（含 `?room=` 房间链接示例）
5. 一体化集成页面：**匹配链接区**（游戏类型卡片 / 大厅 / 对局 + 运行链路监控与调节）与**游戏创作区**（按游戏分桶的底层逻辑 / 全局美术 / 音乐音效 / 特效氛围，含生成→选择→采用）
6. 多游戏插件框架：`server/games/` 注册表 + 插件契约文档（阶段 1A）+ 至少两类族（回合/实时）的内置引擎与扩展清单
7. 部署与使用说明、改进对话入口

---

## 踩坑清单

| 现象 | 原因 / 对策 |
| --- | --- |
| GitHub 连接器建仓 403 | 集成 App 无建仓权限，重连无效；**别反复重试**，直接用 PAT 走 `scripts/github-setup.sh` 调 API 自动建仓 |
| 连接器 `push_files` / `create_or_update_file` 403 | 同上，只有 `git + PAT` 能写；用户只需授权一次，建仓推送都由我完成 |
| 本机 curl / git push 到 GitHub 502 或超时 | 沙箱代理出口限制，间歇性；重试或走浏览器网页端 |
| Singapore 提示"新应用已被禁止创建" | 可用区已下线，切 Hangzhou H / Beijing A |
| 登录后 workspace 不是用户的 My Workspace | 区域不同导致，切到杭州即对应 |
| 公网打不开 | 忘记开启「公网访问」开关；或容器端口填了默认 80 而非 3000 |
| 域名 DNS 查不到 | 多为域名读错，用「复制」按钮拿完整域名 |
| 容器重启后一直 CrashLoop | 启动命令用了非幂等 `git clone` 到已存在目录；改用 `scripts/start.sh` |
| 表单输入变成 `hello-worldgomoku-live` | 网页自动化里 `type` 是追加；先 DOM 聚焦 + Ctrl+A 再输入 |
| 改进后刷新看不到变化 | 缺 `updater.js` / `start.sh`，或静态资源被浏览器缓存；检查 `Cache-Control: no-cache` |
| `refusing to allow a Personal Access Token to create or update workflow` | PAT 缺 `workflow` scope，推送 `.github/workflows/*` 被拒；用 `git filter-branch` 从历史移除该目录（本项目已移除 `docker-publish.yml`，备用构建非必需）或让用户补 `workflow` scope |
| 创作区配置被代码更新冲掉 | `data/` 没进 `.gitignore` 或被误提交；正式配置必须只存未跟踪文件 `data/studio.json` |
| 自动更新后"采用"过的候选 id 失效 | 草稿池在内存，服务重启即清空；提示用户重新生成候选（正式配置已持久化，不受影响） |
| 背景贴图不显示 | 采用后前端用 `data:image/svg+xml;charset=utf-8,` + `encodeURIComponent(svg)` 拼 CSS `url("...")`；检查 SVG 是否以 `<svg` 开头、含 `xmlns`，且 `#bgArt` 的 `z-index: -2` 生效 |
| 配乐/音效没有声音 | 浏览器自动播放策略：`AudioContext` 必须在用户手势后 `resume()`；顶栏「♪ 音乐」看是否被本地静音（localStorage `wb_music`） |
| 生成 4 张图返回 400 | `kind` 拼错或候选 id 过期；检查 `/api/studio/generate` 的 `kind` ∈ art/music/sfx/win/fx，apply 的 category 与 id 必须匹配 |
| 工作台调节按钮报 401 | 线上设置了 `UPDATE_TOKEN` 但前端没带 `x-update-token`；线上不设该变量，或前端登录后注入请求头 |
| 全屏截图里 toast/顶栏出现在页面中部 | 无头浏览器 `captureBeyondViewport` 对 `position: fixed` 元素的截图伪影，不是真实布局问题；用视口截图复核 |
| 对局中改规则没立刻变棋盘 | 设计如此：进行中的对局保持本局规则，**下一局（含等待中房间重开）生效**，避免破坏公平性 |
| 新增游戏后建房报「未知的游戏类型」 | 插件 def 没注册进 `server/games/index.js` 的 `defs`，或 `id` 拼写不一致 |
| 四子棋/黑白棋点击坐标错位 | 它们是 `cellBased` 布局（格子中心），与五子棋交叉点布局公式不同；前端 `gridGeom` 必须按 `gravity \|\| variant==='reversi'` 分支，点击与绘制共用同一 geom |
| 重力投放点击被拒 | `GridGame.place` 在 gravity 模式下只接受整数 `x`（忽略 `y`），前端应发 `{x}` 而不是 `{x,y}`；列满返回「该列已满」 |
| 贪吃蛇没动 / 动得太快 | 检查 `def.tickMs(cfg)` 与 `snake.sanitize` 的 `speedMs`（50..400）；实时房间由 `_startTick` 启动，离开/解散/热更新必须 `_clearTickTimer` |
| 贪吃蛇输入被拒「不能掉头」 | 服务端比较的是 `nextDir` 的反方向；同一 tick 内连续变向会以最后一次为准，测试里先确认上一方向 |
| 黑白棋一方无子可下卡住 | 引擎需在当前方无合法步时把行动权交给对手并置 `passed=true`，双方都无步时才 `_finish()` 数子；前端在 `passed` 时提示「对方无处可下，继续行动」 |
| 旧版 `studio.json` 升级后逻辑报错 | `studio.js` 的 `reviveLogic` 会把旧扁平结构迁到 `logic.gomoku`，每个游戏用各自 `sanitize` 回退默认值；新增字段务必写进 `sanitize` |

---

## 下次调取时可直接发送的启动提示词

```
请按《网页联机游戏工作台 · 搭建与迭代工作流》执行，做一个新的网页联机游戏（平台面向所有游戏类型，默认落地多游戏 Node 插件框架，不是只为某一款棋类）：

第一步先让我布置游戏要求（游戏类型、人数、规则、实时性、房间机制、分享形态、视觉与移动端、
断线重连、多游戏扩展、创作区要开放哪些可调项），我不填的项由你给推荐值，确认清单后再开工。

打开网址就要是一体化集成页面（不要独立后台/登录页），包含两个区：
- 01 匹配链接区：游戏类型卡片（选玩法）+ 大厅/房间/棋盘 + 运行链路监控与调节（代码源→容器→在线对局的状态与指标、
  活跃房间列表（含游戏名）、游戏分布；一键检查更新、全员加载新版、暂停/恢复新对局、解散全部房间、全员公告）；
- 02 游戏创作区：底层逻辑（按游戏页签 + 插件 schema 动态字段 + 预设；每个游戏独立保存）、美术资源、
  音乐音效、特效氛围四层，每层支持「生成候选 → 预览/试听 → 采用替换」并实时同步到所有在线玩家；
  美术/音乐/特效用本地程序化生成（不依赖外部密钥），配置持久化在不入库的 data/ 目录。

多游戏框架要求：游戏类型写成插件（server/games/<id>.js 导出定义：id/name/family(turn|realtime)/view/seatNames/
fields/presets/defaults/sanitize/describe/createEngine/tickMs），注册到注册表；内置至少覆盖「回合制网格 + 实时对战」
两大家族；房间/匹配/断线重连/热更新/创作区逻辑面板/监控统计/前端渲染与输入全部按插件自动适配；
新增玩法只加插件与对应单测，不改房间与页面骨架。

基础版完成后按顺序执行：
1. **由你直接对接 GitHub** 建立公开资源库并推送完整源码（含 scripts/start.sh 幂等启动脚本、
   server/updater.js 自更新模块，.gitignore 忽略 data/）。我本人不建仓库、不打开 github.com/new，
   只负责授权：如需凭据，明确列出要哪种授权（PAT / 连接器授权），我授权一次即可，之后建仓与推送都不用我参与；
2. 在 Sealos 上建立服务器，**注意选择合适地区**（避开已下线的 Singapore，优先 Hangzhou H / Beijing A），
   配置公网访问、容器端口 3000，拿到可分享的网址；
3. 建立「游戏修改对话」：我按"改进：①…②…"提方向，你实现代码、回归测试、推送并触发线上更新，
   我刷新网址即可运行改进版本；每轮改动记入 CHANGELOG.md。

每步简要汇报；凡是需要我「授权」的地方一次性列清楚，但不要把「建仓库」「自己推送/部署」变成我的操作步骤。
```
