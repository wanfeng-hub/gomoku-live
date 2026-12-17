# 更新日志 · 改进对话记录

> 每轮「游戏修改对话」的改动都记在这里。代码推送到 GitHub 后，线上容器会自动同步，
> **刷新网址即可运行改进版本**（机制见 `WORKFLOW.md` 阶段 4）。

**提改进的格式：**

```
改进：
① 悔棋功能，需对手同意
② 增加房间内聊天
③ 棋盘换深色主题
```

我会逐条实现、跑回归测试、推送并触发线上更新，然后回复改动清单与「刷新网址」提示。

---

## v1.3.0 · 2026-12-17 · 多类型游戏框架落地（游戏插件化，不再局限于五子棋）

**从「五子棋工作台」升级为「面向所有类型游戏的联机工作台」**：规则引擎抽成插件契约，房间、匹配、监控、创作区底层逻辑与前端渲染全部按游戏自动适配。打开仍是同一个集成页面（匹配链接区 + 游戏创作区）。

### 游戏插件框架（`server/games/`）
- 插件定义契约：`id / name / family(turn|realtime) / familyName / view / tagline / desc / tags / seatNames / fields / presets / defaults / sanitize / describe / createEngine / tickMs`
- 引擎契约：`reset(cfg?) / input(color, payload) / snapshot()`，回合制另有 `autoMove(color)`（超时自动行动），实时制另有 `tick()`（定时推进）
- 注册表 `registry`：`get / has / ids / all / defaultDef / list`；未知游戏在 `create-room / quick-match` 返回 `「未知的游戏类型」`
- 统一快照字段：`kind / cols / rows / size / current / winner(0,1,2,3) / moveCount / lastMove / winLine / firstPlayer`，网格另有 `gravity / board / variant / legal / counts / passed`，实时另有 `snakes / food / wrap / speedMs / eatSeq / lastEat / winnerReason`
- 房间调度按家族分流：`turn` → 回合校验 + 可选的 `turnSeconds` 步时（超时调 `autoMove`，广播 `turn-timeout`）；`realtime` → `_startTick` 定时 `tick()` 并广播快照，离开/解散/热更新时清理定时器，`turnSeq` 守卫防旧定时器污染
- 匹配池按 `gameId` 隔离；`applyLogic(gameId)` 只重开该游戏等待中的房间（`'*'` 为全部），其他游戏房间不受影响

### 内置 5 种玩法引擎
| 游戏 | 家族 / 视图 | 要点 |
| --- | --- | --- |
| 五子棋 `gomoku` | 回合 / grid 交叉点 | 通用网格 N 连，9/13/15/19 路，3–6 连，先手、步时 |
| 四子棋 `connect4` | 回合 / grid 格子 + 重力 | 点列投放落到底行，6–8 列 × 5–7 行，3–5 连 |
| 井字棋 `tictactoe` | 回合 / grid 交叉点 | 3/4/5 路，3–5 连，和棋 `winner=3` |
| 黑白棋 `reversi` | 回合 / grid 格子 + 翻转 | 中央 2×2 开局、夹击翻转、无子可下自动跳过（`passed`）、终局数子，平局 `winner=3` |
| 双人贪吃蛇 `snake` | 实时 / snake | 双蛇定时移动、吃果实变长得分、撞墙/撞身/迎头出局、可选穿墙循环，存活者胜 |

### 匹配链接区
- 大厅顶部新增「选择要玩的游戏」卡片（5 张，含族别徽章与当前规则摘要），选择持久化在 `localStorage.wb_game`；大厅「当前规则」随卡片与创作区改动联动
- 房间页新增游戏徽章 `#roomGameTag`；座位名来自插件（黑棋/白棋、红方/黄方、青蛇/橙蛇）；结算浮层新增副标题显示 `winnerReason`
- 棋盘统一渲染器：按 `room.game.kind` 分发 `drawGrid`（交叉点 / 格子布局；四子棋圆形槽位、黑白棋棋盘格与可下点提示、贪吃蛇场地/蛇身/果实）与 `drawSnake`
- 输入统一：棋类画布点击（重力模式只传 `{x}`，格子布局取 floor，交叉点四舍五入）；贪吃蛇支持方向键 / WASD / 屏幕方向键 `#snakePad`，发 `{dir}`
- 运行监控：`/api/ops` 新增 `games:[{id,name,family,rooms}]`；面板新增「游戏分布」`#opsGameDist`，活跃房间行显示 `游戏名 · 玩家 · 规则摘要 · 手数`
- 兼容旧事件：`input` 与 `move` 均可用于操作

