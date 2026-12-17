# 网页联机游戏工作台 · 搭建与迭代工作流（可复用模板）

> **用途**：下次要设计任意网页联机游戏时，调取本文档，按「阶段 0 → 4」顺序执行即可。
> **已验证案例**：gomoku-live（五子棋）· GitHub `wanfeng-hub/gomoku-live` · Sealos 杭州区 · https://ofeqljtdcovk.sealoshzh.site/
> **核心目标**：分享一个网址链接，好友点开即可联机游玩；后续改进只需对话提需求，刷新网址即见新版本。
> **分工约定**：用户只做「布置需求 + 一次性授权 + 提改进方向」；**建仓库、推代码、建服务器、改代码全部由我直接对接 GitHub / Sealos 完成**。用户不需要本人建仓库。
> **改完即上线**：每一轮改进实现并通过回归测试后，**我立即自己执行 push + 触发线上更新 + 校验版本**（`gh scripts/publish.sh` / `github-setup.sh`），**绝不让用户自己推送、自己执行命令或自己部署**；用户只需要刷新网址。若网络受阻，我负责重试并在恢复后第一时间补推，不把命令转交给用户。

---

## 阶段 0 · 需求布置（第一步，不可跳过）

**先把「需求布置表」交给用户填写/确认，得到明确清单后再动手写代码。**

| 项目 | 要问什么 | 默认建议 |
| --- | --- | --- |
| 游戏类型 | 五子棋 / 贪吃蛇 / 你画我猜 / 坦克大战 / 其他 | 回合制、状态简单的最适合先做 MVP |
| 单局人数 | 2 人 / 多人 / 分队 | 2 人 |
| 胜负与规则 | 胜负条件、回合/实时、棋盘或场地尺寸 | 服务端权威判定 |
| 实时性 | 回合制（低要求）或帧同步（高要求） | 回合制 |
| 房间机制 | 房间号邀请、快速匹配、观战、准备/开始 | 房间号 + 快速匹配 |
| 分享形态 | `?room=CODE` 直达房间 | 必须支持 |
| 视觉与适配 | 美术风格、桌面/移动端 | 原生 Canvas + 响应式 |
| 断线重连 | 允许断线多久、凭什么恢复 | 60 秒 + 本机 token |
| 扩展预期 | 以后是否要加别的游戏 | 房间持有可替换 `game` 对象 |

**可直接复制的需求布置提示词：**

```
我要做一个「分享链接即可联机游玩」的网页联机游戏。先别写代码，请按下面几项让我布置需求，
我不填的项由你给出推荐值并说明理由，确认清单后再开工：
游戏类型 / 单局人数 / 胜负与规则 / 实时性 / 房间机制 / 分享形态 / 视觉风格与移动端适配 /
断线重连策略 / 后续是否扩展为多游戏工作台。
```

产出：一份双方确认的需求清单（写入 CHANGELOG 或本次会话记录）。

---

## 阶段 1 · 基础版实现

**技术栈约定**（已验证可跑通，不要随意更换）：

- 前端：原生 HTML5 Canvas + 响应式 CSS（复杂游戏可换 Phaser.js）
- 后端：Node.js 22 + Express 4 + Socket.IO 4（WebSocket + polling 回退）
- 房间：服务端权威状态，客户端只发意图、只收快照
- 目录：
  ```
  server/index.js    Express + Socket.IO 入口、事件路由、/health、/api/version
  server/rooms.js    房间管理、断线重连、状态广播（每个房间持有可替换 game 对象）
  server/gomoku.js   规则引擎（reset / play / snapshot）
  server/updater.js  在线自更新（阶段 4）
  public/            大厅 + 房间页 + Canvas 棋盘
  scripts/start.sh   幂等启动脚本
  test/simulate.js   端到端自测
  Dockerfile / sealos/app.yaml / WORKFLOW.md / CHANGELOG.md
  ```

**必须实现的能力**（缺一不可）：

1. 服务端权威：落子/操作校验、回合控制、胜负判定全在服务端，客户端无法作弊
2. 房间系统：创建房间、6 位房间号加入、快速匹配、准备/开始、再来一局
3. 分享链接：`?room=CODE`，打开即显示邀请横幅，填昵称后自动加入
4. 断线重连：本机 localStorage token，60 秒内刷新自动回到原座位
5. 基础 UI：玩家列表、回合提示、结算界面、连接状态
6. 自更新就绪：`server/updater.js` + `scripts/start.sh` + `/api/version` + 前端刷新横幅

**验收**：`npm test` 规则引擎与双客户端链路全绿；本地起服务后用两个真实浏览器验证「创建 → 分享 → 双人同步」。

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
   （`scripts/github-setup.sh`：`GET /user` 校验身份 → `GET /repos/...` 判断存在 → 不存在则 `POST /user/repos` 建公开空仓库 → 配置临时 remote → `git push main` → 清除凭据）
