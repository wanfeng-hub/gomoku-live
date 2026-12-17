# 五子棋 · 在线联机

> **在线试玩地址（Sealos 部署，杭州区）：https://ofeqljtdcovk.sealoshzh.site/**
>
> 打开即进入大厅；创建房间后复制形如 `https://ofeqljtdcovk.sealoshzh.site/?room=ABC123` 的链接发给好友，点开即可联机。

一个「分享链接即可联机游玩」的网页五子棋工作台。创建房间、复制分享链接、好友点开即对战。

- **前端**：原生 HTML5 Canvas，桌面 / 移动端自适应
- **后端**：Node.js + Express + Socket.IO（WebSocket 实时同步）
- **权威架构**：落子校验、回合控制、胜负判定全部在服务端，客户端无法作弊
- **房间系统**：6 位房间号、创建房间、快速匹配、专属分享链接
- **断线重连**：刷新或网络恢复后 60 秒内凭本机身份自动回到原对局

---

## 一、本地运行

需要 Node.js 18+（推荐 22）。

```bash
npm install
npm start
# 打开 http://localhost:3000
```

自测（规则引擎 + 双客户端联机主链路）：

```bash
npm test
```

---

## 二、玩法

1. 打开首页，输入昵称（可选，仅存本机）。
2. 点击「创建房间」→ 记下 6 位房间号。
3. 点击「复制分享链接」，发给好友。
4. 好友打开链接即自动进入房间；或手动输入房间号加入。
5. 双方点击「准备开始」→ 黑棋（房主）先手，轮流落子，五子连珠获胜。
6. 对局结束可点「再来一局」。掉线后 60 秒内刷新页面自动重连。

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
4. 验收：`/health` 返回 `{"ok":true,...}` → 创建房间得到 `?room=XXXXXX` → 第二个浏览器凭该链接加入。

`scripts/start.sh` 可用 `REPO_URL` / `APP_DIR` / `BRANCH` 环境变量覆盖，换仓库即可复用。

### 方式 A'：自定义镜像（可选）

若已构建好镜像，可用 `Dockerfile` 推送到镜像仓库后直接填镜像地址、端口 `3000`，
并添加环境变量 `PORT=3000`、`PUBLIC_BASE_URL=https://<分配的域名>`。此方式不含在线自更新。

### 方式 B：YAML 部署（Sealos 集群终端 / kubeconfig）

1. 编辑 `sealos/app.yaml`，替换两处占位符：
   - `<YOUR_IMAGE>` → 你的镜像地址
   - `<YOUR_DOMAIN>`（两处）→ Sealos 分配的公网域名
2. 在 Sealos 集群终端执行：
   ```bash
   kubectl apply -f sealos/app.yaml
   kubectl get pods -l app=gomoku-live     # 确认 Running
   ```
3. 确认 Ingress 生效后，用分配的域名访问。

> 若 Sealos 网关已配置 TLS，`PUBLIC_BASE_URL` 用 `https://`；否则用 `http://`。

---

## 四、环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务监听端口 |
| `PUBLIC_BASE_URL` | 空 | 服务端生成分享链接的前缀；客户端实际使用 `location.origin`，一般无需设置 |

---

## 五、目录结构

```
gomoku-live/
├── server/
│   ├── index.js        # Express + Socket.IO 入口、事件路由、/api/version
│   ├── rooms.js        # 房间管理、断线重连、状态广播
│   ├── gomoku.js       # 五子棋规则引擎（服务端权威）
│   └── updater.js      # 在线自更新（检查 GitHub 并同步磁盘代码）
├── scripts/start.sh    # 幂等启动脚本（Sealos Arguments 用）
├── public/
│   ├── index.html      # 大厅 + 房间页面
│   ├── style.css       # 响应式样式
│   └── client.js       # 客户端逻辑 + Canvas 棋盘 + 版本提示
├── test/simulate.js    # 端到端自测
├── sealos/app.yaml     # Sealos / K8s 部署清单
├── Dockerfile
├── WORKFLOW.md         # 可复用搭建与迭代工作流
├── CHANGELOG.md        # 改进对话记录
└── README.md
```

## 六、扩展为多游戏工作台

`server/rooms.js` 中每个房间持有 `game` 对象（当前为 `Gomoku`），只要新游戏实现 `reset() / play(x,y,color) / snapshot()` 三个方法，即可替换 `new Gomoku()` 接入；前端按 `room.game` 结构渲染棋盘即可。

---

## 七、改进对话与在线更新

**提改进 → 我实现 → 刷新网址即见新版本**，全程无需手动重启容器：

```
改进：
① 悔棋功能，需对手同意
② 增加房间内聊天
③ 棋盘换深色主题
```

闭环链路：

```
我改代码 → 推送 GitHub main
  ↓ 容器每 15s 用 git ls-remote 检查
server/updater.js 发现新 commit → git fetch + reset --hard
  ├─ public/* 前端资源：立即生效，用户刷新页面即见新 UI / 新逻辑
  ├─ package.json 变化：自动 npm install
  └─ server/* 变化：优雅退出 → K8s 拉起新容器 → Socket.IO 自动重连
  ↓ 前端每 20s 查 /api/version
页面顶部出现「✨ 新版本已就绪，点击刷新」
```

- 一键发布：`sh scripts/publish.sh`（推送 → 触发更新 → 校验版本；`PUBLIC_BASE_URL` / `UPDATE_TOKEN` 可覆盖）
- 立即触发：`POST /api/admin/update`（设置 `UPDATE_TOKEN` 时需带 `x-update-token` 头）
- 查看状态：`GET /api/version` 或 `GET /health`（含 `enabled` / `lastCheck` / `updateCount`）
- 每轮改动记入 `CHANGELOG.md`

环境变量：`AUTO_UPDATE`（由 `start.sh` 设为 `1`）、`REPO_DIR`、`UPDATE_BRANCH`（默认 `main`）、`UPDATE_CHECK_MS`（默认 15000）、`UPDATE_TOKEN`。

---

## 八、可复用工作流

**`WORKFLOW.md`** 是完整的搭建与迭代模板，下次做任何网页联机游戏时调取它，按阶段执行：

| 阶段 | 内容 |
| --- | --- |
| 0 | 需求布置（先让用户填游戏要求，确认清单再开工） |
| 1 | 基础版实现 + 本地自测 / 浏览器双人联调 |
| 2 | GitHub 建立公开资源库并推送 |
| 3 | Sealos 建立服务器（**选择合适地区**，避开已下线的新加坡） |
| 4 | 游戏修改对话：用户提改进方向 → 实现代码 → 刷新网址即生效 |

文档内含地区选择规则、App Launchpad 部署参数表、踩坑清单，以及可直接复制的启动提示词。