### 游戏创作区
- 「底层逻辑」改为多游戏页签（`#logicGameTabs`）+ 按插件 `fields` schema 动态生成控件（`#logicFields`）+ 每游戏预设 chips（`#logicPresets`）；切游戏即切表单
- 逻辑配置按游戏分桶保存：`studio.logic[gameId]`；`POST /api/studio/logic {game, …}` 只改对应游戏并广播；旧版扁平配置自动迁移到 `logic.gomoku`
- `POST /api/studio/reset {category:'logic', game}` 单游戏重置
- 美术 / 音乐音效 / 特效三层保持为全局资源，对全部游戏生效（行动音效/动效同时服务落子、投放与吃果实）
- 文案统一为「行动」而非「落子」

### 测试与验证
- `test/simulate.js` 重写扩充至 330 项断言：插件契约、5 个引擎规则（含四子棋重力、黑白棋翻转/跳过、贪吃蛇移动/进食/撞墙/迎头/穿墙）、分游戏逻辑隔离与热更新、ops 游戏分布、多游戏双人联机（四子棋 + 贪吃蛇）、步时超时与换手、解散房间
- 无头 Edge 实测集成页面 50 项检查全通过：5 张游戏卡、动态逻辑面板切游戏/预设/字段修改隔离、美术生成→选择→替换、配乐/特效生成采用、四子棋 UI 点击四连获胜、贪吃蛇键盘+屏幕方向键+掉头拒绝+撞墙结算、监控游戏分布、移动端 390 无溢出、控制台零报错

---

## v1.2.0 · 2026-12-17 · 一体化集成工作台（匹配链接区 × 游戏创作区）

**打开网址就是集成页面**，不再是「只有大厅 + 房间」的单功能页；工作流同步升级（`WORKFLOW.md` 新增阶段 1B 集成页面规范）。

### 01 匹配链接区（含运行链路监控与调节）
- 左侧保留完整大厅/房间/棋盘体验；房间号/分享链接/准备/结算/重连不变
- 右侧新增「运行链路监控」面板：代码源 GitHub → 运行容器 Sealos → 在线对局 三节点链路（状态灯）
- 指标实时刷新（每 3 秒）：线上版本、在线连接、房间/对局中数量、自动同步间隔、已更新次数、运行时长/内存、最近同步错误
- 活跃房间列表：房间号、状态、玩家（含离线标记）、棋盘尺寸、手数
- 链路调节：⟳ 立即检查更新、↻ 全员加载新版、⏸ 暂停/恢复新对局（维护开关）、✕ 解散全部房间、📣 全员公告
- 新接口：`GET /api/ops`、`POST /api/admin/{announce,broadcast-refresh,maintenance,close-rooms}`；新增 socket 事件 `announce / force-refresh / turn-timeout / ops-changed`
- 大厅新增「当前规则」提示条，与创作区底层逻辑联动

### 02 游戏创作区（四层可调 + 生成→选择→采用）
- **底层逻辑**：棋盘 9/13/15/19、连珠数 3/4/5/6、先手黑/白/随机、每步限时（不限/15/30/60 秒，超时服务端自动落子）；规则引擎全参数化；等待中的房间随规则热更新，对局中下一局生效
- **美术资源**：棋盘材质 4 种（原木/墨玉/青瓷/暮紫）；背景贴图内置生成服务（8 种程序化 SVG 风格 + 关键词，一次生成 4 张候选，预览后「采用」替换全站背景，可恢复默认）
- **音乐音效**：生成式编曲（5 种风格，一次 3 首候选，试听后采用，WebAudio 实时合成循环）；落子音效与胜利音效支持预设与合成候选；顶栏本地音乐开关
- **特效氛围**：落子动效（涟漪/弹跳/星屑/无）、最后一手标记（朱砂点/呼吸环/无）、胜利特效（粒子烟花/彩带雨/光环扩散/无）、氛围粒子（浮尘/萤火/星屑），支持单项切换与整套方案生成
- 新模块：`server/generator.js`、`server/studio.js`、`public/studio.js`；接口 `GET /api/studio`、`POST /api/studio/{logic,generate,apply,reset}`；广播事件 `studio-update`
- 正式配置持久化在 `data/studio.json`（已加入 `.gitignore`，自动更新不覆盖）；候选草稿池只存内存
- 全部本地确定性生成，不依赖外部密钥

