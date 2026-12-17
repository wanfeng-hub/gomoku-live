# 五子棋 · 在线联机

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

### 方式 A：控制台图形化部署（推荐）

1. 登录 Sealos 控制台（https://cloud.sealos.io ），进入「应用管理 / App Launchpad」。
2. 准备容器镜像（二选一）：
   - 用 Sealos 的「镜像构建」功能，绑定本 GitHub 仓库，选择根目录 `Dockerfile` 构建；
   - 或本地构建后推送到你的镜像仓库：
     ```bash
     docker build -t <你的仓库>/gomoku-live:latest .
     docker push <你的仓库>/gomoku-live:latest
     ```
3. 新建应用，镜像填 `<你的仓库>/gomoku-live:latest`，容器端口填 `3000`。
4. 添加环境变量 `PORT=3000`、`PUBLIC_BASE_URL=https://<分配给你的域名>`。
5. 配置公网访问：开启 Sealos 提供的域名 / 网关，对外端口指向 3000。
6. 部署完成后，打开分配到的公网域名即可游玩，分享链接形如 `https://<域名>/?room=ABC123`。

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
│   ├── index.js        # Express + Socket.IO 入口、事件路由
│   ├── rooms.js        # 房间管理、断线重连、状态广播
│   └── gomoku.js       # 五子棋规则引擎（服务端权威）
├── public/
│   ├── index.html      # 大厅 + 房间页面
│   ├── style.css       # 响应式样式
│   └── client.js       # 客户端逻辑 + Canvas 棋盘
├── test/simulate.js    # 端到端自测
├── sealos/app.yaml     # Sealos / K8s 部署清单
├── Dockerfile
└── README.md
```

## 六、扩展为多游戏工作台

`server/rooms.js` 中每个房间持有 `game` 对象（当前为 `Gomoku`），只要新游戏实现 `reset() / play(x,y,color) / snapshot()` 三个方法，即可替换 `new Gomoku()` 接入；前端按 `room.game` 结构渲染棋盘即可。
