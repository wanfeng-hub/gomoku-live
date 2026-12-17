# 联机游戏工作台 · 多类型游戏框架（v1.3.0）

> **在线试玩地址（Sealos 部署，杭州区）：https://ofeqljtdcovk.sealoshzh.site/**
>
> 打开就是一体化集成页面：**01 匹配链接区**（选游戏类型 → 大厅/对局 + 运行链路监控与调节）+ **02 游戏创作区**（按游戏分桶的底层逻辑 / 美术资源 / 音乐音效 / 特效氛围）。
> 创建房间后复制形如 `https://ofeqljtdcovk.sealoshzh.site/?room=ABC123` 的链接发给好友，点开即可联机。
> **不是五子棋专用**：游戏规则以插件接入（`server/games/`），内置 5 种引擎——五子棋、四子棋、井字棋、黑白棋（回合制网格）与双人贪吃蛇（实时对战）。

- **前端**：原生 HTML5 Canvas（通用网格渲染器 + 贪吃蛇渲染器）+ 响应式 CSS + WebAudio 合成器 + 全屏特效覆盖层
- **后端**：Node.js 22 + Express + Socket.IO（WebSocket 实时同步）
- **多游戏插件框架**：每个游戏导出统一定义（元数据 / 规则字段 / 预设 / 校验 / 引擎工厂 / tick 周期），房间、匹配、断线重连、热更新、创作区表单、链路统计自动适配
- **权威架构**：操作校验、回合/实时调度、胜负判定全部在服务端，客户端无法作弊
- **房间系统**：6 位房间号、创建房间、快速匹配（按游戏类型隔离）、专属分享链接、回合限时、实时 tick、断线 60 秒重连
- **运行链路监控**：代码源（GitHub）→ 运行容器（Sealos）→ 在线对局，三段状态与指标实时可见，并可一键调节；含各游戏房间分布
- **创作区**：规则/美术/配乐/音效/特效全部可调，支持「生成候选 → 预览试听 → 采用替换」，实时同步给所有在线玩家

---

## 一、本地运行

需要 Node.js 18+（推荐 22）。

```bash
npm install
npm start
# 打开 http://localhost:3000
```

自测（5 个插件定义/引擎规则 + 创作区生成/采用/分游戏逻辑 + 运行链路 + 多游戏双客户端联机 + 规则热更新隔离，共 330 项断言）：

```bash
npm test
```

---

## 二、集成页面怎么用

### 01 匹配链接区

1. 在「选择要玩的游戏」五张卡片里点选玩法（五子棋 / 四子棋 / 井字棋 / 黑白棋 / 双人贪吃蛇；卡片显示族别徽章与当前规则摘要）。
2. 输入昵称（仅存本机）→「创建房间」/「快速匹配」（只匹配同类型等待房间）/ 输入 6 位房间号加入。
3. 点「📋 复制分享链接」发给好友，好友打开即自动加入；双方「准备开始」后对弈。
   - 棋类：点击棋盘落子（四子棋点列投放、黑白棋夹击翻转）；
   - 贪吃蛇：方向键 / WASD / 屏幕方向键转向，服务端定时 tick 推进、吃果实变长、撞墙/撞身出局。
4. 右侧「运行链路监控」实时显示：代码源版本与同步状态、容器运行时长与内存、在线连接数、房间/对局统计、活跃房间列表（含游戏名）、游戏分布。
5. 「链路调节」：⟳ 立即检查更新、↻ 全员加载新版、⏸ 暂停/恢复新对局（维护开关）、✕ 解散全部房间、全员公告广播。

### 02 游戏创作区