2. 仓库名小写连字符（如 `gomoku-live`），**必须 Public**（Sealos 容器要能 clone），分支 `main`。
3. 建仓即幂等：仓库已存在会跳过创建，因此「改进对话」每轮推送可复用同一脚本，不会重复建仓。
4. 仓库内容必须包含 `scripts/start.sh`（幂等启动脚本）与 `server/updater.js`，否则阶段 4 的"刷新即生效"不成立。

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

**验收顺序**：`/health` 返回 `{"ok":true,...}` → 主页渲染 → 创建房间得到 `?room=XXXXXX` → 第二个浏览器凭该链接加入 → 双方状态实时同步。

**成本**：约 0.21 元/天（CPU 0.13 + 内存 0.08，外网端口免费）。不用时「暂停」省钱，注意别误点右上角「暂停」。

---

## 阶段 4 · 游戏修改对话（改进闭环）

**目标：用户添加改进方向 → 我实现代码 → 用户刷新网址后即可运行改进的版本。**

### 对话约定

用户按下面格式提改进，我逐条实现并回报，最后统一提示"刷新网址即可体验"：

```
改进：
① 悔棋功能，需对手同意
② 增加聊天框
③ 棋盘换成深色主题
```

我会：拆需求 → 改本地代码 → `npm test` 回归 → 推送 GitHub → 触发线上更新 → 回报改动清单与刷新提示 → 记入 `CHANGELOG.md`。

### 自动更新链路（无需用户或我手动重启容器）

```
我推代码到 GitHub main
   ↓（容器每 15s 轮询 git ls-remote）
server/updater.js 发现新 commit
   ↓ git fetch + reset --hard
磁盘文件更新到最新
   ├─ public/* 前端资源：立即生效 → 用户刷新页面即见新 UI / 新逻辑
   ├─ package.json 变化：自动 npm install
   └─ server/* 变化：优雅退出 → K8s 拉起新容器 → Socket.IO 客户端自动重连
   ↓
前端每 20s 查 /api/version，版本变化即显示「✨ 新版本已就绪，点击刷新」
```

- 一键发布脚本 `scripts/publish.sh`：推送 → 触发更新 → 校验线上版本（`PUBLIC_BASE_URL` / `UPDATE_TOKEN` 可覆盖）。
- **已实测闭环（2026-12-17）**：`git push` 后约 15 秒，容器自动 `fetch + reset`；`/api/version` 的 `version` 变化、`updateCount` 递增、`lastError: null`；页面右下角版本角标同步显示新 commit；全程无需操作 Sealos。线上已切为幂等启动命令 + `AUTO_UPDATE=1`。
- 也可 `POST /api/admin/update` 主动立即触发一次检查；设置 `UPDATE_TOKEN` 后需带 `x-update-token` 头。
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
| `UPDATE_TOKEN` | 空 | 保护 `/api/admin/update` |

---

## 交付物清单（每次新建游戏都按此对齐）

1. GitHub 公开仓库：完整源码 + README + WORKFLOW.md + CHANGELOG.md + Dockerfile
2. 本地可运行环境与 `npm test` 自测
3. Sealos 部署配置（`scripts/start.sh`、`sealos/app.yaml`、启动参数说明）
4. 可直接分享的联机网址（含 `?room=` 房间链接示例）
5. 部署与使用说明、改进对话入口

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

---

## 下次调取时可直接发送的启动提示词

```
请按《网页联机游戏工作台 · 搭建与迭代工作流》执行，做一个新的网页联机游戏：

第一步先让我布置游戏要求（游戏类型、人数、规则、实时性、房间机制、分享形态、视觉与移动端、
断线重连、多游戏扩展），我不填的项由你给推荐值，确认清单后再开工。

基础版完成后按顺序执行：
1. **由你直接对接 GitHub** 建立公开资源库并推送完整源码（含 scripts/start.sh 幂等启动脚本与
   server/updater.js 自更新模块）。我本人不建仓库、不打开 github.com/new，只负责授权：
   如需凭据，明确列出要哪种授权（PAT / 连接器授权），我授权一次即可，之后建仓与推送都不用我参与；
2. 在 Sealos 上建立服务器，**注意选择合适地区**（避开已下线的 Singapore，优先 Hangzhou H / Beijing A），
   配置公网访问、容器端口 3000，拿到可分享的网址；
3. 建立「游戏修改对话」：我按"改进：①…②…"提方向，你实现代码、回归测试、推送并触发线上更新，
   我刷新网址即可运行改进版本，每轮改动记入 CHANGELOG.md。

每步简要汇报；凡是需要我「授权」的地方一次性列清楚，但不要把「建仓库」变成我的操作步骤。
```
