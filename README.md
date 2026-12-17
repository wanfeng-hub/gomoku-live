# 联机游戏工作台 · 五子棋

> **在线试玩地址（Sealos 部署，杭州区）：https://ofeqljtdcovk.sealoshzh.site/**
>
> 打开就是一体化集成页面：**01 匹配链接区**（大厅/对局 + 运行链路监控与调节）+ **02 游戏创作区**（底层逻辑 / 美术资源 / 音乐音效 / 特效氛围）。
> 创建房间后复制形如 `https://ofeqljtdcovk.sealoshzh.site/?room=ABC123` 的链接发给好友，点开即可联机。

- **前端**：原生 HTML5 Canvas + 响应式 CSS + WebAudio 合成器 + 全屏特效覆盖层
- **后端**：Node.js 22 + Express + Socket.IO（WebSocket 实时同步）
- **权威架构**：落子校验、回合控制、胜负判定全部在服务端，客户端无法作弊
- **房间系统**：6 位房间号、创建房间、快速匹配、专属分享链接、步时限时（可选）、断线 60 秒重连
- **运行链路监控**：代码源（GitHub）→ 运行容器（Sealos）→ 在线对局，三段状态与指标实时可见，并可一键调节
- **创作区**：规则/美术/配乐/音效/特效全部可调，支持「生成候选 → 预览试听 → 采用替换」，实时同步给所有在线玩家

---

## 一、本地运行

需要 Node.js 18+（推荐 22）。

```bash
npm install
npm start
# 打开 http://localhost:3000
```

自测（规则引擎 + 创作区生成/采用 + 运行链路 + 双客户端联机 + 规则热更新，共 146 项断言）：

```bash
npm test
```

---

## 二、集成页面怎么用

### 01 匹配链接区

1. 输入昵称（仅存本机）→「创建房间」/「快速匹配」/ 输入 6 位房间号加入。
2. 点「📋 复制分享链接」发给好友，好友打开即自动加入；双方「准备开始」后对弈。
3. 右侧「运行链路监控」实时显示：代码源版本与同步状态、容器运行时长与内存、在线连接数、房间/对局统计、活跃房间列表。
4. 「链路调节」：⟳ 立即检查更新、↻ 全员加载新版、⏸ 暂停/恢复新对局（维护开关）、✕ 解散全部房间、全员公告广播。

### 02 游戏创作区

| 分页 | 能改什么 | 怎么“生成再替换” |
| --- | --- | --- |
| 🧩 底层逻辑 | 棋盘 9/13/15/19、连珠数 3/4/5/6、先手（黑/白/随机）、每步限时（不限/15/30/60 秒，超时服务端自动落子） | 点选即生效；等待中的房间立刻按新规则重开，对局中的下一局生效 |
| 🎨 美术资源 | 棋盘材质（原木/墨玉/青瓷/暮紫）、页面背景贴图 | 选风格 + 填关键词 →「生成 4 张候选」→ 预览缩略图 →「采用」替换全站背景（或恢复默认） |
| 🎵 音乐音效 | 背景音乐、落子音效、胜利音效；顶栏「♪ 音乐」本地静音 | BGM：选风格 →「生成 3 首候选」→ 试听（本地 14 秒）→ 采用；音效：生成候选或点预设，即听即用 |
| ✨ 特效氛围 | 落子动效（涟漪/弹跳/星屑/无）、最后一手标记、胜利特效（烟花/彩带/光环）、氛围粒子（浮尘/萤火/星屑） | 单项点选即生效；也可「生成 3 套搭配方案」一键采用 |