| 分页 | 能改什么 | 怎么“生成再替换” |
| --- | --- | --- |
| 🧩 底层逻辑 | **按游戏页签分别调参**（字段由插件 schema 自动生成）：五子棋 棋盘 9/13/15/19 · 连珠 3/4/5/6 · 先手 · 步时；四子棋 列/行/连子/先手/步时；井字棋 尺寸/连子/先手/步时；黑白棋 棋盘/先手/步时；贪吃蛇 竞技场 15/19/23/27 · 节奏 80–200ms · 撞墙/穿墙；每个游戏附一键预设 | 点选即生效（`POST /api/studio/logic {game,…}`）；只重开该游戏等待中的房间，对局中的下一局生效，其他游戏不受影响 |
| 🎨 美术资源 | 棋盘材质（原木/墨玉/青瓷/暮紫）、页面背景贴图（全局） | 选风格 + 填关键词 →「生成 4 张候选」→ 预览缩略图 →「采用」替换全站背景（或恢复默认） |
| 🎵 音乐音效 | 背景音乐、行动音效（落子/投放/吃果实共用）、胜利音效；顶栏「♪ 音乐」本地静音 | BGM：选风格 →「生成 3 首候选」→ 试听（本地 14 秒）→ 采用；音效：生成候选或点预设，即听即用 |
| ✨ 特效氛围 | 行动动效（涟漪/弹跳/星屑/无）、最后一手标记、胜利特效（烟花/彩带/光环）、氛围粒子（浮尘/萤火/星屑） | 单项点选即生效；也可「生成 3 套搭配方案」一键采用 |

- 美术/音乐/音效/特效是**全局资源**，对所有游戏房间一致生效；底层逻辑按游戏独立保存。
- 支持的风格：美术 8 种（水墨/极光/星河/木纹/赛博/林间/熔岩/宣纸）；配乐 5 种（国风/空灵/街机/摇篮/漫游/随机）；行动音效 4 类候选 + 5 预设；胜利音效 3 类候选 + 4 预设；特效搭配 6 套风格池。
- 生成全部由本地程序化算法（seeded PRNG）完成，**不依赖外部素材或 API Key**；同一 seed 可复现。
- 正式配置保存在 `data/studio.json`（已加入 `.gitignore`，代码自动更新不会覆盖）；旧版扁平配置会自动迁移为 `logic.gomoku`；候选草稿只存内存，服务重启后需重新生成。
- 想用更写实的贴图：在对话里说「用 AI 重绘背景」，由助手用图像生成能力产出后提交上线。

---

## 三、部署到 Sealos Cloud

> Sealos 是 Kubernetes 云平台。本项目已备好 Dockerfile 与 K8s 部署清单，两种方式任选。

### 方式 A：控制台图形化部署（**已上线方案，推荐**）

> ⚠️ **地区选择**：新加坡可用区已下线、禁止创建新应用。请切到 **Hangzhou H**（`hzh.sealos.run`，对应 `My Workspace`）或 Beijing A。

1. 登录 Sealos 控制台（https://cloud.sealos.io ），确认区域 / workspace / 余额无误，进入「应用管理 → 新建应用」。
2. 按下表填写：

   | 字段 | 值 |
   | --- | --- |
   | 应用名称 | `gomoku-live` |
   | 镜像 | `node:22`（公开镜像，Debian 版自带 git） |
   | Command | `/bin/sh -c` |
   | Arguments | `scripts/start.sh` 的完整内容（幂等启动：有 `.git` 则 fetch+reset，否则 clone） |
   | 容器端口 | `3000`（不要留默认 80） |
   | 公网访问 | **开启**，会自动分配域名 |

3. 部署后从公网地址旁的**复制按钮**取完整域名，别靠截图猜。
4. 验收：`/health` 返回 `{"ok":true,...}` → 主页渲染两个区 → 创作区生成并采用一张背景 → 创建房间得到 `?room=XXXXXX` → 第二个浏览器凭该链接加入。

`scripts/start.sh` 可用 `REPO_URL` / `APP_DIR` / `BRANCH` 环境变量覆盖，换仓库即可复用。

### 方式 A'：自定义镜像（可选）

若已构建好镜像，可用 `Dockerfile` 推送到镜像仓库后直接填镜像地址、端口 `3000`，
并添加环境变量 `PORT=3000`、`PUBLIC_BASE_URL=https://<分配的域名>`。此方式不含在线自更新；`data/` 需挂载持久卷才能保留创作区配置。

### 方式 B：YAML 部署（Sealos 集群终端 / kubeconfig）