### 质量与验证
- `npm test` 扩充到 146 项断言：规则参数化、生成/采用/校验/重置、ops 与治理接口、双客户端联机、9 路 4 连判胜、步时超时自动落子、规则热更新、解散房间
- 无头浏览器实测：生成 4 张极光候选 → 采用后全站背景替换；真实双人对局（页面点击 + 第二客户端加入）15 路五连判胜并播放烟花特效；控制台零报错；移动端 390px 无横向溢出
- `WORKFLOW.md` / README 同步更新：新增阶段 1B 一体化集成页面规范、创作区接口与踩坑清单

---

## v1.1.2 · 2026-12-17 · 页面版本角标 · 推送即上线闭环实测

- 页面右下角新增版本角标（显示当前线上 commit，`/api/version` 驱动；代码推送后随自更新自动变化）
- 实测闭环：`git push` → 容器 15s 内自动 `fetch + reset` → `/api/version` 版本号自动变化（updateCount 1，lastError null）→ 刷新页面即见新 UI，全程无需操作 Sealos
- 线上已从旧启动命令（非幂等 `git clone`）切换为幂等启动命令并开启 `AUTO_UPDATE=1`
- 记录：PAT 无 `workflow` scope 时推送 `.github/workflows/*` 会被拒，已从历史移除备用 workflow 文件

## v1.1.1 · 2026-12-17 · 工作流分工修正：用户只授权，不建仓库

- 明确约定：**GitHub 建仓与推送由我直接对接 GitHub 完成**，用户不做「打开 github.com/new 建空仓库」这类操作
- 新增 `scripts/github-setup.sh`：用一次 PAT 授权自动完成 `GET /user` 校验 → 判断仓库存在 → `POST /user/repos` 建公开空仓库 → `git push main` → 清除凭据；仓库已存在则跳过建仓（幂等，可反复用于每轮改进推送）
- `scripts/publish.sh` 第 1 步改为调用 `github-setup.sh`，一键完成「确保仓库存在 + 推送 + 触发线上更新」
- `WORKFLOW.md` 阶段 2 重写：新增「授权方式」表（PAT / 连接器授权 / 已授权浏览器）、权限边界说明、启动提示词改为「我只授权、不建仓库」
- 踩坑清单补充：连接器 403 属 App 权限范围问题，重连无效，不要反复重试，直接走 PAT 路径

> 本轮为工作流与脚本层改进，不改变线上游戏逻辑；推送到 GitHub 后线上容器会自动同步。

## v1.1.0 · 2026-12-17 · 工作台可复用化与在线自更新

- 新增 `server/updater.js`：每 15 秒检查 GitHub 最新 commit，自动 fetch + reset 更新磁盘代码
- 新增 `scripts/start.sh`：幂等启动脚本，容器首次启动/重启都能拿到最新代码
- 新增 `/api/version` 与 `/api/admin/update`；`/health` 附带自更新状态
- 前端新增「✨ 新版本已就绪，点击刷新」提示（每 20 秒检查版本）
- 静态资源改为 `Cache-Control: no-cache`，保证刷新必拿最新前端
- 后端代码变化时优雅重启，通过 `server-restarting` 事件通知客户端自动重连
- 新增 `WORKFLOW.md`：可复用的搭建与迭代工作流模板（含地区选择规则、踩坑清单）

## v1.0.0 · 2026-12-17 · 首个可玩版本

- 服务端权威五子棋规则引擎（15×15、五连判胜、胜负连线）
- 房间系统：创建/加入/快速匹配、6 位房间号、`?room=CODE` 分享链接
- 断线 60 秒重连、准备/开始、再来一局、结算界面
- Canvas 棋盘 + 响应式布局（桌面/移动端）
- `npm test` 端到端自测
- GitHub 资源库、Dockerfile、Sealos K8s 清单、部署文档