- 支持的风格：美术 8 种（水墨/极光/星河/木纹/赛博/林间/熔岩/宣纸）；配乐 5 种（国风/空灵/街机/摇篮/漫游/随机）；落子音效 4 类候选 + 5 预设；胜利音效 3 类候选 + 4 预设；特效搭配 6 套风格池。
- 生成全部由本地程序化算法（seeded PRNG）完成，**不依赖外部素材或 API Key**；同一 seed 可复现。
- 正式配置保存在 `data/studio.json`（已加入 `.gitignore`，代码自动更新不会覆盖）；候选草稿只存内存，服务重启后需重新生成。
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
│   ├── rooms.js        # 房间管理、断线重连、步时计时、规则热更新、维护/解散
│   ├── gomoku.js       # 参数化五子棋规则引擎（size / winLength / firstPlayer）
│   ├── generator.js    # 创作区生成器：程序化 SVG 壁纸、生成式编曲、音效参数、特效搭配
│   ├── studio.js       # 创作区状态：草稿池、采用/重置、data/studio.json 持久化
│   └── updater.js      # 在线自更新（检查 GitHub 并同步磁盘代码）
├── scripts/
│   ├── start.sh        # 幂等启动脚本（Sealos Arguments 用）
│   ├── github-setup.sh # 用 PAT 直接调 GitHub API 建仓 + 推送（幂等）
│   └── publish.sh      # 一键：推送 → 触发线上更新 → 校验版本
├── public/
│   ├── index.html      # 一体化集成页面（01 匹配链接区 + 02 游戏创作区）
│   ├── style.css       # 响应式样式
│   ├── client.js       # 大厅/房间/棋盘/链路监控与调节/版本提示
│   └── studio.js       # 创作区面板、WebAudio 合成器、特效覆盖层、背景应用
├── test/simulate.js    # 端到端回归测试
├── sealos/app.yaml     # Sealos / K8s 部署清单
├── Dockerfile
├── WORKFLOW.md         # 可复用搭建与迭代工作流（含阶段 1B 集成页面规范）
├── CHANGELOG.md        # 改进对话记录
└── README.md
```

## 六、扩展为多游戏工作台

`server/rooms.js` 中每个房间持有 `game` 对象（当前为 `Gomoku`），只要新游戏实现 `reset(cfg) / play(x,y,color) / snapshot()` 即可替换 `new Gomoku(...)` 接入；规则引擎构造参数来自 `studio.getLogic()`。创作区的逻辑分页、棋盘渲染与特效面板可按新游戏字段扩展。

---

## 七、主要接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | 健康检查 + 房间统计 + 自更新状态 |
| GET | `/api/version` | 当前线上版本（短 commit）与自更新状态 |
| GET | `/api/ops` | 运行链路监控快照：版本、updater、在线数、房间统计与列表、进程信息、公告、维护状态 |
| GET | `/api/studio` | 创作区正式配置 + 选项目录（catalog） |
| POST | `/api/studio/logic` | 修改底层逻辑（size / winLength / firstPlayer / turnSeconds） |
| POST | `/api/studio/generate` | 生成候选：`kind` ∈ `art / music / sfx / win / fx` |
| POST | `/api/studio/apply` | 采用候选或预设：`category` ∈ `background / boardTheme / bgm / sfx / win / fx / fxPlace / fxWin / fxLast / fxAmbient` |
| POST | `/api/studio/reset` | 重置：`all / logic / art / background / music / fx` |
| POST | `/api/admin/update` | 立即检查更新（`UPDATE_TOKEN` 可保护） |
| POST | `/api/admin/broadcast-refresh` | 全员加载新版 |
| POST | `/api/admin/maintenance` | 暂停/恢复新对局 |
| POST | `/api/admin/close-rooms` | 解散全部房间 |
| POST | `/api/admin/announce` | 全员公告 |

Socket.IO 事件：`create-room / join-room / quick-match / rejoin / ready / move / rematch / leave-room`；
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

**`WORKFLOW.md`** 是完整的搭建与迭代模板（阶段 0 需求 → 1 基础版 → 1B 集成页面规范 → 2 GitHub 建仓 → 3 Sealos 部署 → 4 改进对话），下次做新的网页联机游戏时直接调取。