1. 编辑 `sealos/app.yaml`，替换两处占位符（`<YOUR_IMAGE>`、`<YOUR_DOMAIN>`）。
2. 在 Sealos 集群终端执行：
   ```bash
   kubectl apply -f sealos/app.yaml
   kubectl get pods -l app=gomoku-live     # 确认 Running
   ```
3. 确认 Ingress 生效后，用分配的域名访问。

---

## 四、环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口 |
| `PUBLIC_BASE_URL` | 空 | 服务端生成分享链接的前缀；客户端实际使用 `location.origin`，一般无需设置 |
| `AUTO_UPDATE` | 关闭 | 由 `scripts/start.sh` 设为 `1` 开启在线自更新 |
| `REPO_DIR` / `UPDATE_BRANCH` / `UPDATE_CHECK_MS` | `cwd` / `main` / `15000` | 自更新仓库目录、分支、轮询间隔 |
| `UPDATE_TOKEN` | 空 | 保护 `/api/admin/*`；设置后工作台调节按钮需带 `x-update-token`（未配置时会 401，线上建议不设） |
| `STUDIO_FILE` | `data/studio.json` | 创作区正式配置持久化路径（保持在 `.gitignore` 内） |
| `STUDIO_PERSIST` | 开启 | 设为 `0` 关闭持久化（测试用） |

---

## 五、目录结构

```
gomoku-live/
├── server/
│   ├── index.js        # Express + Socket.IO 入口、/api/version、/api/ops、/api/studio*、/api/admin/*
│   ├── rooms.js        # 房间管理、断线重连、回合限时、实时 tick、按游戏热更新、维护/解散
│   ├── games/
│   │   ├── index.js    # 游戏注册表 + 插件定义（gomoku / connect4 / tictactoe，引入 reversi / snake）
│   │   ├── grid.js     # 通用网格引擎 GridGame（N 连判胜 + gravity 重力投放，参数化 cols/rows/winLength）
│   │   ├── reversi.js  # 黑白棋引擎（夹击翻转 / 自动跳过 / 终局数子）
│   │   └── snake.js    # 实时对战引擎（双蛇 tick / 食物生长 / 撞墙撞身迎头 / 可选穿墙）
│   ├── generator.js    # 创作区生成器：程序化 SVG 壁纸、生成式编曲、音效参数、特效搭配
│   ├── studio.js       # 创作区状态：按游戏分桶的逻辑配置、草稿池、采用/重置、data/studio.json 持久化
│   └── updater.js      # 在线自更新（检查 GitHub 并同步磁盘代码）
├── scripts/
│   ├── start.sh        # 幂等启动脚本（Sealos Arguments 用）
│   ├── github-setup.sh # 用 PAT 直接调 GitHub API 建仓 + 推送（幂等）
│   └── publish.sh      # 一键：推送 → 触发线上更新 → 校验版本
├── public/
│   ├── index.html      # 一体化集成页面（01 匹配链接区 + 02 游戏创作区）
│   ├── style.css       # 响应式样式
│   ├── client.js       # 游戏卡片、大厅/房间、通用网格与贪吃蛇渲染、输入、链路监控与调节
│   └── studio.js       # 创作区面板（动态逻辑表单）、WebAudio 合成器、特效覆盖层、背景应用
├── test/simulate.js    # 端到端回归测试（330 项断言）
├── sealos/app.yaml     # Sealos / K8s 部署清单
├── Dockerfile
├── WORKFLOW.md         # 可复用搭建与迭代工作流（含阶段 1A 插件契约、阶段 1B 集成页面规范）
├── CHANGELOG.md        # 改进对话记录
└── README.md
```

## 六、扩展新游戏类型（插件）

游戏类型 = `server/games/<id>.js` 的一个插件模块，导出定义对象：

```js
module.exports = {
  id: 'mygame', name: '我的游戏', family: 'turn',      // 或 'realtime'
  familyName: '回合制', view: 'grid',                   // 渲染器：grid / snake
  tagline: '一句话卖点', desc: '规则说明', tags: ['…'],
  seatNames: ['黑方', '白方'],
  fields: [{ key: 'size', label: '棋盘', type: 'select', options: [{ id: 9, name: '9×9' }] }],
  presets: [{ id: 'classic', name: '经典', cfg: { size: 9 } }],
  defaults: { size: 9 },
  sanitize(input, base) { /* 白名单收敛 */ return { size: Number(input.size) || base.size }; },
  describe(cfg) { return `${cfg.size}×${cfg.size}`; },
  createEngine(cfg) { return new MyEngine(cfg); },
  tickMs(cfg) { return 100; },                          // 仅 realtime 需要
};
// 引擎需实现：reset(cfg?) / input(color, payload) / snapshot()；
// turn 家族另需 autoMove(color)；realtime 家族另需 tick()。
```

1. 写好引擎后，在 `server/games/index.js` 的 `defs` 里注册。
2. 直接复用 `GridGame`（加 `gravity: true` 就是四子棋式重力投放）或仿照 `snake.js` 写实时引擎。
3. 房间/匹配/断线重连/逻辑面板/监控统计会自动适配；新 `view` 才需要在 `public/client.js` 的 `drawBoard` 与输入分支里补渲染。
4. 在 `test/simulate.js` 添加规则与房间用例，`npm test` 全绿即可上线。

---

## 七、主要接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | 健康检查 + 房间统计 + 自更新状态 |
| GET | `/api/version` | 当前线上版本（短 commit）与自更新状态 |
| GET | `/api/ops` | 运行链路监控快照：版本、updater、在线数、房间统计与列表、`games` 分布、进程信息、公告、维护状态 |
| GET | `/api/studio` | 创作区正式配置 + 选项目录（`catalog.games` 为全部游戏定义、`defaultGame`、`variant`） |
| POST | `/api/studio/logic` | 修改指定游戏底层逻辑：`{game, …字段}`（未知游戏 400） |
| POST | `/api/studio/generate` | 生成候选：`kind` ∈ `art / music / sfx / win / fx`（全局资源） |
| POST | `/api/studio/apply` | 采用候选或预设：`category` ∈ `background / boardTheme / bgm / sfx / win / fx / fxPlace / fxWin / fxLast / fxAmbient` |
| POST | `/api/studio/reset` | 重置：`category` ∈ `all / logic / art / background / music / fx`；`logic` 可带 `game` 只重置该游戏 |
| POST | `/api/admin/update` | 立即检查更新（`UPDATE_TOKEN` 可保护） |
| POST | `/api/admin/broadcast-refresh` | 全员加载新版 |
| POST | `/api/admin/maintenance` | 暂停/恢复新对局 |
| POST | `/api/admin/close-rooms` | 解散全部房间 |
| POST | `/api/admin/announce` | 全员公告 |

Socket.IO 事件：`create-room / join-room / quick-match / rejoin / ready / input（别名 move）/ rematch / leave-room`（`create-room / join-room / quick-match` 可带 `game` 指定游戏类型）；
服务端下发：`room-update / game-start / opponent-away / opponent-left / turn-timeout / room-dissolved / studio-update / announce / force-refresh / ops-changed / server-restarting`。

---

## 八、改进对话与在线更新

**提改进 → 我实现 → 刷新网址即见新版本**，全程无需手动重启容器：

```
改进：
① 悔棋功能，需对手同意
② 增加房间内聊天
③ 背景换成水墨风、连珠改成 4 连
```

- 规则/美术/配乐/音效/特效类调整可直接在创作区点选完成，即时生效；
- 需要新增能力（新风格、新可调项、新玩法）时由我改代码 → `npm test` → `git push` → 容器 15 秒内自动同步 → 页面提示「✨ 新版本已就绪，点击刷新」。
- 一键发布：`sh scripts/publish.sh`（`GH_TOKEN` 仅首次建仓/推送需要）。

**`WORKFLOW.md`** 是完整的搭建与迭代模板（阶段 0 需求 → 1 基础版 → 1A 多游戏插件框架 → 1B 集成页面规范 → 2 GitHub 建仓 → 3 Sealos 部署 → 4 改进对话），下次做新的网页联机游戏时直接调取。
