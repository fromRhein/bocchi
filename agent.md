# agent.md · 项目工作手册

> 本文件是全项目唯一的开发规范与算法说明文档。`README.md` 归用户所有，任何情况下不写入。
> 当前阶段：第一阶段 —— 简易图形化 Web 版。

## 一、注意事项（长期有效）

1. **文件位置**：所有文件只放在 `D:/bocchi` 内。
2. **版本管理**：由我负责 git 提交。每轮目标完成并通过验证后提交一次，提交信息写清轮次与内容。遇到无法修复的 bug，直接回滚到上一个可用提交，不做人工复查。
3. **README**：`README.md` 由用户维护，不修改、不覆盖、不追加。
4. **先策略后编码**：每轮编程前，先在第二节「当前轮次策略」写下该轮的详细算法实现策略（数据结构、实施步骤、边界情况、验收标准）；编码严格按策略执行，不擅自扩展。
5. **策略归档**：本轮目标实现并验证通过后，删除第二节中该轮策略，将其精简后写入第三节「项目综合算法实现说明」。
6. **规则分批**：游戏规则分批给出，**本轮只实现本轮输入的规则**，不提前实现、不猜测后续内容。
7. **规则矛盾即停**：发现规则自相矛盾或存在漏洞，立刻终止本轮会话并指出具体矛盾点，等待用户修改；绝不臆测规则。
8. **规则书**：`rules.md` 由我维护。它只记录**当前生效**的规则，按主题组织（棋盘/棋子/回合/建造/铁路/补给/行动/毒气/胜负/界面）；每次新规则直接**复写**相应条目，不写版本号、不写变更记录、不保留被取代的过时条目。来源批次以 `R1`/`R3`/`R7` 形式轻量标注在小节或条目末尾。
9. **命名与注释**：变量名/函数名通俗易懂（英文小驼峰、语义直白），关键逻辑加中文注释。
10. **环境**：Node 24 / pnpm 已就绪，需要新工具自行安装（用户已开代理）。
11. **规则书写法**：`rules.md` 只记**实质性规则**，不记具体实现（棋盘尺寸、初始布局坐标、棋子外观、界面与视觉设计、交互步骤等一律不写）；全篇以「单位」为主线，每个单位统一按「能力 / 数值 / 限制」组织，条理优先于完备。每轮直接复写当前态，不留版本痕迹。



## 二、当前轮次策略

（暂无进行中的轮次。新任务先写入本节，完成后归档到第三节。）

## 三、项目综合算法实现说明

### 3.1 技术栈

| 项 | 选择 | 说明 |
| --- | --- | --- |
| 构建 | Vite 8 | 产物为纯静态站点，`base: "./"`，可直接静态托管 |
| 语言 | TypeScript 7 | `strict` 全开，`noUnusedLocals/Parameters` 开启 |
| 框架 | 无（vanilla） | 渲染层用原生 DOM，不受框架约束 |
| 包管理 | pnpm | 锁文件 `pnpm-lock.yaml` 入库 |
| 测试 | vitest（规则层） + playwright-core（UI 流程） | 规则纯函数用单测；界面用真实 Edge 驱动 |

### 3.2 目录结构

```
D:/bocchi
├─ index.html          页面入口，含 <div id="app">
├─ launcher.html       桌面启动器页面（开场头像与制作人、BOCCHI / 版本 / GitHub / 联机·本地·教学三个入口）
├─ package.json        依赖与脚本（main 指向 desktop/main.cjs）
├─ desktop/            Electron 主进程、预载桥与 TCP MQTT 客户端
├─ android/            Capacitor 安卓工程（Gradle、MainActivity、资源与打包配置）
├─ capacitor.config.json Capacitor 应用配置（appId / webDir / androidScheme）
├─ electron-builder.yml 打包配置（当前改用 scripts/package-portable.mjs）
├─ pnpm-workspace.yaml  pnpm 12 的 onlyBuiltDependencies 配置
├─ tsconfig.json       TS 配置（include: src, vite.config.ts）
├─ vite.config.ts      Vite 配置（base "./"，端口 5173）
├─ .gitignore          忽略 node_modules / dist / docs / 素材 audio / *.m4a / 截图 / .tmp / .tools
├─ .github/workflows/
│  └─ deploy.yml       推送 main 自动构建 + 发布 GitHub Pages（失败自动开 issue 取证）
├─ scripts/
│  ├─ ui-check.mjs     playwright-core 驱动 Edge 跑全流程（机器人先手 / 人类先手 / 结束再来 / 即时制 / 音效与缩放 / 铁路逐格；含虚线位移、规则弹窗、黄点、工兵断言、README 渲染、WebAudio 采样、即时制提示归属 / 退出 / 点击取消、开始卡 3:4、回合制同格取消、即时制火力 / 毒气范围与朝向浮层）
│  ├─ visual-r10.mjs   R10 视觉取证（火力斜线/毒气阴影/保护底色/大本营外框/黄点）并截图
│  ├─ audio-probe.mjs  音频取证（destination 前插 AnalyserNode 取 RMS、大小文件对照、虚线位移）
│  ├─ serve-dist.mjs   把 dist/ 当静态站跑（免 Host 校验、支持 Range，配 cloudflared 隧道用）
│  ├─ cdn-check.mjs    用无头浏览器打开任意 URL，检查棋盘是否渲染
│  ├─ make-single-file.mjs  把 docs/ 产物合并成自包含 docs/play.html
│  ├─ extract-mc-sounds.mjs 按 Minecraft 资产表解出 ogg 音效素材
│  ├─ audio-check.mjs  钩 play() 验证音效触发
│  ├─ mute-check.mjs   钩 Audio 实例验证音量/循环/静音
│  ├─ file-play-check.mjs 验证 file:// 打开 docs/play.html
│  ├─ sfx-check.mjs    验证建要塞/换回合/建炮兵各自播放哪个音效
│  ├─ make-ambient.mjs 合成环境音（风声）
│  ├─ make-music.mjs   配乐动态压缩 + 响度归一
│  ├─ make-sfx.mjs     个别音效重制（换素材 + 增益）
│  ├─ online-check.mjs 网页端双页联机冒烟
│  ├─ package-portable.mjs 便携版打包（Electron 运行时 + dist → zip，写入 BOCCHI.exe 图标）
│  ├─ make-ico.mjs     从 512 PNG 生成单条 PNG 压缩 ICO（BOCCHI.exe 图标）
│  └─ legacy-instant-bot.ts 旧即时制机器人归档（R30 胜率对照用，不参与构建）
├─ docs/               构建产物（含 play.html 与 audio/，已 gitignore）
├─ public/audio/       生产音频：sfx/*.mp3、ambient/open_air.mp3、music/*.mp3（四首配乐，v0.4 优先）
├─ public/launcher/    启动器素材：背景图、开场头像、图标源图、icon.png 与 icon.ico
├─ audio/              素材库（Minecraft 解包结果，已 gitignore）
├─ src/
│  ├─ main.ts          应用入口：取 #app，装配回合制 / 即时制状态与界面，并接入联机会话
│  ├─ version.ts       版本号与仓库地址（启动器、标题页共用）
│  ├─ launcher/        桌面启动器脚本与样式（视差、开场、Jingle、BGM 渐弱）
│  ├─ online/          联机：MQTT/桌面传输、协议、会话、快照、大厅、聊天与样式
│  │  ├─ mqtt.ts       浏览器 MQTT（WebSocket）客户端
│  │  ├─ transport.ts  传输适配层（桌面 IPC 优先，网页 WSS 回退）
│  │  ├─ protocol.ts   信封、房间、玩家、命令与事件类型
│  │  ├─ session.ts    联机会话：连接、房间、观战、密码、移除、聊天、红点转发
│  │  ├─ snapshot.ts   即时制状态快照序列化 / 应用（Piece 引用换坐标）
│  │  ├─ lobby.ts      联机大厅 UI（玩家/房间列表、创建、密码、房间管理）
│  │  ├─ chat.ts       对局聊天浮窗（可拖动、可收起）
│  │  └─ online.css    联机大厅/房间/聊天/教学模式样式
│  ├─ style.css        全局样式（棋盘、棋子、候选栏、高亮）
│  ├─ vite-env.d.ts    /// <reference types="vite/client" />
│  ├─ audio/
│  │  ├─ engine.ts     音频引擎：解锁、音效、环境音、音乐母线（attachMusic）
│  │  └─ music.ts      音乐播放器：四首 mp3、按列表顺序播放、进度/音量、fadeTo 渐弱、sessionStorage 跨页续播
│  ├─ game/
│  │  ├─ types.ts      Player / PieceType / Piece / Cell / Board / Coord
│  │  ├─ board.ts      棋盘尺寸、坐标工具、初始大本营、铁路归属
│  │  ├─ supply.ts     补给范围（BFS）与补给链路（节点连线）
│  │  ├─ rules.ts      接壤判定、单位可落格、铁路可铺判定、要塞保护
│  │  ├─ effects.ts    炮击/爆炸/展开/毒气蔓延与补给同步/胜负
│  │  ├─ rules.test.ts 规则层单测
│  │  └─ game.ts       回合制游戏状态与点击处理（铁路逐格立即铺设）
│  ├─ instant/
│  │  ├─ engine.ts    即时制引擎：AP、建造 / 移动 / 毒气计时、暂停队列、补给冷却、单位上限
│  │  ├─ bot/          即时制机器人（R30 分层实时 AI，对外只暴露 stepInstantBot）
│  │  ├─ index.ts   调度：300ms 节流 + 计划复用 + 反射优先 + 提示消息归属保护
│  │  │  ├─ world.ts   世界快照（按格下标索引，各层共享，不再碰引擎对象）
│  │  │  ├─ influence.ts 铁路代价 / 补给代价 / 火力覆盖 / 火力威胁 / 毒气到达 场
│  │  ├─ legal.ts   合法动作枚举 + 执行 + 中文描述（不建屏障、工兵升级需可拆目标）
│  │  │  ├─ killTime.ts 四类击杀方案耗时（爆炸 / 要塞展开 / 炮兵 / 毒气）
│  │  │  ├─ evaluate.ts 局面打分（击杀竞速 + 子力 + 大本营控制 + 威胁）
│  │  │  ├─ simulate.ts 可克隆前向模型（规则复用 src/game 纯函数，带 RuleCache 缓存）
│  │  │  ├─ route.ts   铁路高速路与攻城路线（把推进拆成可执行格子序列）
│  │  ├─ portfolio.ts 组合贪心搜索（静态粗排 + 脚本推演评估 + 铁路硬门槛）
│  │  │  ├─ planner.ts 战略目标（保命 / 防守 / 推进 / 骚扰 / 巩固）
│  │  │  ├─ opponent.ts 对手建模 + 推演脚本 + 可建格扫描
│  │  │  └─ reflex.ts  反射层 R1–R7（每帧最多 2 个动作）
│  │  ├─ ui.ts        即时制界面：AP 条、暂停 / 退出、调色板、进度 / 冷却条、迷雾、缩放
│  │  └─ instant.test.ts 即时制引擎单测
│  ├─ ai/
│  │  ├─ moves.ts      机器人候选枚举 / 推演执行 / 点击序列展开（15 种机制）
│  │  ├─ evaluate.ts   局面打分（子力、补给、推进、毒气、火力区、大本营）
│  │  ├─ bot.ts        1 层贪心选择 + 未用机制覆盖奖励
│  │  ├─ rank.ts       廉价着法排序（几何 / 毒气方向 / 攻击收益）
│  │  ├─ threats.ts    大本营威胁统计（爆炸 / 炮击 / 展开 / 毒气）
│  │  ├─ plan.ts       进攻计划评分（向敌方大本营施压的进度）
│  │  ├─ search.ts     整回合计划迭代加深 + 时间预算 + 长程推演
│  │  ├─ botWorker.ts  后台搜索 Worker（预演结束回合后的局面）
│  │  ├─ bot.test.ts   机制覆盖 / 点击等价 / 自战冒烟单测
│  │  ├─ behavior.test.ts 根候选排序 / 毒气转向 / 开炮行为回归
│  │  └─ search.test.ts 搜索合法性 / 时间预算 / 确定性单测
│  ├─ tutorial/
│  │  ├─ lesson.ts    教学模式控制器：步骤提示、目标校验、2D 格子 / 3D 格子与按钮高亮（不代替玩家操作）
│  │  └─ campaign.ts  80 步教学战役：真实操作推进、蓝方固定回合脚本、最终实战胜利
│  └─ ui/
│     ├─ icons.ts      全部棋子的 SVG 矢量图标
│     ├─ confirm.ts    自定义确认框（重启对局等，返回 Promise<boolean>）
│     ├─ loader.ts     全屏加载层（启动器背景 + 进度文案，进入对局时遮住空棋盘）
│     ├─ markdown.ts   极简 Markdown → DOM（标题/列表/引用/粗体/粗斜体/斜体/链接/行内代码，全走 textContent）
│     └─ render.ts     DOM 渲染（可缩放棋盘 + 补给链路 SVG + 候选栏 + 侧栏 + 规则弹窗）
├─ rules.md            规则书（按轮次维护）
└─ agent.md            本手册
```

### 3.3 常用命令

- `pnpm dev`：开发服务器（http://127.0.0.1:5173）
- `pnpm build`：`tsc --noEmit` 类型检查 + 打包到 `dist/`
- `pnpm test`：全部单测（回合制规则、AI 搜索、行为回归、即时制引擎）
- `pnpm ui-check`：用真实浏览器跑六场景全流程（需先起 dev server；人机对局可用 `?first=bot|human` 固定抽签、`?botms=0` 关掉机器人点击延迟）
- 对局前卡片可选玩法（回合制 / 即时制）；回合制思考时间 1/3/5 秒，即时制对局内用 < / 暂停 / > 调整速度（0.3/0.6/1.0 点/秒）；棋盘行数 5~20、战争迷雾两种玩法都可选。设置存在 `match`，不走 URL 参数；`?botms` 只控制回合制机器人点击延迟（默认 500ms）。
- `pnpm preview`：预览构建产物
- `pnpm ambient`：重新合成环境音 `public/audio/ambient/open_air.mp3`
- `pnpm music`：重做旧版配乐动态压缩 `public/audio/music/theme.ogg`（R29 起播放器改播三首 mp3，不再引用 theme.ogg；需根目录有源曲 `*.m4a`）
- `pnpm sfx`：重制个别音效（目前是要塞/炮兵/换回合三个，换素材后补增益）
- `node scripts/sfx-check.mjs`：验证这三类动作在浏览器里播放的是哪个音效文件
- `pnpm build:docs`：打包到 `docs/`（供 CDN 直链或下载）
- `node scripts/make-single-file.mjs`：由 `docs/` 生成自包含单文件 `docs/play.html`（音频在 `docs/audio/`）
- `node scripts/cdn-check.mjs <URL>`：无头浏览器打开任意地址，报告棋盘格数/候选栏数/报错
- `node scripts/audio-check.mjs`：验证点击/落子触发对应音效（需先 `pnpm preview`）
- `node scripts/mute-check.mjs`：验证配乐/环境音音量、循环与静音行为
- `node scripts/file-play-check.mjs`：验证 `file://` 打开 `docs/play.html` 可玩且有声音
- `pnpm exec cap sync android`：构建后把 `dist/` 同步到 `android/app/src/main/assets/public`
- `cd android && ./gradlew.bat assembleDebug`：构建安卓调试 APK；需设置 `JAVA_HOME`（JDK 21）与 `ANDROID_HOME`，产物 `android/app/build/outputs/apk/debug/app-debug.apk`。本机工具链在 `.tmp/android-toolchain/`，`android/local.properties` 指向该 SDK。

- `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`：安装到已连接且开启 USB 调试的安卓设备；先用 `adb devices` 确认设备在线。debug APK 使用调试签名，可直接安装；正式分发需另配 release keystore。
- `android/app/src/main/assets/` 是 `cap sync` 生成物，已加入 `.gitignore`；clone 后先 `pnpm build && pnpm exec cap sync android` 再构建。

### 3.4 启动链路

`index.html` → `<script type="module" src="/src/main.ts">` → `main.ts` 取 `#app` → `createGame()` 建局面、建立 `match`（首帧为 `draw` 抽签阶段）→ `mountGame()` 搭界面 → `render(state, match)` 画棋盘与抽签遮罩。点「抽签」后 `startMatch()` 才真正开始对局；找不到 `#app` 直接抛错，避免静默失败。

### 3.5 规则层实现（R1 基础 + R3 全量 + 后续各轮扩展）

**数据结构**（`src/game/types.ts`）
```
Cell  { railway: boolean; piece: Piece | null; gas: Player | null,
        gasSource?, gasOrder?, gasStopped? }
Piece { type: "infantry" | "sapper" | "barrier" | "fortress" | "artillery" | "poison",
        owner: Player | null, hp: number, serial?, orientation?, facing?,
        expanded?, gasCells?: Coord[], gasPath?: Coord[], gasBlocked?, gasActive?, gasTurnReady?,
        upgradedAtTurn? }
Board = Cell[][]，行列由 configureBoard(rows) 动态设置（rows 5~20，cols=max(8,round(rows*1.6))）
GameState { board, boardRows, currentPlayer, turnUsed, demolitionUsed, firedArtillery, movedArtillery,
            deployedArtillery, turnedArtillery, outOfSupplyArtillery, resupplyLockedArtillery,
            selectedPiece, railsUsedThisTurn, menu, aiming, moving, placingAt,
            placingType, turning, demolish, message, buildNotice?, winner, serials, hasPlaced, turnNumber, historyTurnStart, history, events }
```
- 屏障 `owner = null`（双方共用）；`gas` 是地形层，可与棋子同格共存。
- `serial`：每方要塞按建造顺序从 1 累加（显示编号 + 要塞互保比较大小）。
- 工兵与步兵同属「步兵系」（`isInfantryLike`），接壤建造、铁路延伸、胜负判定都按同一套处理。
- `history` / `historyTurnStart`：每步操作前压入状态快照，悔棋 = 弹出恢复（保留 history 数组本身，才能连续悔）；`startTurn` 把 `historyTurnStart` 设为当前栈顶，`undo` 只允许在本回合内回退，因此本回合内不限次数、不能跨回合。
- `hasPlaced`（R10）：双方是否做过任何实质操作，由 `markPlaced` 在 `useAction()` / 铁路铺设 / `confirmDemolition()` 三处置真；R11 起补给链路改为恒定流动，该字段只作历史标记与测试断言，不再控制动画。

**初始局面** `createInitialBoard`：大本营竖排，由 `configureBoard(rows)` 计算 `baseSpan = min(4, max(3, floor(rows/2)))`；两端是中立屏障、中间是己方步兵。标准 10 行时红方 col1 / rows 1..4、蓝方 col16 / rows 7..10，`baseInfantryCells` 各两格；5~7 行时大本营缩成 3 格、只剩一个步兵格。

**补给系统**（`src/game/supply.ts`，R7 新增）
- 种子：大本营两格上的己方步兵系单位。
- 可传导（`canConductSupply`）：己方步兵 / 工兵 / 要塞 / 铁路（空铁路即共有铁路也算）。
- 传导方式：BFS 逐层外扩——每个「已补给且可传导」的单位把自身 + 8 邻域写入已照亮集合（`Set<string>`，键 `coordKey = "row,col"`），再把邻域内可传导单位入队，直到队列空。敌方单位 / 要塞 / 铁路都不阻断。
- 门禁：`canPlacePiece`、要塞保护、要塞展开、开炮、毒气蔓延与同步、棋子行动菜单都先查 `isSupplied`。
- 铁路铺设（`canRailAt`）逐格判定：必须已补给、无铁路/毒气、格上为空或己方步兵系；可铺在自己步兵格上，落格立即导通新补给。

**补给链路**（`computeSupplyLinks(board)`，R8）
- 节点：某方「已补给 且 可传导」的格——己方步兵 / 工兵 / 要塞格，以及己方或共有的铁路格。
- 边：两个节点在 8 邻域内就连一条线；端点用 `coordKey` 排序、只保留 `from` 偏上/偏左的一侧，保证同一对节点只出一条。
- 双方各算一遍，所以共有铁路段两方都会画出自己的颜色。
- 支线：已补给但不可传导的己方单位（炮兵 / 毒气发生器）从最近的传导节点拉一条 `feed` 线；遍历时显式跳过 `barrier`。玩家建造的屏障在 `placePiece` 里固定 `owner = null`，旧存档由 `normalizeBarrierOwners` 归一，因此屏障既不会被染色，也不会出现在任何一方的补给链路里。

**回合状态机**（`src/game/game.ts`）
- 一轮动作集合：建造 / 爆炸 / 展开 / 开炮 / 转向 / 沿铁路移动 / 升级为工兵 / 工兵拆除，只能选一个；做完不自动换手，必须点「进入下一回合」。
- 工兵拆除是唯一「不占本回合行动」的动作：用独立的 `demolitionUsed` 标记，拆完仍可建造或开炮。
- `settle(state)`：双方 `syncGasSupply` + `applyAllGasEffects` + `refreshVictory`；R28 起同时调 `syncArtillerySupply` 刷新炮兵补给状态，所有改动棋盘的动作末尾都调用。
- `endTurn`：清 `buildNotice`、`pushHistory`、`emit("endturn")`、`startTurn` 换手；铁路已在点击时逐格落成，不再有待结算计划。`startTurn` 清空回合状态并重置 `railsUsedThisTurn = 0`、`turnNumber++`、`historyTurnStart = history.length`，先 `decayGasForPlayer` 再 `spreadGasForPlayer`。
- `handleCellClick` 顺序：胜负已定→返回；`placingType`/`turning` 等朝向→返回；`demolish` 点选（同类上限 2 格，重复点取消）；`aiming` 选目标；`moving` 选落点；`selectedPiece` 建造 / 铁路点选；否则点棋子开菜单（先判补给，未补给提示「该单位脱离补给，没有行动能力」）。
- `availableOptions`：步兵→爆炸 + 升级为工兵；工兵→混拆（铁路 / 屏障合计 2 格，仅 `!demolitionUsed`）+ 升级后的下一己方回合起可免费爆炸；要塞→展开（`!expanded`）；炮兵→开炮（每门每回合 1 次、未被毒气瘫痪、未移动、非刚部署、未转向、未因重连补给锁定）/ 转向 / 沿铁路移动（`!turnUsed`、未开炮、未转向、有目标）；毒气→转向（`gasTurnReady`）。开炮、工兵拆除、工兵爆炸不占本回合行动，其余动作要求 `!turnUsed`。

**即时制引擎**（`src/instant/engine.ts`，R28）
- `InstantState` 与 `GameState` 完全分开：`board/rows/fog/humanSide/botSide/tier/apRate/ap/botAp/time/paused/winner/queue/jobs/moves/clocks/events/message/selected/mode/placeChoice/...`；双方各有独立 AP 池，`tick` 每 100ms 推进时间与 AP、`syncSupplyClocks`、建造 / 移动 / 毒气，最后判胜负。
- 建造与动作进入 `jobs`（耗时）或 `moves`（铁路移动每 0.5 秒一格）；完成时校验目标是否仍有效，失败按 `cost` 退还 AP。`payAndRun` 是统一入口：暂停时只入队并预扣 AP，恢复后按入队顺序执行，队列无上限。
- `unitLimitReached` 同时统计棋盘、建造中 jobs 与暂停队列里的 `choice`；每方最多 3 炮兵、3 毒气，`placeAt` / `placeableCells` 与 UI 调色板都走同一判定。
- `PieceClock { readyAt, builtAt, nextGasAt, gasTurnAt, supplied }`；`syncSupplyClocks` 在每帧 `tick` 与 `afterBoardChange` 调用，失补给→重连时炮兵 / 工兵重设 5 秒、毒气与转向重设 3 秒。升级、爆炸、要塞展开、转向、移动都补 `isSuppliedAt` 门槛。

**建造判定** `canPlacePiece`（顺序短路）
1. 越界 / 已有棋子 / 有毒气 → 否；
2. 不在己方补给范围 → 否；
3. 铁路格只允许步兵 / 炮兵；
4. 炮兵、毒气发生器各自上限 3（`MAX_ARTILLERY` / `MAX_POISON`）；
5. 通路 A：邻接己方步兵系，且 `isDiagonalBlocked` 不成立（四正交相邻两向都有屏障 → 夹住的斜角封锁）；
6. 通路 B：要塞通行，仅限步兵——目标格与己方要塞四邻相邻，且该要塞四邻站着己方步兵；
7. 通路 C：铁路延线，仅限步兵 / 工兵 / 炮兵——己方（含共有）铁路上的己方步兵系，沿同一连通铁路 `collectRailNetwork` 能到的空格。

**铁路** `canRailAt`：逐格判定——格在界内、无铁路、无毒气、格上为空或己方步兵系、且该格已补给；可铺在自己步兵格上且单位保留。每回合最多 3 格、不占行动，落格立即导通补给。`railwayOwner` / `isOwnRailway`：空铁路双方共有，被占领时归占领方。

**炮兵 / 要塞**
- `artilleryZoneCells`：沿开口方向**第 1 格起算**的 3 宽 × 3 深，两个开口各一份。
- `isProtectedFromArtillery`：己方要塞 8 邻保护；要塞本身必须在补给里；要塞对要塞时保护者 `serial` 必须**大于**目标（后建挡先建）。
- `fireAt`：`hp - 1`，≤0 移除；`artilleryTargets` 过滤被保护与空格。

**爆炸 / 展开 / 毒气**
- `bombAt`：自身 + 上下左右清棋子，并把途经格 `railway` 置 false（连铁路一起毁）。
- `expandFortressAt`：清 8 邻域棋子（含己方、含铁路上的步兵，铁路本身保留），`expanded = true`，四方向「非铁路、无棋子、无毒气」的空位生成 `barrier(null)`。
- `spreadGasOnce`（R16）：以 `gasPath` 的最后一格为起点沿 `facing` 前进 1 格；出界或撞要塞 → 立即 `gasBlocked`；第 5 格写入后也立即 `gasBlocked`（这样下一个己方回合的 `startTurn` 能先把 `gasTurnReady` 置真）。每前进一格同时 push 进 `gasCells`（该发生器生成过的全部毒气，含旧方向）与 `gasPath`（当前方向路径），并 `applyGasOnCell`（步兵系立即移除，炮兵/发生器之后由 `isParalyzedByGas` 判定丧失行动力）。
- `spreadGasForPlayer`：只处理「在补给内 + 自身格无毒气 + 未 blocked」的发生器，按 `gasPath.length` 判断当前方向是否满 5 格。
- `syncGasSupply`：失去补给 → `dissolveGasOf` 清掉该发生器所有毒气（含旧方向）、`gasActive = false`；被毒气瘫痪 → `markGasCloudStopped` 把旧毒气标成停止、`gasActive = false`，之后每己方回合由 `decayGasForPlayer` 消散 1 格；重新有补给且 `!gasActive` → 只置 `gasActive = true`，不立刻蔓延，下一个 `startTurn` 才继续。
- 发生器转向（R16 起，R20 补逐格消散）：`chooseOrientation` 不再调用 `dissolveGasOf`；先把旧毒气 `markGasCloudStopped`，再清空 `gasPath`、复位 `gasBlocked/gasTurnReady = false`、保持 `gasActive = true`（防止随后 `settle → syncGasSupply` 按新方向白送一格）。旧毒气保留在盘面并之后每己方回合从最先生成格消散 1 格，不占新方向的 5 格预算；发生器被移除或失去补给时仍由 `dissolveGasOf` 立刻清掉它生成的全部毒气。

**炮兵开炮与移动**（R12 起，R20 收紧）
- 状态：`GameState.firedArtillery: string[]`（本回合已开炮的炮兵格 `coordKey`）与 `movedArtillery: string[]`（本回合已沿铁路移动过的炮兵落点），开局与每次 `startTurn` 都清空，随快照进悔棋栈。
- 开炮：`handleCellClick` 命中分支执行 `fireAt` 后把炮位压入 `firedArtillery`，用 `markPlaced` 而不是 `useAction`（`turnUsed` 保持 false）；提示「炮击命中！（开炮不占本回合行动）」。
- 移动：落点压入 `movedArtillery` 并照旧 `useAction`，因此「移动当回合不能炮击」的原限制保留。
- `availableOptions` 炮兵分支：`fire` 要求「未开炮 + 未移动 + 非刚部署 + 未转向 + 未因重连补给锁定」；`turn` 要求 `!turnUsed`；`move` 要求 `!turnUsed`、未开炮、未转向、有目标且炮兵**自身站在己方连通铁路上**；`turnUsed` 且菜单在本格（刚移动完）时仍可免费调炮口。
- 黄点 `readyActionCells`：不再因 `turnUsed` 整体返回空；炮兵按「未开炮 + 未移动 + 非刚部署 + 未转向 + 未锁定 + 火力区有目标」独立判定，其余单位仍要求 `!turnUsed`。
- 补给状态同步（R24）：`syncArtillerySupply(state)` 在每次 `settle` 和 `startTurn` 都跑；断补给时把炮位记进 `outOfSupplyArtillery`，恢复时移出并压入 `resupplyLockedArtillery`（当回合不能开炮，下回合才解）。只清掉「棋盘上已经没有炮兵」的坐标，对手的记录留到他的回合再判。

**炮兵射击受阻（R13）**
- `artilleryZoneCells(board, coord, orientation)` 逐开口判定：该方向正前方一格（距离 1 的中央格）有 `barrier` 时，这一侧的 3×3 整块不生成；另一开口不受影响。
- 因为 `artilleryTargets`、渲染 `fireZoneCells`、黄点 `readyActionCells` 全部走这一个函数，火力区斜线、可选目标、「开炮」按钮、黄点会自动一起失效/恢复，没有第二处需要同步。
- 屏障是中立棋子，归属不影响判定；屏障被炮击（1 血）、爆炸或工兵拆除移除后，同一回合立即恢复攻击。

**毒气时序与转向门槛**（R11）
- 建成当回合不蔓延：放置分支设完 `facing` 后立即 `gasActive = true`，让 `settle → syncGasSupply` 认为「已处于蔓延状态」，不再触发「首次激活白送一格」。真正推进毒气的唯一位置是 `startTurn` 里的 `spreadGasForPlayer`，所以第一格要等到下一个己方回合。
- 转向门槛：`Piece.gasTurnReady`（R11）表示「上一回合已经停住，本回合允许转向」。`startTurn` 在推进毒气之前先扫己方发生器，`gasBlocked` 已为真 → `gasTurnReady = true`；因此「本回合刚撞要塞 / 刚满 5 格 / 刚出界」只置 `gasBlocked`，要到下一个己方回合才放开转向。`availableOptions` 与 `readyActionCells` 的毒气分支都只看 `gasTurnReady`。
- 转向成功后（R16 保留旧毒气，R20 加逐格消散）：**不调用 `dissolveGasOf`**，先用 `markGasCloudStopped` 把旧毒气标成「停止」，保留 `gasCells` 与盘面；只清空 `gasPath`，再 `gasBlocked = false`、`gasTurnReady = false`、`gasActive = true`（复位的 `gasActive` 防止 settle 按新方向白送一格）。旧毒气之后每己方回合由 `decayGasForPlayer` 从最先生成格消散 1 格。

**工兵**（R7 新增）
- 步兵菜单「升级为工兵」→ 换成 `makePiece("sapper")`，占本回合行动。
- 拆除：一次可在 `sapperRailTargets`（自身 + 8 邻域的铁路）与 `sapperBarrierTargets`（8 邻域屏障）中混选，**合计最多 2 格**。`confirmDemolition` 对每格同时清 `railway` 与屏障；置 `demolitionUsed = true`，不置 `turnUsed`。可拆敌方的屏障与铁路。
- 爆炸：`availableOptions` 只在 `upgradedAtTurn !== undefined && turnNumber > upgradedAtTurn` 时给 `bomb`；`chooseAction` 对工兵爆炸不调用 `useAction`，所以升级后的下一个己方回合起随时可爆。

**补给链路**（R8 起，R9 扩展支线）`src/game/supply.ts`
- 先对双方各算一次 `computeSupplyCells`；再算 `conductorDepths`：从大本营步兵出发、只在「可传导格」里做 8 邻域 BFS，得到每格离补给源的步数。
- 主干链路 `kind: "supply"`：两个可传导格 8 邻接即一条边，`pairKey` 去重保证同一对只画一次；方向由 `orientLink` 按 `conductorDepths` 决定（近 → 远），同层时按坐标定序，保证每次渲染方向稳定。
- 分支链路 `kind: "feed"`（R10 修订）：遍历补给范围内的己方棋子，凡「自己不传导」的（炮兵、毒气发生器），只在 8 邻域里挑**离大本营最近**的那一个可传导格（`conductorDepths` 最小，同深度按 `coordKey` 定序），连一条「传导格 → 该单位」；一个单位只有一条淡色支线，指明是谁在给它补给。

**胜负** `checkVictory`：遍历 `baseInfantryCells(owner)`；某方这些格全部没有己方步兵系棋子 → 对方获胜（重建的也算存在）。

**人机对决**（R14，`src/ai/` + `src/main.ts`）
- 引擎不感知「人还是机器人」：机器人的每一步最终都翻译成与界面点击完全相同的引擎调用序列（`selectPiece` → `handleCellClick` → `chooseAction` / `chooseOrientation` / `confirmDemolition` / `endTurn`），规则不会被绕开，也不存在第二套逻辑。
- 对局状态在 `main.ts` 的 `match`：`phase: "draw" | "playing" | "over"`、`mode: "bot" | "local"`、`humanSide`、`botSide`、`locked`（机器人回合锁住人类输入）、`botThinking`、`cursor`（红点位置）、`thinkMs`（1000/3000/5000，即 1/3/5 秒档）、`boardRows`、`fog`。人机模式抽签决定先后手；本地模式红方先手、双方轮流；棋局结束切 `over` 显示「再来一局」；重开时 `runToken += 1` 让仍在跑的机器人协程自行退出。
- 候选枚举 `enumerateCandidates`：`!turnUsed` 时枚举 5 种棋子建造（炮兵 2 朝向、毒气 8 方向，每种最多 14 个落点，**先按离敌方大本营的距离排序再截断**）与铁路 1~3 格计划（最多 8 个起点，同样先按距离排序）；随后遍历己方棋子，用 `availableOptions` + `artilleryTargets` / `artilleryMoveTargets` / `sapperRailTargets` / `sapperBarrierTargets` 展开行动（毒气转向枚举 8 方向）；最后永远追加 `endTurn`。候选只包含「合法且真的能执行」的操作，不在机器人层复写规则。搜索用的 `enumerateForSearch` 还会按棋子类型进一步截断落点。
- 一层贪心 `chooseBotMove`：对每个候选在深拷贝上执行后 `scoreState` 打分，取最高；`mechanicOf` 把候选归到 15 种机制（6 建造 + 9 行动），本局没用过的机制 +60（单测契约要求），`endTurn` −2，同分取先出现者。它现在只用于 `depth <= 1` 与搜索超时兜底；正式决策是 3.14 的整回合搜索。
- 回合执行 `runBotTurn`：每回合只规划一次（`chooseBotTurnPlan`，或优先取后台 Worker 的缓存计划），把整回合的 `BotMove` 队列展开成 `clicksForMove`，每步先把红点移到目标元素，按 `BOT_CLICK_DELAY`（R20 默认 500ms，`?botms=0` 关闭）等待，再调用引擎并重绘；单回合最多 80 步。后台 Worker 在人类回合预演「结束回合后」的局面（`positionKey` 校验），人类悔棋/重开时作废。
- 验证：`bot.test.ts` 21 个用例（15 种机制覆盖、`applyBotMove` 与 `clicksForMove` 重放逐字段相等、20 步自战）；`search.test.ts` 8 个、`behavior.test.ts` 4 个、`tactics.test.ts` 2 个；`scripts/ui-check.mjs` 覆盖对局前设置、机器人先手、人类先手（悔棋/导出/导入/朝向浮层/按钮配色）、本地双人+迷雾+工兵、默认延迟。

**搜索与进攻计划（R15 历史，现行实现见 3.14）**
- R15 的「2~5 步深度 / 1800ms / 根束宽 5」已被 R20 的时间预算搜索替换，具体历史见 3.11 版本表；当前行为以 3.14 为准。

**R16 新增机制**（毒气保留、部署取消、炮兵移动、本地双人、补给动画；R20 已修正处见下文）
- 毒气路径与存留：`Piece.gasCells` 记录该发生器生成过的全部毒气格（含转向前的旧方向），用于失去补给/移除时统一清理；`Piece.gasPath` 只记录**当前方向**已蔓延的路径，决定 5 格预算与预览。`spreadGasOnce` 以 `gasPath` 末格为起点前进，第 5 格写入后立即 `gasBlocked`；`gasPathCells` 只按 `gasPath` 画剩余预定格。转向时保留 `gasCells` 与盘面，只清 `gasPath`、复位 `gasBlocked/gasTurnReady` 并保持 `gasActive`。
- 炮兵铁路移动（R20 收紧）：`artilleryMoveTargets(state, from)` **要求炮兵自身站在己方连通铁路上**，从该格 `collectRailNetwork(..., true)` 找出同网络、非起点、无棋子且无毒气的铁路格；不再支持「紧邻铁路」起算。可跨己方单位，敌方单位、敌方铁路与毒气阻断。`handleCellClick` 移动落点压入 `movedArtillery` 并 `useAction`；`availableOptions` 的 `move` 还要求未开炮、未转向，`fire` 要求未移动、非刚部署、未转向、未锁定。
- 刚部署炮兵：`GameState.deployedArtillery: string[]`，放置时压入 `coordKey`，`startTurn` 清空；`availableOptions` 与 `readyActionCells` 的 `fire` 都排除它，保证新炮兵下一己方回合才能开炮。
- 部署取消：`selectPiece` 再次选择同一候选会清空 `selectedPiece` 并提示取消；`handleCellClick` 在非铁路部署状态下点到己方棋子，会先退出部署再打开该棋子的行动菜单（铁路部署不触发，因为铁路可铺在己方步兵上）。
- 本地双人：`MatchView.mode: "bot" | "local"`，抽签卡顶部两个模式按钮（`data-mode`）。本地模式不抽签、不跑机器人，`humanSide/botSide = null`、`locked = false`，红方先手；`maybeBotTurn/runBotTurn` 直接返回，`humanCanAct` 只看 playing/未锁/未结束；`.match-info` 显示「本地双人 / 当前：红方（先手）」，结束遮罩用「红方获胜」等，不显示「你赢了/机器人获胜」；再来一局回到抽签卡并保留模式、思考时间、棋盘大小和迷雾开关。
- 补给线动画：不再用 CSS `animation`，改由 `createSupplyLinks` 收集所有 `line` 后跑 `requestAnimationFrame`，每帧写内联 `stroke-dashoffset`（周期 0.28、速度约 0.42 格/秒，取模防回跳）；`svg.isConnected` 为假时停止循环，重绘后旧循环自然退出。这样不依赖 `prefers-reduced-motion`，任何系统设置下都流动。

### 3.6 渲染约定

- 棋盘 CSS Grid：行列数由 `state.board` 动态决定，`render()` 把 `--rows` / `--cols` 写到 `.board`；`--cell = min(calc((100dvh - 40px)/var(--rows)), calc((100vw - 360px)/var(--cols)), 68px) * var(--zoom)`，`html/body { overflow: hidden }`，棋盘行数 5~20（对局前滑块），列数 `max(8, round(rows*1.6))`。
- 棋盘缩放（R26）：`.board` 外套 `.board-viewport`（`width: calc(100vw - 350px)`、`height: calc(100dvh - 36px)`、`overflow:auto`、`touch-action:none`），棋盘 `margin:auto`。`--zoom` 范围 0.6~2.5；滚轮以指针为锚点、双指以中点为锚点，缩放后按棋盘新矩形比例调整 `scrollLeft/scrollTop` 保持锚点；双指后 350ms 吞掉合成 click。棋盘、补给 SVG、朝向浮层、迷雾与红点都随同一 `--zoom` 缩放。
- 棋子一律 SVG 矢量（`src/ui/icons.ts`，viewBox `0 0 100 100`）：步兵空心圆、工兵圆 + 铲子、屏障 X、要塞实心方块 + 居中编号、炮兵两条平行线（横竖同一图形，只换坐标）、毒气 V 形箭头按 `DIRECTION_ANGLE` 旋转（`up = 0` 时箭头朝上）、铁路横线 + 中点。棋盘与候选栏共用 `createPieceIcon` / `createPaletteIcon`，不再用字符。
- 铁路是地形：按上下左右四向是否也有铁路画 `.rail-seg.rail-{up,down,left,right}`；四周都没有铁路时补左右两段横轨，避免只剩一个点看不出是铁路；棋子叠在铁路之上，铁路格本身不设底色。
- 斜线阴影用两个伪元素分层（R10）：`.cell::before` 画炮兵火力区（45°）、`.cell::after` 画毒气（-45°），都 `inset:0; z-index:0; pointer-events:none`，这样能与 `.shield-*` 底色、`.hint`/`.target` 高亮叠加而不用写组合规则。
  - 火力：`.fire-red::before` 红斜线 `rgba(192,57,43,.45)`、`.fire-blue::before` 蓝斜线 `rgba(44,95,208,.45)`，双方各自的炮兵按自己的颜色标；某开口正前方有屏障时该侧整块不画（数据直接来自 `artilleryZoneCells`，R13）。
  - 毒气：`.zone-gas::after` 浅绿斜线 `.28`（还没冒出来的预定路径）、`.gas-filled::after` 深绿斜线 `.5` 且更密（已有毒气）；**不再有绿色底色填充**（R10 去掉 `.gas` 覆盖层）。
  - 要塞保护仍是淡底色（`.14`，无斜线），靠「有没有斜线 + 色度」与火力区区分。
  - 范围只在选中时显示（R11）：`selectedUnit(state)` 依次取 `state.menu.coord` / `state.aiming` / `state.turning.coord`（棋子必须属于当前玩家），`fireZoneCells` / `gasZoneCells` 只算这一个单位，返回 `ZoneView = { cells, player }`；平时棋盘没有任何斜线，点开菜单 / 瞄准 / 选方向时才出现。
- 补给链路：棋盘内插一层 SVG（`.supply-links`，`viewBox` 用动态的 `0 0 <cols> <rows>`，一格 = 1 用户单位，随格子缩放），每条链路一个 `<line>`，端点取格中心 `(col-0.5, row-0.5)`，两端各缩进 0.26 格，虚线只落在两枚棋子的空隙里、不戳进图标内部。
- 链路配色与动效（R10 重做配色，R16 改逐帧）：红 `rgba(192,57,43,.9)`、蓝 `rgba(44,95,208,.9)`，**明暗只区分主干 / 支线，不再区分敌我**（删掉 `.active`）。
  - 主干 `.supply-line`：0.09 格、透明度 0.95（R11 由 0.05 → 0.075 → 0.09，肉眼要能明显看出比支线粗）；支线 `.supply-line.feed`：0.026 格、透明度 0.3。
  - 容器仍带 `.animated` 类，但动画不再由 CSS 提供：`createSupplyLinks` 收集所有 `line`，用 `requestAnimationFrame` 每帧写内联 `stroke-dashoffset`，周期 0.28、速度约 0.42 格/秒，取模防回跳；`svg.isConnected` 为假时停止。
  - 原因：CSS `@keyframes` 受 `prefers-reduced-motion` 与浏览器帧调度影响，系统开启「减少动画」时会完全静止；R16 改 rAF 后任何设置下都持续流动，也不再需要 `prefers-reduced-motion` 规则。
- 层级：`.board { position: relative }` + SVG `z-index: 1` `pointer-events: none`——压在格子底纹之上、棋子图标（`z-index: 2`）之下，不挡点选。
- 高亮与状态：`.hint` 可放置、`.target` 炮击目标、`.picked` 已点选、`.piece.paralyzed` 被毒气瘫痪、`.piece.damaged` 要塞掉血（黑 X 线）、`.icon-serial` 要塞编号。
  - 脱离补给 `.piece.cutoff`（R10）：**双方都判**（`!supply[piece.owner].has(key)`），并用颜色区分阵营——红方灰红 `#b98d88`、蓝方灰蓝 `#8e9cc0`、中立灰 `#7d7a74`，不再用 `grayscale` 滤镜。
  - 大本营步兵 `.piece.base::before`：`isInfantryLike` 且坐标 ∈ `baseInfantryCells(owner)` 时加一圈 `2px solid currentColor` 圆角外框，颜色跟随自身阵营。
  - 可行动黄点 `.ready-dot`（R10，R11 收紧毒气条件，R12 放开炮兵，R20 补状态）：`readyActionCells` 只按 `state.winner` 早返回，不再整体看 `turnUsed`；炮兵按「未开过炮（`firedArtillery`）+ 未移动过（`movedArtillery`）+ 非刚部署（`deployedArtillery`）+ 未转向（`turnedArtillery`）+ 未因重连补给锁定（`resupplyLockedArtillery`）+ 火力区有目标」独立判定，其余单位仍要求 `!turnUsed`（毒气还要求 `gasTurnReady`），在格子右上角画 8px 黄点；行动后或换手后条件失效，点自动消失。
- 侧栏：`.palette` 候选栏、`.counts` 红蓝双方炮兵 / 毒气剩余、`.panel` 行动菜单 / 朝向浮层 / 拆除确认 / 回合按钮、`.message` 提示、`.winner` 胜负。回合按钮行依次是「下一回合 / 悔棋（人机模式不弹确认）/ 导出进度 / 查看规则 / ♪ 音乐 / 退出」，左侧只有红 / 蓝圆点（`.turn-dot.red|blue`）。即时制选中单位后不再有「取消选择」按钮，再点同一格取消（R33）。
- 「查看规则」弹窗（R10）：按钮在回合按钮行（导出进度右侧），内容直接 `import rulesText from "../../rules.md?raw"`（单一数据源，规则书改一次弹窗同步），由 `src/ui/markdown.ts` 的极简解析器转 DOM（标题 / 有序无序列表 / 引用 / 粗体 / 粗斜体 / 斜体 / 链接 / 行内代码，全部走 `textContent` 免疫注入）。`.rules-overlay` 固定全屏遮罩 + `.rules-card`（`max-height: 82dvh` 内部滚动），点 ×、点遮罩或按 Esc 关闭。
- 获胜时不再渲染 `.message` 小字，只留 `.winner`（R10）。
- 人机对局层（R14，R20 加设置，R28 加即时制）：`mountGame` 的 `render(state, match)` 额外画两层——`.match-info`（回合制：「你：红方（先手）」/「机器人：蓝方（后手）」/「机器人正在操作…」；即时制：「即时制 · 你：红方」/「机器人：蓝方」）与 `.match-overlay`。`draw` 阶段卡片为宽:高 3:4 的竖版（R33）：上方设置区依次是模式按钮（回合制 / 即时制）、思考时间三档（仅回合制）、棋盘大小滑块、战争迷雾开关、回合制载入进度、开始对局；下方 `.match-readme` 用 `?raw` 读取 `README.md` 渲染（R26 起 README 直接写完整网页 URL，渲染层只保留相对链接兜底）；卡片底部 `.match-footer` 左侧是「查看项目仓库→」+ GitHub logo（新标签打开仓库），右侧是版本号「V0.1 测试版」。`over` 阶段显示「你赢了！/ 机器人获胜」「再来一局」；遮罩每次重绘先移除再按当前阶段重建，避免叠层。
- 机器人回合给 `.app` 加 `.bot-turn`：`.board` / `.side` 设 `pointer-events: none`，候选栏与行动按钮加 `grayscale(1); opacity: .55`（灰化但保留机器人操作过程可见）。红点 `.bot-cursor` 用 `getBoundingClientRect` 相对 `.app` 定位到目标元素中心（格子用 `.cell[data-row][data-col]`，按钮用 `data-choice` / `data-action` / `data-orientation`），同时给目标元素加 `.bot-hover` 红框；位置来自 `match.cursor`，每次点击前更新，所以人类看到的顺序就是机器人真实点击顺序。迷雾人机模式下再加 `.fog-bot-turn`（R25）：不画红点、朝向浮层、行动菜单和临时高亮，候选栏不渲染 `.disabled`，并用 CSS 抵消 `.bot-turn` 的灰度，做到机器人操作全不可见。
- 对局前设置（R20，R25 改思考档，R28 加即时制）：模式按钮 `data-mode="turn|instant"`；回合制思考时间三段 `.seg-button`（`data-think` 1000/3000/5000，选中 `.active`），即时制不再显示行动点档位（R31 起移到对局内 < / 暂停 / >）；棋盘大小用 `.config-slider`（`data-board-rows`，min 5 / max 20 / step 1），`input` 时调 `handlers.onBoardRowsChange` 并更新「N 行 × M 列」标签，不整页重绘以免拖动掉焦点；战争迷雾用 checkbox（`data-fog`，两种玩法都显示）；「载入进度」按钮只在回合制显示并触发隐藏的 `.hidden-file`（accept json），选择后调 `handlers.onImport(file)` 并清空 value。`startMatch` / `backToDraw` / `importProgress` 都会保留或恢复 `mode / thinkMs / boardRows / fog / instantTier`。
- 模式切换（R16，R28 改版）：卡片顶部两个按钮 `data-mode="turn|instant"`，选中态加 `.active`；即时制隐藏思考时间、「时间越长…」提示与载入进度；两种模式都可选战争迷雾。切换只改 `match.mode` 并重绘抽签卡片，不开始对局。
- 渲染层只读 `GameState`，所有状态变更走 `game.ts` 导出函数，改完 `render(state)` 整盘重建（最大 20×32=640 格也无性能问题）。
- 战争迷雾（R20 起，R21 收紧，R28 扩到即时制）：回合制渲染里 `fogActive = match.fog`，`fogViewer = match.humanSide ?? state.currentPlayer`。`renderCell` 对 `!supply[fogViewer].has(key)` 且没有该玩家棋子的格加 `.fog` + `.fog-cover`，不画铁路 / 毒气 / 棋子并吞点击；己方断补给单位仍露所在格。`createSupplyLinks(state, viewer)` 只画 viewer 一方，敌方补给线隐藏。选铁路时，可建格叠 `.fog-range`（虚线），z-index 6 高于 `.fog-cover`；点到不可建格时棋盘顶部 `.fog-notice` 显示 `state.buildNotice`。阴影下不画 `.bot-cursor`、不追加 `.message`、不显示「机器人正在操作…」，音效仍由 `flushSounds` 播放。机器人回合时 `ghost = fogActive && match.locked`（R25），上述临时反馈、朝向浮层、行动菜单、拆除面板、候选栏 active/disabled 与回合按钮的铁路文案都不渲染。即时制在 `src/instant/ui.ts` 用自己的 `state.fog` 与玩家补给判定迷雾，机器人始终有完整信息。
- 朝向浮层（R20）：`renderOrientationOverlay` 把 `.orient-layer` 绝对定位在棋盘内，锚点取 `state.placingAt` 或 `state.turning.coord`；炮兵 4 个箭头（左右=横向、上下=纵向），毒气 8 方向箭头 + 中心取消；按钮按百分比定位，贴边时翻到反侧。迷雾人机机器人回合（ghost）不创建这层浮层。即时制放置炮兵 / 毒气复用同一浮层（R33）：锚点由 `InstantState.pendingPlace` 提供，点棋盘合法格只定锚点，点箭头才真正 `placeAt`。


### 3.7 后续轮次的实现约定

- 新规则先在 `rules.md` 落条文，再在第二节写策略，最后编码。
- 规则判定继续写成纯函数（输入局面 → 输出合法着法/结果），便于单测。
- 新增棋子/规则时优先扩展 `types.ts` 的 `PieceType` 与 `rules.ts` 的判定分支，避免把规则散落到渲染层。

### 3.8 已踩过的坑

- **OPS 编辑后 git 看不到改动（R19）**：`ops_edit_file` 在 Windows 上会保留原文件时间戳；若改动不改变文件大小（如 `18`→`60`），git 的 stat 缓存判定未修改，提交会漏掉。提交前用 `git diff --stat` 核对改动清单，必要时 `git update-index --cacheinfo` 强制刷新。

- **TS 7 下 CSS 副作用导入报 TS2882**：必须保留 `src/vite-env.d.ts` 中的 `/// <reference types="vite/client" />`，否则 `import "./style.css"` 无法通过类型检查。
- **管道会吞掉退出码**：验证构建要加 `set -o pipefail`，否则 `pnpm build | tail` 永远返回 0。
- **vite 首次启动会 re-optimize 依赖**：首屏可能空白，刷新一次即正常。
- **桌面坐标点击在缩放屏幕下不可靠**：验证界面交互改用 `scripts/ui-check.mjs`（playwright-core 驱动 Edge），不要依赖截图坐标点击。
- **favicon 404**：`index.html` 里放 `<link rel="icon" href="data:,">` 消掉噪音。
- **毒气误清全盘（R3）**：`applyGasOnCell` 一开始没判 `cell.gas` 就清步兵，导致每回合开始全盘步兵消失、胜负误判；此类「效果函数」必须先确认触发条件再改局面。
- **移动忘了消耗回合（R3）**：炮兵沿铁路移动的分支漏了 `useAction`，会让一回合动两次；新增动作分支时统一在成功路径调用 `useAction`。
- **vite preview 只监听 localhost**：`127.0.0.1:4173` 可能拒连（绑定到 `::1`），`ui-check.mjs` 用 `http://localhost:4173/`。
- **ui-check 的点击顺序要符合回合规则**：本回合已行动时点棋子不会出菜单，脚本必须先「进入下一回合」回到该方再点。
- **vite 8 dev server 默认只监听 `[::1]`**：cloudflared 用 `127.0.0.1` 回源会 502，必须 `npx vite --port 5173 --strictPort --host 127.0.0.1` 启动（preview 同理，浏览器访问用 `localhost`）。
- **`.panel` 被回合按钮复用**：`.panel .action-button` 会连带数到「进入下一回合 / 悔棋」，统计朝向按钮数量时要按文字筛选。
- **自动播放必须等用户手势（R4）**：浏览器拒绝在无手势时播放，`audio.unlock()` 要挂在首次 `pointerdown`/`keydown`；`play()` 一律 `.catch(() => {})`，否则控制台一片 NotAllowedError。
- **file:// 下单文件版的音频路径（R4）**：`new URL("audio/…", document.baseURI)` 会按 play.html 所在目录解析，所以 play.html 必须与 `audio/` 同级（现为 `docs/play.html` + `docs/audio/`）。
- **preview 服务的是 dist 快照（R4）**：改完源码要重新 `pnpm build` 再跑浏览器验证，否则测到的是旧包（曾误判静音无效）。
- **`alimiter` 默认会自动电平（R5）**：不写 `level=false` 时它把输出重新抬到 0 dBFS，响度会被拉高、峰值超标（实测 `I=-13.7`、`Peak=1.6`）；写成 `alimiter=level=false:limit=0.55` 才对。
- **ffmpeg 合成环境音的参数坑（R4）**：`anoisesrc` 的采样率参数是 `sample_rate` 不是 `rate`；`tremolo` 的频率下界是 0.1 Hz；`aecho` 的 out_gain 会整体衰减（0.5 = -6 dB），调鸟叫音量要把它算进去；`amix` 默认会归一化，叠加多轨必须写 `normalize=0`。

- **补给门禁套到铁路上（R7，R29 已反转）**：`canPlaceRailway` 加 `isSupplied` 后，开局 `(2,2)(2,3)(2,4)` 三格铁路全部非法（补给只照亮大本营一圈）。当时的修法是铁路不走进攻门禁；R29 改为逐格立即铺设，要求每格必须已补给，靠「先铺靠近大本营的格、再沿新铁路向纵深」解决。
- **毒气预览索引算错（R7）**：`gasPathCells` 写 `for (let step = used; ...)` 会从发生器格起算，既重复标已冒气的格子又少算剩余格；正确做法是从第 1 格遍历到第 5 格，`step > used` 才记入预览。
- **毒气箭头方向反了（R7）**：path 画成「尖端朝下」时 0° 看起来像朝下，与 `up` 相反；统一成 `up = 0` 时尖端朝上，facing 与图形才一致。
- **孤立铁路只剩一个点（R7）**：单格铁路四向都没有相邻铁路时只画中心 `.rail-dot`，看不出是铁路；补左右两段 `.rail-seg`。
- **空棋盘测试会误判补给（R7）**：要塞保护、毒气蔓延都要求单位在补给内，`createEmptyBoard` 上的用例会整体失效；这类用例必须改用 `createInitialBoard` 或先放大本营步兵。
- **`play()` 的 reject 被吞掉（R8）**：`new Audio(url).play().catch(()=>{})` 在自动播放策略下会静默失败——文件能解码、`currentTime` 也会走，但一点声音都没有。判断"到底有没有出声"不能看 `paused`，要看 `AudioContext.state` 是否为 `running` 且有 `AudioBufferSourceNode.start` 调用。
- **无头浏览器默认拦自动播放（R8）**：playwright 里要带 `--autoplay-policy=no-user-gesture-required`，否则 `ctx.state` 一直是 `suspended`，测不出真实通路。
- **SVG 线戳进棋子图标（R8）**：链路端点取格中心会画进空心图标内部，看起来像棋子被穿透；两端各缩进 0.26 格后只留棋子之间的空隙。
- **配乐整段解码太慢（R9）**：`theme.ogg` 8.7MB / 1000 秒，`decodeAudioData` 在 Edge 上要 **7.5 秒**、展开成 PCM 约 380MB，实测配乐等到 10.1 秒才出声（弱机器上可能直接失败）。长音轨改为 `<audio>` 流式播放 + `createMediaElementSource` 接进音量母线，起播降到 **0.6 秒**；音效仍是几十 KB 小文件，继续走 `decodeAudioData`。
- **判断"有没有真出声"要在 destination 前插 AnalyserNode（R9）**：只看 `paused` / `currentTime` 会被骗；`AudioNode.prototype.connect` 的目标是 `AudioDestinationNode` 时顺手接一个 analyser，量 RMS/峰值才是证据。
- **vite preview 有进程锁（R8）**：同项目已有 preview 在跑时新进程直接报 `Found another Vite preview process`；验证前先确认端口上跑的就是最新 `dist`（改完源码必须重新 `pnpm build`）。
- **虚线动画回跳（R10）**：`stroke-dasharray: .16 .12` 的图案周期是 0.28，`keyframes` 却走 `-0.36`，每轮循环都跳一下，肉眼看就是「卡顿、不连贯」；位移量必须是周期整数倍（改成 `-0.28`）。
- **只清数据没清盘面（R10）**：毒气转向时只把 `piece.gasCells` 置空，`cell.gas` 仍留旧方向的毒气；任何「撤销某效果」都要先按记录逐格回滚盘面再清记录（用 `dissolveGasOf`）。
- **预定路径从发生器重算会被截断（R10）**：`gasPathCells` 若每次都从发生器格往开口方向重走，中途新出现的要塞会让整段预定位消失，连已经冒出来的格子也不标；必须从「最后一格已有毒气」继续前推。
- **`HTMLAudioElement` 没有 `playsInline` 类型（R10）**：iOS 需要该属性才允许内联播放，但 TS DOM 类型里只有 `HTMLVideoElement.playsInline`；对 audio 元素只能 `element.setAttribute("playsinline", "")`，直接赋值报 TS2339。
- **毒气建好就冒烟（R11）**：`syncGasSupply` 的逻辑是「有补给且 `!gasActive` → 置真并立刻蔓延 1 格」，放置时若不先把 `gasActive` 设成 true，建成当回合就会被它白送一格；凡是在规则层「新建一个持续型单位」，都要顺手把它设成「已在运行」。
- **转型门槛缺一个时间标记（R11）**：`gasBlocked` 是「物理上停住」的即时状态，拿它直接当转向条件会让玩家在停住当回合就转向；必须再来一个 `gasTurnReady`，由下一次 `startTurn` 补上，形成「停住 → 下一己方回合才能转」的两段式门禁。
- **范围提示绑错对象（R11）**：早期的 `fireZoneCells`/`gasZoneCells` 遍历双方所有单位，结果棋盘平时就铺满斜线；这类「辅助显示」必须以选中单位（`selectedUnit`）为唯一输入，否则单位一多画面就糊成一片。
- **免费行动必须各自计数（R12）**：把开炮从「占动作」改成「不占动作」后，`turnUsed` 不再是开炮的门禁，必须另加 `firedArtillery` 数组按炮位记录，否则一门炮可以无限次开炮（每次 −1 血，几秒拆空棋盘）；同类免费行动（工兵拆除用 `demolitionUsed`）都遵循「免费 = 独立计数」。
- **改免费同时会松开旧限制（R12）**：原来「炮兵移动当回合不能炮击」是靠 `turnUsed` 顺带成立的，开炮改成免费后这条限制会失效；移动时必须同时写 `movedArtillery` 才能保住它。
- **几何判定要共用同一个函数（R13）**：屏障封锁开口只改 `artilleryZoneCells` 一处，火力区斜线、可选目标、开炮按钮、黄点就全跟着变；如果渲染层另写一份射程计算，就会出现「斜线画着但打不到」的错位。
- **`?raw` 导入会被打进 bundle（R10）**：`import rulesText from "../../rules.md?raw"` 让规则书跟着 JS 走（+十几 KB），好处是弹窗与规则书永远同步、线上不用额外请求；改规则书后必须重新 `pnpm build` 才在页面上生效。
- **`Number(null) === 0` 让默认值失效（R14）**：`Number(params.get("botms"))` 在没有参数时得到 0，`Number.isFinite` 判定通过，结果「默认停顿」变成 0，机器人整回合瞬移、UI 里根本看不到红点过程。默认值必须先判断参数是否存在（`raw === null ? NaN : Number(raw)`）再决定 fallback。
- **`finishIfWon` 只改状态不重绘（R14）**：正常交互里都是「改状态 → `finishIfWon()` → `redraw()`」三连，但测试钩子直接调 `finishIfWon()` 时结束遮罩不会出现（曾让 ui-check 超时 30s）。用 `window.__bocchi` 操纵完局面后必须显式 `redraw()`。
- **Vite 有 dev server 进程锁（R14）**：同项目已有 dev server 在跑时，新进程直接报 `Found another Vite dev process … (PID xxx)` 并退出；旧进程会继续服务磁盘上的新代码，所以 ui-check 照样能测到新实现。清理要用 `cmd /c "taskkill /F /PID xxx"`（MSYS 下 `taskkill //PID` 不生效）。
- **全宽搜索会指数爆炸（R15）**：开局 117 个候选，5 层全宽是 117^5；必须用「根束宽 5 / 深层 2 + 时间上限 1800ms」，否则页面直接卡死。
- **迭代加深每层都跑会浪费预算（R15）**：中间层对排序几乎没有收益，逐层加深会把时间耗在 2~4 层；改为「先跑第 2 层保底，再直接搜目标层」。
- **免费行动链会让搜索深度不下降（R15）**：开炮、拆除、结束回合都不换手，若按「行动」计深度，同一方可以无限延伸；深度按换手递减，并用 `MAX_CHAIN = 3`、`MAX_NODES = 60000` 封顶。
- **超时不能丢结果（R15）**：搜索中途超时若直接抛普通异常，会把已经算出的最佳着法一起丢掉；用唯一 `TIMEOUT` 对象标记，捕获后保留上一层 / 第 2 层结果。
- **展开用例被造炮兵压过（R15）**：展开会清掉己方接壤单位、连带失去补给（−6.6），+18 覆盖奖励后仍低于造炮兵的 12.1 分；修法是给用例补敌方单位让展开有收益，而不是调高覆盖奖励——奖励一旦高到能压过子力，机器人就会为了刷「会用机制」乱展开。

- **毒气路径与存量混用（R16）**：只用一个 `gasCells` 既画存量又算 5 格预算，转向后旧方向的格子会把新方向额度提前占满；必须拆成 `gasCells`（全部存量，用于清理）与 `gasPath`（当前方向，用于预算/预览），转向只清后者。
- **第 5 格没立刻 blocked（R16）**：`spreadGasOnce` 写完第 5 格若仍等下一回合才置 `gasBlocked`，`startTurn` 会再推进一格越界后才停，且转向晚一回合。写入第 5 格当次就置 `gasBlocked`。
- **刚部署炮兵当回合就能开炮（R16）**：只靠 `turnUsed` 拦不住开炮（R12 起开炮不占行动），必须单独记 `deployedArtillery`，放置时压入、`startTurn` 清空，`availableOptions`/`readyActionCells` 都排除。
- **铁路旁炮兵移动只从所在格起算（R16）**：炮兵站在铁路**旁**（不在铁路上）时网络为空，会误判不能移动；应取四邻己方铁路逐个 `collectRailNetwork` 后并集，并复用该函数才能跨己方单位、被敌方阻断。
- **CSS 动画被系统设置杀掉（R16）**：`prefers-reduced-motion: reduce` 下补给线完全静止，用户会认为「动画没做」；改 `requestAnimationFrame` 写内联 `stroke-dashoffset`，不依赖媒体查询。
- **rAF 循环在重绘后泄漏（R16）**：每次 `render` 都会换新 SVG，旧循环必须检查 `svg.isConnected` 自行退出，否则每帧操作已脱离文档的节点、越跑越多。

- **Worker 是独立 realm，棋盘尺寸不同步（R20）**：主线程 `configureBoard(8)` 后 Worker 里的 `inBounds` 仍按默认 10×16 判断，`computeSupplyCells` 会访问越界行并抛 `Cannot read properties of undefined (reading 'piece')`，搜索直接失败；`botWorker` 收到消息后必须先按 `state.board.length` 再 `configureBoard` 一次。
- **根候选按行优先截断只会在家门口造兵（R20）**：`getPlaceableCells(...).slice(0, 14)` 留下的是棋盘前 14 个可放置格（都贴着己方大本营），前线落点根本进不了根候选，机器人看起来「不会进攻」；必须先按离敌方大本营的距离排序再截断，铁路起点同理。
- **瞄准敌人的静态加分高过击杀收益（R20）**：评估里「己方炮兵火力区覆盖敌方单位」曾给 `+2.5 + 价值×1.8`（步兵合计 7.9），比真开炮打死它得到的子力分还高，AI 宁愿一直瞄着；改成潜在收益只 `+1.2`，击杀价值交给子力分，开炮才会真的发生。
- **毒气转向只看「比旧方向好一点」（R20）**：`best <= current + 1` 才拒绝，若所有新方向都糊到己方单位、但比旧方向略好，AI 仍会转向自伤；必须再加 `best < 0` 直接判负，净收益为负就不转。
- **炮弹威胁评估必须非对称（R20）**：己方炮兵覆盖己方单位是误伤（−1.5），敌方炮兵覆盖我方单位是威胁（+1.2，且未被要塞保护时按子力价值重罚）；写成对称的「谁瞄谁加分」会让 AI 把炮口对准队友。
- **矮棋盘的大本营会被压成 1 个步兵格（R20）**：`baseSpan = min(4, max(3, floor(rows/2)))`，5~7 行时只有 3 格，规则书不能再写死「两个步兵格」；胜负与初始局面都必须走 `baseInfantryCells`。
- **后台预演不能在主线程 `endTurn`（R20）**：预演会改 `gasOrderSeed` 等全局计数，污染真实对局；`botWorker` 在 Worker 的副本里 `endTurn`，主线程只收 `positionKey + moves`，并用 `positionKey` 校验缓存是否仍对应当前局面。
- **规则书改完必须重新构建（R20）**：`rules.md?raw` 打进 bundle，只改 Markdown 不跑 `pnpm build` 的话，线上「查看规则」还是旧条文。
- **隐藏右栏提示会连带藏掉错误原因（R21）**：非法铁路/建造原来只写 `state.message`，阴影下侧栏按要求被隐藏，玩家就看不到为什么点不动；新增 `GameState.buildNotice` 与棋盘顶部 `.fog-notice`，文字与 `invalid` 音效同时保留。
- **buildNotice 会跨回合残留（R21）**：只在 `handleCellClick` 清不够，`undo` / `endTurn` / `selectPiece` / `chooseAction` 都要清，否则上一回合的错误提示会跟着新回合继续显示。
- **玩家建造的屏障被赋了阵营（R22）**：初始屏障和要塞展开屏障都是 `owner = null`，但 `placePiece` 统一 `makePiece(type, state.currentPlayer)`，于是玩家造的屏障带红/蓝 owner，被渲染染色、又被补给支线当成「己方非传导单位」拉线。修法是落子时对 barrier 固定 `null`，并在补给连线与渲染里再做一层防御，旧档导入时归一。
- **搜索只留 70% 且按耗时预估提前收手（R22）**：搜索 deadline 只到 70% 预算，层末又用 `cost * 4` 提前 break，推演固定 2 轮很快跑完，3 秒档实测只有 1.85~2.81 秒；改成搜索用 `budget - reserve`、层末不预估、推演按总 deadline 多轮采样后，6 个回合都稳定在 3.00 秒。
- **推演预留太少会只采到一半候选（R22）**：预留 12% 时一次 `rollout` 就可能吃掉全部余量，前 4 个候选只采到 1~2 个；预留至少 250ms 且占 30%，并让未采样的候选仍用搜索分参与比较，避免在残缺样本里挑。
- **迷雾上的范围标记会被盖住（R21）**：`.fog-cover` 是 z-index 5，铁路范围 `.fog-range` / `.fog-range-picked` 必须放到 6，并加 `pointer-events:none`，否则虚线看不见或挡住格子的点击。
- **本地模式导入旧存档会带雾（R21）**：`importProgress` 只接受 `mode === "bot" && parsed.fog`；否则本地双人会出现「没有迷雾开关却开着雾」的状态。
- **正常毒气蔓延被当成静默（R23）**：旧条件只统计重叠次数与日志，正常向前铺一格时两者都为空，所以没有声音；`spreadGasOnce` 每写一格就累加独立计数，`startTurn` 汇总后每回合最多发一次 `gas`，不改变蔓延规则。
- **全局按钮音会与游戏音双响（R24）**：文档级 click 会同时命中游戏按钮和动作本身；在 `SoundEngine.play` 加同 Id 40ms 冷却去重，按钮只补「原本完全静音」的点击，棋盘动作仍由规则层 `emit`。
- **静默操作分支（R24）**：悔棋失败、同候选取消、`turnUsed` 拦截、空点、无行动信息菜单、进入瞄准/转向、0 格拆除、非法铁路结算原来都不出声；分别补 `invalid` 或 `click`，与已有文字提示成对出现。
- **炮兵断补给只同步当前行动方（R24）**：对手回合切断的炮兵要等到自己回合才被记录，重连判定会晚一轮；`syncArtillerySupply` 遍历全盘、保留对手记录，并在 `startTurn` 的毒气结算前后各调一次。
- **旧悔棋快照里的屏障仍带阵营（R24）**：只归一当前棋盘时，载入旧档再悔棋会把带 owner 的快照恢复回来；`normalizeBarrierOwners` 现在连 `state.history` 一起遍历归一。
- **导入旧档会把历史音效重播（R24）**：存档里的 `events` 可能残留声音事件，载入后 `flushSounds` 会补响；导入成功时清空 `events`、`buildNotice` 与 `lastPlanError`。

- **Markdown 解析器不认链接（R25）**：README 里 `[文字](/rules.md)` 会被原样显示成方括号文本；`src/ui/markdown.ts` 的行内解析必须补链接分支，并统一走 `textContent`。
- **README 站内链接在 Pages 上会 404（R25）**：README 的 `/rules.md`、`/agent.md` 指向仓库根而不在构建产物里；R25 时在渲染右栏把以 `/` 开头的地址改写成 `REPO_URL + "/blob/main" + href`；R26 起 README 直接写完整网页 URL，渲染层只保留这层相对链接兜底。
- **去掉 disabled 类仍会灰（R25）**：`.app.bot-turn` 自身给所有按钮加了 `grayscale(1); opacity:.55`，只在渲染层不输出 `.disabled` 不够；用 `.app.fog-bot-turn .palette-item, .app.fog-bot-turn .action-button { filter:none; opacity:1 }` 覆盖。
- **隐藏朝向浮层不会卡住机器人（R25）**：机器人点击由 `executeBotClick` 直接调引擎，不再靠 DOM 找箭头，所以 ghost 下可以整层不渲染；如果以后改成模拟真实点击，就必须保留 DOM 或换执行方式。
- **`pnpm dev -- --host` 会把 `--` 当参数传下去（R25）**：实际命令变成 `vite -- --host 127.0.0.1 --port 5173`，只监听 localhost，`127.0.0.1` 返回 000；要么直接 `pnpm exec vite --host 127.0.0.1 --port 5173`，要么 ui-check 用 `http://localhost:5173/`。
- **两栏弹窗不写 min-height:0 会撑破（R25）**：flex/grid 子项默认 `min-height:auto`，README 很长时会把卡片撑高、底部版本号被挤出屏幕；`.match-columns`、`.match-left`、`.match-readme-body` 都要 `min-height:0` 并各自滚动。
- **只改搜索上限会留下旧钳制（R25）**：`clampThink` 放到 5000 后，`importProgress` 与 `onThinkChange` 若仍写 3000，5 秒档会被悄悄压回 3 秒；所有入口必须一起改。
- **粗体里的链接会被整段吞掉（R26）**：`**点击查看[游戏规则](url)**` 在切分时先命中 `**…**`，若粗体分支只写 `textContent`，里面的链接就变成纯文本；粗体/粗斜体分支必须把内部字符串再递归交给行内解析器。
- **CRLF 文件的多行 ops_edit_file 会找不到锚点（R26）**：`src/main.ts`、`src/ui/render.ts`、`scripts/ui-check.mjs` 用 CRLF，带换行的 `oldText` 实测报 `EDIT_CONFLICT oldText was not found`；改用单行锚点、newText 显式写 `\r\n`，或直接用字面替换工具。
- **旧 dev server 会继续发旧模块（R26）**：改完 Markdown 解析后页面仍渲染出旧的纯文本链接，单独 probe 才确认是 Vite 进程没换模块；重启 dev server 后再跑 ui-check，不能只看 HMR 表面成功。
- **缩放后不调滚动位置会跑偏（R26）**：只在 `wheel` 里改 `--zoom`，指针下的格子会因棋盘居中/滚动变化而漂走；先取旧棋盘矩形算锚点比例，rAF 后再按新矩形与缩放比例改 `scrollLeft/scrollTop`。
- **音符盒不能走同 Id 冷却（R26）**：连续落子若仍走 `play()` 的 40ms 去重，第二次点击会被吞掉；`playNote()` 必须绕过去重，用随机半音的 `playbackRate` 直接起新的 BufferSource。
- **按钮音要按阶段收口（R26）**：全局 click 只保留在 `match.phase === "draw"`，同时 `flushSounds` 必须忽略规则层的 `click` 事件，否则「开始界面有音、对局内仍有咔哒」会同时出现。

- **即时制迷雾开关失效（R28）**：只在渲染层判断 `match.fog` 不够，`InstantState` 必须自己保存 `fog` 并传给 `createInstantState`；否则无论开关如何都会盖迷雾。
- **暂停队列按含队列上限会误拒（R28）**：恢复时执行旧的 `placeAt` 若仍带 `includeQueue=true`，会把尚未出队的自己算进数量上限；队列里的命令执行时必须只统计棋盘 + 建造中 jobs。
- **补给时钟只在棋盘变化后同步会漏（R28）**：毒气切断补给、铁路移动等可
- **队列提示泄露操作（R28）**：暂停排队与恢复提示不能带条数或具体棋子名；统一成「操作已进入队列，恢复后统一生效」「已恢复，队列中的操作已生效」。
- **队列闭包不校验目标仍有效（R28）**：恢复时目标可能已被摧毁 / 移动 / 转向；每个队列命令都要重新校验 `pieceAt`、冷却与 `expanded` 等状态，失败退款，不能盲目执行。
- **即时制 window 监听泄漏（R28）**：`pointermove/pointerup/pointercancel` 挂在 window 上，视图销毁时必须移除并清掉合成 click 计时器，否则重开一局会叠加缩放监听。
- **即时制按钮点击双响（R28）**：即时制有独立的 `finishInstantAction` 音效链，文档级 click 在 `match.mode === "instant"` 时必须直接返回；规则 / 重开 / 取消等没有规则层事件的按钮由 `ui.ts` 自己补 `playNote`。
- **旧策略文档写了不存在的文件（R28）**：R28 落地是 `src/instant/engine.ts`、`bot.ts`、`ui.ts`，没有 `types.ts` / `view.ts`；归档时以实际文件为准，不能照抄规划稿。

- **无头浏览器 rAF 太慢会把渐隐拖成慢动作（R35）**：SWIFTSHADER 下 2.4s 只有 2-3 帧，`scene3d.tick` 若只把 `delta` 截到 0.05 再推进 fade，1.05s 动画实际要几十秒；粒子仍用截断的 `delta`，雾/毒气渐隐必须另传 `rawDelta` 给 `fx.update(dt, fadeDt)`，否则探针与真机后台标签页都会看到「雾不散」。
- **portrait 媒体查询会盖掉 landscape（R35）**：`@media (max-width:900px)` 写在 `(max-width:900px) and (orientation:landscape)` 之后时，手机横屏仍套底部抽屉、棋盘被压成一条；后写的 portrait 规则必须显式加 `orientation: portrait`。
- **3D 异步挂载可能晚于视图销毁（R35）**：WebGL 初始化 Promise 在退出对局后才 resolve 时，旧的 `.then` 会把画布重新挂到已卸载的视图；`mountGame3D` / `mountInstant3D` 用 `disposed` 标记，resolve 后先 `handle.destroy()` 再返回。

- **无 hypervisor 的 Windows 跑不动 TCG 安卓模拟器（R45）**：`emulator -accel-check` 报 AEHD 未安装，`-accel off` 下 QEMU 多次以 0xC0000005（Access Violation）退出；换 AVD、冷启动、`-no-snapshot`、脱离 DSH job 启动都一样。早先的 0xC0000135 是 qemu 子目录缺 DLL，复制 `emulator/*.dll` 与 `emulator/lib64/*.dll` 到 `emulator/qemu/windows-x86_64/` 可过，但仍会在 TCG 初始化时崩。此类机器不要用模拟器做验收，直接 `adb install` 真机或只交付 APK。
- **Android WebView 不认 `dvh`/新 CSS 时先看 WebView 版本（R45）**：短横屏布局用了 `dvh` 与 `clamp()`，老系统 WebView 可能整块失效；真机黑屏/布局错乱先 `adb shell dumpsys webviewupdate` 看版本，必要时升级 Android System WebView。

### 3.9 部署与公网访问

本地 dev server 只监听 127.0.0.1，远程成员无法直连。三条对外路径：

1. **GitHub Pages（长期方案，已启用并验证）**
   - 工作流 `.github/workflows/deploy.yml`：push main → pnpm install/test/build → upload-pages-artifact → deploy-pages。
   - **前置条件**：仓库 Settings → Pages → Source 选 `GitHub Actions`；没启用前 `actions/deploy-pages` 必失败。
   - 实测限制：用 `GITHUB_TOKEN` 调 `POST /repos/{owner}/{repo}/pages` 返回 403 `Resource not accessible by integration`，CI 无法自己开启 Pages，必须由有 admin 权限的人点一次。
   - 启用后地址 `https://fromrhein.github.io/bocchi/`，每次 push main 自动更新。**2026-11-29 已由用户在 Settings → Pages 把 Source 设为 `GitHub Actions`，实测首页返回 200，无头浏览器跑通全流程（无 pageErrors）**。
2. **cloudflared 临时隧道（立刻可玩）**
   - `./.tools/cloudflared.exe tunnel --url http://127.0.0.1:5173 --no-autoupdate --logfile .tmp/cf.log`
   - 域名形如 `https://xxx.trycloudflare.com`，**每次重启都变**，进程或本机停止即失效。
   - `vite.config.ts` 的 `server.allowedHosts` / `preview.allowedHosts` 必须含 `.trycloudflare.com`，否则 Vite 的 Host 校验返回 403。
   - 更省事的做法：`node scripts/serve-dist.mjs 4175`（直接跑 dist/，不校验 Host、支持 Range，音频可流式），再 `cloudflared tunnel --url http://127.0.0.1:4175`。
3. **单文件 docs/play.html（离线兜底）**
   - `pnpm build:docs && node scripts/make-single-file.mjs` 生成自包含 `docs/play.html`：CSS/JS 全部内联、去掉 `type="module"`，双击即可玩，也能直接发给别人。
   - 音频保持独立文件（`docs/audio/`），因此 play.html 必须和 `audio/` 同目录；这也是它从仓库根移到 `docs/` 的原因。

相关坑：
- jsDelivr / statically.io 把 `.html` 按 `text/plain` 返回，浏览器只显示源码，不能当网页托管（JS/CSS 正常）。
- 未登录、无 token 时读不到 Actions 运行日志（`/actions/runs/<id>` 重定向到 commit 页）。因此工作流在失败时用 `gh issue create` 把日志写进 issue（issue 页匿名可读），这是本项目排查 CI 的主要手段。

### 3.10 音频系统（R4）

- **素材**：音效取自 Minecraft 资源包（`scripts/extract-mc-sounds.mjs` 按 `indexes/34.json` 解出 4961 个 ogg 到 `audio/minecraft/sounds`，素材目录与 `*.m4a` 均 gitignore）；配乐由用户提供的 `v0.1-(shubert-sym.9-mvt.2).m4a` 用 ffmpeg 转 opus 64k。生产素材只放 `public/audio/`：`sfx/*.mp3`（20 个，R28 新增 `bell.mp3`）、`ambient/open_air.mp3`、`music/*.mp3`（R29 三首配乐；旧 `music/theme.ogg` 已于 R37 移除），Vite 会原样复制到 `dist/` 与 `docs/`。
- **引擎（R8 起为 WebAudio）**：`src/audio/engine.ts` 导出单例 `audio`，对外有 `unlock()` / `play(id)` / `playNote()` / `playPauseNote()` / `isRunning()`。`unlock()` 在用户手势里建 `AudioContext`（并 `resume()`）、起播 `open_air.mp3` 环境音、后台预解码 20 个音效；`attachMusic(element)` 在 context 就绪后把音乐播放器的 `<audio>` 接进 music 母线；`play(id)` 用 `AudioBufferSourceNode → GainNode` 送进 sfx 母线（允许叠音），并对同一个 `SoundId` 加 40ms 冷却。`playNote()` 专供出棋音：每次随机 ±6 半音设置 `playbackRate = 2^(n/12)`，不走同 Id 冷却；`playPauseNote()` 用 `bell.mp3` 同样随机半音，供即时制暂停 / 排队。任一步失败回退 `HTMLAudioElement`。三条母线音量 music 0.3 / ambient 0.16 / sfx 0.9。
- **环境音（开阔户外，60 秒无缝循环）**：不用现成的雨声/水下音，改用 ffmpeg 合成——粉红噪声经 `acrossfade` 首尾交叉成无缝循环，再过 90 Hz 高通 + 520 Hz 低通 + `tremolo=f=0.1:d=0.25` 做一层缓慢起伏的低频风声。刻意保持单调：**不加鸟叫、水声等可辨识事件**（R5 按用户要求删掉鸟鸣），避免从背景里"跳"出来。整段 `mean_volume` 约 -37 dB，比 R4 再轻 7 dB。
- **配乐动态压缩（R5）**：源曲是交响曲，段落强弱相差约 20 LU，直接循环会忽大忽小。`scripts/make-music.mjs`（`pnpm music`）先过 `acompressor`（阈值 -20 dB、比率 2.5:1、40 ms 启动、900 ms 释放）压动态，再 `loudnorm=I=-19:TP=-3:LRA=6` 做响度归一，最后 `alimiter=level=false:limit=0.55` 兜底限幅，输出 opus 64k。实测 `I: -14.4 → -18.9 LUFS`、`LRA: 19.7 → 7.3 LU`、峰值 `-3.7 dBFS`。
- **音量关系**：音效 0.35~0.85（默认 0.6）> 环境音 0.16（约 -53 dB，若有若无）> 配乐 0.12，满足「配乐比音效小声」。
- **音效素材溯源与替换（R6）**：用 `find … -printf '%s %p\n'` 建"字节数 → 素材路径"索引，再用 `ffprobe` 时长排掉同大小的撞车项，就能反查每个音效的来源。据此发现 `fortress`=`random/anvil_land`、`artillery`=`random/anvil_use`（铁砧，mean -14 dB、峰值满幅，比配乐响 20 dB，正是"突兀"的根源）、`endturn`=`block/bell/bell_use01`（铜钟）。三者改用 `block/deepslate/place1/place3` 与 `block/calcite/place2` 的方块放置音，并各补 +6/+7/+6 dB 增益（`scripts/make-sfx.mjs`），实际响度落在 -32 dB 上下，听得见但不扎耳朵。其余 15 个音效来源一并记录在脚本注释里可按需替换。
- **事件通道**：`GameState.events: SoundId[]` + `emit(state, id)`；规则层只登记事件，`main.ts` 的 `flushSounds()` 在每次交互后取走并播放。这样 `render()` 可以反复重绘而不会重播音效。
- **全局按钮音与对局点击（R24 / R26 / R27 / R28）**：开始交互界面（`match.phase === "draw"`）的 `click` / `change` 仍播普通 `click`；回合制进入对局后文档级 `click` 对 `button, .board` 补 `playNote()`，若同一次点击已由规则层产生音符事件（`click/place/fortress/artillery/poison`）就跳过；即时制文档级 click 直接返回，由 `src/instant/ui.ts` 在规则 / 重开 / 暂停 / 取消等按钮上补 `playNote()` / `playPauseNote()`；机器人回合 `match.locked` 不发声。
- **映射（18 种事件）**：click 在开始界面是普通咔哒，对局内按钮与棋盘点击也走音符盒；place 建步兵或屏障、fortress 建要塞、artillery 建炮兵、poison 建毒气这四种同样走音符盒随机音高；rail 铺铁路结算、endturn 换回合、undo 悔棋、bomb 爆炸、expand 要塞展开、fire 炮击命中、turn 转向、move 沿铁路移动、gas 毒气蔓延/改向、kill 单位被清除、remove 格内棋子移除、invalid 非法操作（`note/bass.ogg`）、win 终局。
- **没有静音开关（R8）**：按用户要求删掉按钮与 `state.muted` / `toggleMute` / `setMuted`，音量完全由母线常量决定。
- **iPad / iOS Safari（R10）**：iOS 的 WebAudio 要一套旧名字的兜底（`webkitAudioContext`），并且只在真实手势里才能建/恢复上下文——解锁事件因此扩成 `pointerdown / touchend / click / keydown` 四种并常驻监听，`isRunning()` 为真才移除。`unlock()` 里额外 `kickOutput()`（播一段 1 帧静音 buffer 到 destination）把输出链路真正点亮，否则 Safari 上有 context 却没声音；长音轨元素加 `playsinline`；`pageshow`（iPad 从后台/缓存恢复不触发 `visibilitychange`）与 `visibilitychange` 共用 `revive()`：`resume()` + 给 `paused` 的循环音轨补 `play()`。
- **长音轨流式播放（R9，R29 调整）**：`open_air.mp3` 不再 `decodeAudioData`，改用 `new Audio()` + `ctx.createMediaElementSource` 接进 `ambientGain`；三首配乐由 `src/audio/music.ts` 的 `<audio>` 流式播放，通过 `attachMusic` 接进 `musicGain`。元素均 `loop` / `preload="auto"`、自身 `volume = 1`（音量交给母线）；拿不到 `MediaElementSource` 时退回元素自身按 `volume` 播放。`unlock()` 每次手势都会给 `paused` 的长音轨补一次 `play()`。

### 3.12 R17：架构优化 + AI 重写 + 规则审查

- **性能**：`rules.ts` 引入 `RuleCache{supply,counts,railReach,infantryAdjacent}` 供建造/铁路判定复用；`getRailwayNextCells` 只在「已选格 4 邻 ∪ 己方步兵 8 邻」里找候选（R29 改为 `getRailwayCells` 单格全盘判定）；`game.ts` 新增 `makeEvalContext` / `fastCloneState`（深拷贝 board，替代 JSON 序列化）/ `boardFingerprint`。`enumerateCandidates` 16.4ms → ~5ms。
- **AI 结构**：`moves.ts`（`enumerateCandidates` 根节点全量；`enumerateForSearch` 搜索采样）→ `rank.ts`（`moveRank` 不执行的廉价着法排序）→ `threats.ts`（`attackThreats`：bomb / shell / expandWin / expandHit / gas；`baseAlive`）→ `evaluate.ts`（旧项 + 威胁差：bomb 90、shell 70、expandWin 400、expandHit 45、gas 12、baseAlive 80、tempo 1.5）→ `search.ts`（迭代加深 2→滑块值 + alpha-beta + 1800ms/30000 节点上限；粗排后只执行前 K 个；束宽随滑块放大：根 20+4w 执行 / 10+2w 递归，内层 8+2w / 4+w，w=clamp(深度−2,0,3)；结束回合在根节点单独评估；层耗时×5 超剩余预算即收工）。`bot.ts` 1 层贪心保留作 depth≤1 与兜底，未用机制 +18 不变。
- **战术探针** `src/ai/tactics.test.ts`：一步爆炸获胜、一步要塞展开获胜，贪心与 depth3 都必须找到。
- **bug 修复（不改规则条文）**：① `artilleryTargets` 曾把开炮方补给传给 `isProtectedFromArtillery`，要塞保护按错误阵营判定；改为按目标阵营取补给（参数改为 `supplyByOwner`）。② `dissolveGasOf` 曾把与其他发生器重叠的毒气格一并清空；改为回填其他发生器的毒气。各加回归单测。

### 3.13 R19：整回合搜索 + 长程推演 + 随机化

- **节点 = 整回合计划** `TurnPlan{moves,next,ctx,order}`（`src/ai/search.ts` `generateTurnPlans`）：免费阶段（贪心开炮/拆除，只取能提分的）→ 一个主行动（moveRank 粗排取前 K 真执行；移动炮兵后补最优免费转向；再跑一次免费阶段）→ 结束回合；外加「只做免费行动就结束」。
- **搜索**：根 12 个计划，迭代加深 alpha-beta（深度 = 回合数，最多 8），用 70% 预算；余下预算对前 4 候选做长程推演到滑块回合数，最终值 = 0.65×搜索 + 0.35×推演均值（截断 ±600）。预算 `budgetFor(h) = 1200 + 100×(h−10)` ms。
- **随机化**：`chooseBotTurnPlan(state, used, depth, rng?)`；有 rng 时在「最终值 ≥ 最佳 − 10」里随机选，推演 30% 走次优；不传 rng 完全确定（单测用）。`main.ts` 传 `Math.random`，一回合只思考一次，计划排队执行。
- **评估补强**（`evaluate.ts`）：前线项 `FRONTIER_WEIGHT=9`×（对方最近有补给步兵系距己方大本营 − 己方同项），解决「在家门口堆要塞」；要塞/毒气第 3 个起价值 ×0.35。
- **机制覆盖**：搜索内未用机制奖励 6；1 层贪心 `chooseBotMove` 的奖励由 18 提到 60（前线项加入后 18 压不住推进分，机制覆盖单测契约需要）。
- **滑块** 10~20（默认 12），含义 = 推演回合数（`render.ts`、`main.ts` clamp 同步）。
- **自战**（新 h=10 vs R18 旧搜索 d=3，80 回合上限）：新方执红 2/2 胜（47、50 回合），执蓝 2 局平（评估 +122 / −26）。改评估前 4 局全平且常见「两边在家门口堆要塞」。

### 3.14 R20：时间预算搜索、后台预计算与 AI 修复

- **决策入口**：`chooseBotTurnPlan(state, usedMechanics, thinkMs = 1000, rng?)`，`thinkMs` 夹在 1000~5000ms（R25 起为 1/3/5 秒档）；`budgetFor(thinkMs)` 就是夹取后的预算，`horizonFor(budget) = clamp(round(budget/220), 4, 20)` 只决定推演回合数，不再等于搜索深度。搜索在预算内迭代加深 `2..MAX_SEARCH_DEPTH(12)`，搜索阶段用 `budget - reserve`（`reserve = max(250, 30% 预算)`，保证整轮 4 个候选都能推演）；余下预算对前 4 个根计划做长程推演（有 rng 时最多 6 轮、每轮前检查总 deadline），最终值 `0.65×搜索 + 0.35×推演均值`（截断 ±600）；有 rng 时在最佳 −10 内随机，推演不足时未采样的候选仍用搜索分参与比较。
- **根计划**：`generateTurnPlans` 以「整回合」为单位——免费阶段（贪心开炮/拆除，最多 4 次）→ 一个主行动 → 若仍是我方再补免费阶段 → 结束回合；根 `ROOT_WIDTH=12`、`ROOT_EXPAND=24`。根候选已改为按离敌方大本营的距离排序再截断（建造/铁路），避免只在家门口造兵。
- **后台预计算**：人类回合内，`schedulePrefetch` 在 80ms 防抖后让 `botWorker` 预演「结束回合后」的局面并算好计划；`positionKey(state)` 校验缓存与当前局面一致才复用，人类悔棋、重开、载入进度都会 `cancelPrefetch`。`obtainBotPlan` 依次尝试缓存、已在跑的预取、同步 Worker、主线程 `chooseBotTurnPlan`，全部失败才退回一层贪心。
- **策略修复**：`rank.ts` 的 `gasPathGain` 沿 8 方向推演 5 格，敌基地 +140、自家大本营 −180、敌子按价值、己子为负、空格 +0.3；`turnGas` 比较当前方向与 8 方向最优，`best < 0` 或 `best <= current + 1` 一律判负，避免自伤、有利时才转。`fire` 对敌基地 140、可打目标 `40 + 价值×4 + 击杀 12`；`bomb` / `expand` 提高对基地与子力的权重。
- **评估修复**：炮兵火力区改成非对称——己方炮兵覆盖己方单位 −1.5，己方炮兵瞄着敌人只 +1.2（潜在收益，击杀由子力分体现）；敌方炮兵覆盖我方单位 +1.2，若该格未被己方要塞保护再按 `PIECE_VALUE×1.8` 重罚，避免往敌方炮口送兵。前线项与 `attackPlanScore` 保留。
- **节奏**：`BOT_CLICK_DELAY` 默认 500ms（`?botms=` 可覆盖），每步点击前等待；思考时间三档 1/3/5 秒，人类行动后即开始后台算，悔棋后从头重算；机器人回合开始后仍可用剩余时间继续想。
- **验证**：`behavior.test.ts` 4 个用例（根候选按离敌基地排序、毒气全方向自伤不转、能压敌基地会转、炮口下有敌人时整回合计划会开炮）；`search.test.ts` 8 个（含 8 行小棋盘 1 秒内至少一层）、`bot.test.ts` 21 个、`tactics.test.ts` 2 个、`rules.test.ts` 69 个（含断补给步兵不能建造、炮兵可建在铁路上、炮兵重连补给时序、炮兵沿铁路移动敌方挡路、R22 屏障中立），R20 时共 104 个，R23/R24 增补到 109 个（rules 74 / bot 21 / search 8 / behavior 4 / tactics 2）；`pnpm build` 产出独立 `botWorker-*.js`；本地 `ui-check` 覆盖设置、迷雾、导入导出、浮层、悔棋和延迟。
### 3.15 R21：阴影模式与铁路建造范围

- **阴影只属于人机**：`fogActive = match.fog && match.mode === "bot"`；本地模式不显示迷雾开关，`startMatch` / `backToDraw` / `importProgress` / `onModeChange` 都把 `fog` 置假。`MatchView` 仍保留 `fog` 字段，导入旧存档时只在人机模式恢复。
- **看不见的东西真的不画**：`createSupplyLinks(state, viewer)` 收玩家方后跳过敌方链路；`renderCell` 的迷雾格不画铁路/毒气/棋子，机器人光标 `.bot-cursor` 与侧栏 `.message`、`机器人正在操作…` 都不渲染；音效走 `flushSounds`，不受显示与否影响。
- **铁路范围穿透迷雾**：选铁路时，`highlights`（`getRailwayCells`）里的迷雾格叠 `.fog-range` 虚线并加 `.fog-buildable` 恢复可点；z-index 6，高于 `.fog-cover` 的 5，阴影底仍保留。
- **错误提示改到棋盘顶部**：`GameState` 新增 `buildNotice?: string | null`；`handleCellClick` 每次点击先清空，铁路/建造失败时按目标格写入具体原因（毒气 / 敌方单位 / 已有单位 / 已有铁路 / 不在范围），同时照常 `emit(state,"invalid")` 和写 `state.message`。`undo` / `endTurn` / `selectPiece` / `chooseAction` 也清空，避免残留。阴影下由棋盘顶部 `.fog-notice` 显示该文字。
- **验证**：`pnpm test` 5 文件 102 passed（rules 67 / bot 21 / search 8 / behavior 4 / tactics 2）；`pnpm exec tsc --noEmit` 与 `pnpm build` 通过（`botWorker-ow7aE-Vy.js` 37.62kB、`index-SHVC058d.css` 10.29kB、`index-Be0fGzbH.js` 80.18kB）；本地 `pnpm ui-check` exit 0、pageErrors []。UI 断言：8 行 104 格、10 行 160 格、阴影下 `.fog` 96 格、机器人回合无 `.bot-cursor` / 无侧栏 message、敌方补给线 0 条己方 1 条、`.fog-range` 与 `.fog-range-picked` 各 1、毒气格提示「该格被毒气覆盖，不能铺铁路」、本地模式无迷雾开关且红蓝补给线都在、默认首步延迟 1381ms。
- **涉及文件**：`src/game/game.ts`、`src/game/rules.test.ts`、`src/ui/render.ts`、`src/main.ts`、`src/style.css`、`scripts/ui-check.mjs`、`rules.md`。

### 3.16 R22：屏障中立化与机器人思考时间用满

- **屏障归属**：`placePiece` 对 `barrier` 固定 `makePiece(type, null)`，不再继承当前玩家；`computeSupplyLinks` 的 `feed` 支线显式跳过 `barrier`；`renderPiece` 对屏障强制 `neutral` 类且不加 `cutoff`。导入旧进度后调用 `normalizeBarrierOwners(state)`，把棋盘上残留 owner 的屏障改回 `null`；R24 起连 `state.history` 悔棋快照里的屏障也一起归一，避免载入后一悔棋又染色。
- **搜索时间分配**：`chooseBotTurnPlan` 的搜索阶段 deadline 由 `70%` 改为 `budget - reserve`，`reserve = max(250, round(budget * 0.3))`；删除层末 `cost * 4` 提前 break，让迭代加深一直跑到 deadline，未完成的层丢弃、已完成的最深层保留。推演阶段有 rng 时最多 6 轮，每轮前检查总 deadline；样本不足的候选仍用搜索分参与最终比较。
- **实测**：3 秒档连续 6 个机器人回合，`searchStats.elapsedMs` 从 2167/2811/1855/1855/1944/2715 变为 3004/3005/3001/3000/3005/3002，节点数 1.1k~2.2k，未触节点上限；1 秒档 ui-check 的 `elapsedMs` 为 1013。
- **验证**：`pnpm test` 5 文件 104 passed（rules 69 / bot 21 / search 8 / behavior 4 / tactics 2）；`pnpm exec tsc --noEmit`、`pnpm build` 通过；本地 `pnpm ui-check` exit 0、pageErrors []，新增「旧存档屏障归属 owner=null、样式 `piece neutral`」。
- **涉及文件**：`src/game/game.ts`、`src/game/supply.ts`、`src/ui/render.ts`、`src/main.ts`、`src/ai/search.ts`、`src/ai/search.test.ts`、`src/game/rules.test.ts`、`scripts/ui-check.mjs`。

### 3.17 R23/R24：正常毒气音效与全量操作反馈

- **正常蔓延也发声（R23）**：`spreadGasOnce` 每成功写一格就累加 `gasSpreadCount`，`startTurn` 蔓延前清零旧计数，蔓延后按「正常蔓延 / 重叠 / 日志」任一条件发一次 `gas`。不改变蔓延规则，也不会每格都响。
- **按钮音全覆盖（R24）**：文档级 `click` 覆盖所有 `button` 与 `[data-ui-sound]`，`change` 覆盖滑块/复选框/文件选择；规则弹窗遮罩可点空白关闭并发声。引擎对同一 `SoundId` 做 40ms 去重，避免按钮音与动作音双响。棋盘内的合法动作仍由规则层 `emit`，两条通道不互相替代。
- **静默分支补齐（R24）**：悔棋失败、同候选取消、`turnUsed` 拦截、空点、无行动信息菜单、进入瞄准/转向、0 格拆除、非法铁路结算都补了 `invalid` 或 `click`，与既有文字提示成对。
- **同类状态清理（R24）**：导入进度清空 `events`/`buildNotice`/`lastPlanError`，载入失败播 `invalid`；`startMatch`/`backToDraw` 清 `lastPlanError`；旧档屏障连同 `state.history` 快照一起归一；`syncArtillerySupply` 在 `settle` 与 `startTurn`（毒气结算前后）同步全盘炮兵补给，保留对手记录并清掉已消失坐标。
- **验证**：`pnpm test` 5 文件 109 passed（rules 74 / bot 21 / search 8 / behavior 4 / tactics 2）；`pnpm exec tsc --noEmit`、`pnpm build` 通过（`botWorker-DOagfG1l.js` 38.05kB、`index-SHVC058d.css` 10.29kB、`index-CkdLrC2-.js` 81.53kB）；本地 `pnpm ui-check` exit 0、pageErrors []，覆盖阴影、铁路范围、旧档屏障与搜索耗时。`kill` 仍未单独发声，毒气击杀统一由 `gas` 提示，避免双响。
- **涉及文件**：`src/audio/engine.ts`、`src/main.ts`、`src/ui/render.ts`、`src/game/effects.ts`、`src/game/game.ts`、`src/game/rules.test.ts`。

### 3.18 R25：1/3/5 秒思考、迷雾机器人操作隐身、开始弹窗双栏

- **思考档位**：`clampThink` 上限放宽到 5000，UI 三档改成 1000 / 3000 / 5000；`importProgress` 与 `onThinkChange` 同步钳制 1000~5000，Worker 超时仍为 `thinkMs + 1500`。搜索本身仍按传入预算自适应，档位只改变预算上限。
- **机器人操作隐身**：`fogActive = match.fog && match.mode === "bot"`，机器人回合 `ghost = fogActive && match.locked`。ghost 下不画临时高亮、火力 / 毒气预览、黄点、铁路 / 拆除标记、朝向浮层、行动菜单和拆除面板；候选栏不加 `active` / `disabled`，回合按钮不改成铁路文案；`.app` 加 `.fog-bot-turn` 覆盖 `.bot-turn` 的 `grayscale/opacity`，按钮外观保持正常。机器人仍由 `executeBotClick` 直接调引擎，不依赖被隐藏的 DOM；音效由 `events` 照常播放。
- **开始弹窗双栏**：draw 卡片加 `.draw` / `.match-columns`，左栏保留模式、标题、思考档、棋盘、迷雾、载入、开始；右栏 `.match-readme` 用 `README.md?raw` 渲染，站内链接改写为 GitHub `blob/main`（R26 起 README 直接写完整网页 URL，渲染层只保留相对链接兜底）。底部 `.match-footer` 左侧是「查看项目仓库→」+ 内联 GitHub SVG，右侧是「V0.1 测试版」；窄屏改为上下堆叠、各自滚动。
- **Markdown**：`src/ui/markdown.ts` 的行内解析新增 `[文字](链接)` 分支，`a` 元素统一 `target="_blank"` / `rel="noreferrer"`，其余文本仍走 `textContent`。
- **验证**：`pnpm test` 5 文件 109 passed（rules 74 / bot 21 / search 8 / behavior 4 / tactics 2）；`pnpm exec tsc --noEmit` 通过；`pnpm build` 产出 `botWorker-DaXhX0HH.js` 38.05kB、`index-Bft1u71X.css` 11.96kB、`index-CrBs6WNT.js` 87.04kB；本地 `ui-check` exit 0、pageErrors []，覆盖三档、双栏 README、仓库链接、版本号、ghost 下朝向箭头 / 灰态隐藏，以及原有的迷雾、铁路、导入导出与延迟场景。
- **涉及文件**：`src/ai/search.ts`、`src/ai/search.test.ts`、`src/main.ts`、`src/ui/render.ts`、`src/ui/markdown.ts`、`src/style.css`、`scripts/ui-check.mjs`、`agent.md`。

### 3.19 R26：按钮音收口、音符盒、Markdown 三星号与棋盘缩放

- **按钮音只留开始界面**：`match.phase === "draw"` 时文档级 `click` / `change` 才播 `click`，对局内直接返回；`flushSounds` 遇到规则层 `click` 事件也跳过，避免「按钮音静了、棋盘点击还在响」。
- **落子改音符盒**：新增 `public/audio/sfx/noteblock.mp3`（Minecraft 音符盒 harp 采样，`audio/minecraft` 素材不入库）；`SoundEngine.playNote()` 每次随机 ±6 半音（`playbackRate = 2^(n/12)`），不走 `play()` 的 40ms 同 Id 去重；`place` / `fortress` / `artillery` / `poison` 四种事件由 `flushSounds` 改调 `playNote()`。
- **Markdown 三星号**：`src/ui/markdown.ts` 的行内切分改为最长优先（`***…***` → `**…**` → 行内代码 → 链接 → `*…*`），`***` 输出 `strong > em`，`*` 输出 `em`；粗体/粗斜体内层递归解析，修复 README 的 `**点击查看[游戏规则](…)**` 被整段吞成纯文本。
- **README 链接**：只改 `README.md` 的两条站内链接为 `https://github.com/fromRhein/bocchi/blob/main/rules.md` 与 `…/agent.md`；两条链接已在 README 中直接写成完整网页 URL；`renderReadmeColumn` 的相对链接兜底改写保留，对绝对 URL 无副作用。
- **棋盘缩放**：`.board` 外套 `.board-viewport`，`--zoom` 默认 1、范围 0.6~2.5；滚轮以指针、双指以中点为锚点，缩放后按棋盘新矩形比例调整 `scrollLeft/scrollTop`；双指结束 350ms 内吞掉合成 click。棋盘、补给 SVG、朝向浮层、迷雾与红点随同一变量缩放。
- **验证**：`pnpm test` 109 passed（rules 74 / bot 21 / search 8 / behavior 4 / tactics 2），`tsc` 通过；`pnpm build` 产出 `botWorker-DaXhX0HH.js` 38.05kB、`index-zFKe4zNC.css` 12.17kB、`index-DaLecPOk.js` 89.36kB；本地 `ui-check` exit 0、pageErrors []，断言 README 三星号 5、规则/工作流链接各 1、迷雾文案「战争迷雾」、开始界面按钮音 1、对局内 click 0、三次落子 rates 1.4142/0.9439/1.2599、滚轮 1→1.62、双指 1.62→2.5。
- **涉及文件**：`README.md`、`src/audio/engine.ts`、`src/main.ts`、`src/ui/markdown.ts`、`src/ui/render.ts`、`src/style.css`、`scripts/ui-check.mjs`、`public/audio/sfx/noteblock.mp3`、`agent.md`。

### 3.20 R27：对局内按钮与棋盘点击改音符盒

- **音效分发**：`NOTE_EVENTS` 加入 `click`（现为 `click/place/fortress/artillery/poison`），`flushSounds` 不再跳过规则层 `click`，统一 `audio.playNote()`；开始界面仍播普通 `click`。
- **补音避免双响**：文档级 `click` 在对局内仅对 `button, .board` 补 `playNote()`；若 `state.events` 中已有任一音符事件则跳过，保证按钮/棋盘点击都有声且每次只响一次。机器人回合 `match.locked` 不发声。
- **验证**：`pnpm test` 5 文件 109 passed（rules 74 / bot 21 / search 8 / behavior 4 / tactics 2）；`pnpm exec tsc --noEmit` 与 `pnpm build` 通过（`botWorker-DaXhX0HH.js` 38.05kB、`index-zFKe4zNC.css` 12.17kB、`index-DmolDeSk.js` 89.74kB）。按用户要求未跑本地服务器与 `ui-check`，验证后直接提交。
- **涉及文件**：`src/main.ts`、`agent.md`。

### 3.21 R28：即时制、铁路按钮拆分、移除本地双人

- **两种玩法**：`match.mode` 改为 `turn` / `instant`；开始弹窗顶部按钮切换。删除本地双人，只剩人机；旧存档 `mode !== turn` 一律拒绝并提示「旧版或即时制存档不能载入」。
- **回合制铁路拆分（R29 已被逐格立即铺设取代）**：`src/game/game.ts` 新增 `settleRailway(state)`：校验计划、铺轨、消耗本回合行动，之后仍可开炮 / 拆除；`endTurn` 在 `railPlan` 非空且未行动时先结算再换手。`renderTurnBox` 显示「铺设铁路（N 格）」与「下一回合」两个按钮。
- **即时制引擎**：`InstantState` 独立于 `GameState`；AP 按 0.5 / 1 / 1.5 每秒增长（R29 改为 0.3 / 0.6 / 1.0），双方各一个池（`ap` / `botAp`），无上限、允许小数；`tick` 每帧推进时间、AP、补给时钟、建造 / 移动 / 毒气。
- **动作与队列**：建造 / 升级 / 展开 / 拆除进 `jobs`，铁路移动进 `moves`（每 0.5 秒一格）；`payAndRun` 统一扣 AP，暂停时只入队并预扣、不执行。队列无上限，恢复按入队顺序执行，失败按 `cost` 退款；提示不暴露条数或具体操作。
- **单位上限与补给冷却**：`unitLimitReached` 统计棋盘 + jobs + 暂停队列；每方最多 3 炮兵、3 毒气。`PieceClock` 增加 `supplied`，`syncSupplyClocks` 在 `tick` 与 `afterBoardChange` 调用，失补给→重连时炮兵 / 工兵重设 5 秒、毒气与转向重设 3 秒；升级 / 爆炸 / 展开 / 转向 / 移动都补 `isSuppliedAt`。
- **即时制界面**：`src/instant/ui.ts` 负责 AP 条、暂停 / 重启 / 规则、调色板、棋子详情、建造进度、冷却条、黄点、迷雾、胜负遮罩与 0.6~2.5 缩放；销毁时移除 window 指针监听与计时器。`src/instant/bot.ts` 每 300ms 决策，优先级 fire > gasTurn > bomb > move > expand > turnArtillery > upgrade > build。
- **音效**：`bell.mp3` 用于 `playPauseNote()`（暂停 / 排队，随机 ±6 半音、不去重）；即时制按钮 / 棋盘用 `playNote`，规则、重开、取消也有反馈；开始界面仍用普通 click。
- **规则书**：`rules.md` 重写为 15 节，回合制与即时制并列，删除本地双人与旧模式条文。
- **验证**：`pnpm test` 6 文件 123 passed（rules 74 / bot 21 / search 8 / behavior 4 / tactics 2 / instant 14）；`pnpm exec tsc --noEmit`、`pnpm build` 通过：`index-DoRRYggF.js` 126.77kB、`botWorker-BvsDhpLj.js` 38.46kB、`index-UM9bIvEk.css` 15.65kB；本地 `ui-check` exit 0、pageErrors []，覆盖即时制开局 / 暂停冻结 / 排队恢复 / 空格暂停、回合制铁路拆分与缩放音效。
- **涉及文件**：`src/game/game.ts`、`src/instant/engine.ts`、`src/instant/bot.ts`、`src/instant/ui.ts`、`src/instant/instant.test.ts`、`src/main.ts`、`src/ui/render.ts`、`src/style.css`、`src/audio/engine.ts`、`scripts/ui-check.mjs`、`rules.md`、`public/audio/sfx/bell.mp3`、`agent.md`。

### 3.22 R29：音乐播放器、铁路即时化、即时制交互修复

- **音乐播放器**：新增 `src/audio/music.ts` 单例 `music`。三首 mp3 放在 `public/audio/music/`（`v0.1-(schubert-sym.9-mvt.2).mp3` / `v0.2-(shostakovich-sym.8-mvt.2).mp3` / `v0.3-(prokofiev-sym.7-mvt.2).mp3`；播放器直接显示文件名），`HTMLAudioElement` 流式播放；`audio.attachMusic(element)` 在 AudioContext 就绪后 `createMediaElementSource` 接进 `musicGain`（`MUSIC_VOLUME = 0.3`），无 WebAudio 时退回元素自身音量。`startLoops` 只保留 `open_air.mp3`，旧 `theme.ogg` 不再引用。面板固定在右下（z-index 25），含曲名、播放/暂停、上一首/下一首、可 seek 进度、音量、可拖拽列表；下一首随机且不等于当前，上一首按列表前一位置；首曲在首次用户手势后自动播放，手动暂停后不自动恢复；两种模式共用实例，回到抽签不停止。
- **R29.1 补丁**：播放器当前曲名与列表直接显示 `public/audio/music/` 下的文件名（含 `.mp3`），`Track` 只保留 `file` 单一事实源；公共 `v0.3` 由 `rozhdestvensky` 更正为 `prokofiev-sym.7-mvt.2.mp3`，与 `D:\bocchi\music` 源文件同 sha256。
- **铁路逐格即时化**：删除 `canPlaceRailway` / `settleRailway` / `GameState.railPlan`。`rules.ts` 新增 `canPickRailCell` / `canRailAt(board, player, coord, supply)` / `getRailwayCells`：格内、无铁路、无毒气、空或己方步兵系、且该格已补给。`GameState` 新增 `railsUsedThisTurn`（0~3，`startTurn` 重置，快照/导入导出带上）。回合制点一格立即铺：`pushHistory` → `railway = true` → `railsUsedThisTurn++` → `syncArtillerySupply` → `settle` → `emit("rail")`，不置 `turnUsed`，可穿插其它行动，铺满 3 格后提示；`endTurn` 只清 `buildNotice` / 压历史 / 发事件 / `startTurn`。AI 铁路候选改为单格 `getRailwayCells`（搜索取前 4 个起点），局面比较改 `railsUsedThisTurn`。即时制 `placeAt("railway")` 不建 job：`canRailAt` + AP≥1 → `addAp(-1)`、落格、`syncSupplyClocks`、发 rail 音；失败不扣点。
- **即时制交互修复**：`AP_RATE = {0:0.3, 1:0.6, 2:1.0}`，抽签文案相应改为「0.3 / 0.6 / 1.0 点/秒」。暂停中建造不再入队，而是立即 `addAp(-cost)` + `startBuildJob`，棋盘立即画半透明 `.piece.job-ghost` 与 0% 进度条；恢复后按剩余时间完成。暂停队列仍用于非建造指令，入队时立即播放一次操作音并记录在 `QueuedCommand.sound`，恢复执行时用 `events.splice(mark)` 截断重复音效；暂停面板显示真实 `state.message` 与自己的待执行列表。建造成功保持 `mode="place"` 连续建造；AP 不足或数量上限则退出 `idle` 并提示。抽签界面删除两段模式说明与思考/AP 提示，删除重复标题。
- **重启确认**：新增 `src/ui/confirm.ts` 的 `openConfirmDialog(message): Promise<boolean>`（遮罩/取消/确认，Esc 与点遮罩取消）。回合制侧栏新增「重启」，即时制「重新开始」改「重启」，两处都先确认「确定要重启对局吗？当前进度会丢失。」再 `backToDraw()`。`.confirm-overlay` z-index 60，高于 `.match-overlay` 的 50。
- **验证**：`pnpm test` 6 文件 124 用例全过（rules 74 / instant 15 / bot 21 / search 8 / behavior 4 / tactics 2）；`pnpm build` 通过（29 modules，`index.js` 135.28kB、`index.css` 18.85kB、`botWorker` 36.35kB）；`pnpm ui-check` exit 0、pageErrors []，覆盖铁路 1/3 与 3/3、即时制暂停建造 ghost/预扣 AP、连续建造、重启确认、音乐播放/暂停/随机下一首/拖拽与缩放。
- **坑**：OPS 编辑不改 mtime，Vite 会继续供旧模块；改样式/源码后 `touch` 或重启 dev server 再跑 ui-check。`.confirm-overlay` 若低于 `.match-overlay` 会按钮点不到。即时制单测点棋盘前必须先切 `mode=instant` 并抽签。`Board` 是 0 基存储、坐标是 1 基，测试直接 `board[row][col]` 会改错格，必须走 `getCell`。铁路判定重建缓存后新铁路立刻导通补给，允许沿新线连续向纵深铺。
- **涉及文件**：`src/game/rules.ts`、`src/game/game.ts`、`src/instant/engine.ts`、`src/instant/ui.ts`、`src/instant/instant.test.ts`、`src/main.ts`、`src/ui/render.ts`、`src/ui/confirm.ts`、`src/audio/engine.ts`、`src/audio/music.ts`、`src/style.css`、`src/ai/moves.ts`、`src/ai/bot.ts`、`src/ai/search.ts`、`scripts/ui-check.mjs`、三首 mp3、`agent.md`。

### 3.23 R29.2：D:\ 一键本地部署批处理

- **批处理**：新增 `D:\bocchi-local-test.bat`（纯 ASCII，位于 git 仓库外）。双击默认：定位 `%~dp0bocchi` → 检查 Node/pnpm → 仅在 `node_modules\.modules.yaml` 缺失时 `pnpm install --frozen-lockfile --prefer-offline` → `pnpm build` → 从 4173 起找空闲端口 → 独立窗口运行 `pnpm exec vite preview --host 127.0.0.1 --port <port> --strictPort` → 等端口就绪后打开 `http://127.0.0.1:<port>/`。
- **参数**：`--dev` 跳过构建直接起 5173 dev server；`--port N` 指定起始端口；`--no-open` 不打开浏览器（自动验证用）；`--help` 打印用法。服务窗口关闭即停止；主窗口只负责启动，默认 5 秒后自动退出。
- **边界**：项目/Node/pnpm 缺失、install/build 失败、指定端口占用、40 秒未就绪都会给出可读错误；`--no-open` 下不 pause，直接非零退出；路径全部加引号。
- **验证**：`cmd /c "D:\bocchi-local-test.bat --no-open --port 5199"` 完成依赖检查 + build（29 modules，`dist/assets/index-BwMJPOS8.js` 136.32kB、`index-BjIDT1QH.css` 18.85kB、`botWorker-DRyl46a9.js` 36.35kB）并起 preview；`curl` 返回 200；Playwright 抽签进入对局、160 格、音乐三行文件名正确、pageErrors []。关闭服务后无 LISTENING。
- **坑**：`shift` 会改变 `%0`，用法里的 `%~nx0` 必须先存 `SELF`；`start` 起的服务窗口会让调用它的前台命令一直等待，自动验证要用后台任务并 kill 整棵进程树；已有 `node_modules` 时 `pnpm install` 仍可能很慢，因此只在 `node_modules\.modules.yaml` 缺失时安装。

### 3.24 R30：即时制机器人彻底重写（分层实时 AI + 击杀时间竞速）

> 旧 `src/instant/bot.ts`（202 行随机优先级）已归档为 `scripts/legacy-instant-bot.ts`，只在 `src/instant/bot/match.test.ts` 里做胜率对照（`BOT_MATCH=1`）。新实现对外仍只暴露 `stepInstantBot(state)`，`src/main.ts` 的调用点没变。

**思考流程**（每 300ms 一次，`BOT_THINK_INTERVAL`）：`readWorld` → `computeFieldPair` → `makePlan`（缓存 700ms）→ 反射层有动作就执行 → 否则 `searchAction` 组合搜索 → `applyAction`。单次思考的上限由 `BOT_SEARCH_BUDGET=6` 与 `SearchOptions.startAt`（从整帧开始计时）约束。

| 文件 | 职责 |
| --- | --- |
| world.ts | 世界快照：把 `InstantState` 摊平成按格下标索引的数组（棋子 / 铁路 / 毒气 / 冷却 / 预留） |
| influence.ts | 场：铁路代价（0-1 BFS，己方铁路 0、己方补给内可铺格 1）、补给代价、双方火力覆盖、火力威胁、毒气到达时间、要塞保护 |
| legal.ts | 合法动作枚举 + 执行 + 中文描述；与引擎 `placeableCells` 的一致性由单测守住 |
| killTime.ts | 四类击杀方案耗时：爆炸（走到大本营相邻格再炸）、要塞展开、炮兵、毒气；含铺轨成本与护卫条件 |
| evaluate.ts | `score = 2.2×(对手击杀秒数 − 我方击杀秒数) + 子力差 + 0.6×行动点差 + 大本营控制差×8 − 威胁` |
| simulate.ts | 可深拷贝的 `SimState` + `tickSim` / `applySimAction`，规则全部复用 `src/game` 纯函数；`simRules` 缓存 `RuleCache`（单次推演 6ms → 0.1ms） |
| route.ts | 铁路高速路与攻城路线：把「铺轨到敌人门口」拆成可执行格子序列 |
| portfolio.ts | 组合贪心搜索：候选按静态分粗排（击杀覆盖、扫格收益、推进）→ 脚本推演 2 秒取分；存点门槛 `waitScore + 0.8`，连续存点 8 次强制出手 |
| planner.ts | 战略目标：G1 保命 > G2 防守（对手 <12s 且接触距离 ≤10）> G3 推进 > G4 骚扰 > G5 巩固 |
| opponent.ts | 对手建模 + 推演脚本（炮兵先点高价值、顺风才爆炸、沿铁路推进、建步兵、铺铁路） |
| reflex.ts | R1 补建大本营步兵 / R2 贴身爆炸 / R3 炮兵按价值开炮 / R4 毒气撤离 / R5 要塞展开 / R6 工兵拆割点 / R7 毒气转向 |

**实测（Rows=10 / 20，tier1，自对弈采样 802 次思考）**：10 行 avg 5.98ms / p95 7.98 / p99 9.59 / max 11.14；20 行 avg 8.48 / p95 12.66 / p99 13.34 / max 22.39。帧循环是 100ms（10Hz），两项都留有余量。

**验收**：对旧实现 30 局 30 胜 0 负 0 和（平均 59 秒，24.7–103 秒）；对空转对手 31 秒获胜；`pnpm test` / `pnpm build` / `pnpm ui-check` 全过。

**R30 踩坑**：
- 引擎**成功**的动作也会写 `state.message` 并 push 音效 → 机器人执行前保存、执行后还原。
- `fail()` 会写「非法操作」提示并播 invalid 音效 → 机器人一律先查合法性再执行，绝不试错。
- 拖慢百倍的元凶是 `canPlacePiece` 不带 `RuleCache`：每次落格判定都重跑整盘补给 BFS，批量判定必须传缓存。
- 只按「离目标更近」铺轨会铺出悬空铁路（步兵还在家里，上不了车）；但改成「先铺到步兵脚下」后胜率反而从 96% 掉到 12/30 —— 先量胜率再谈战术审美。
- 拿「我什么都不做」当存点基准会让门槛永远成立（推演里的对手脚本会铺中立铁路刷分）；最终采用该基准 + 连续存点 8 次强制出手。
- `Piece` 是对象身份键（`clocks: Map<Piece, PieceClock>`），克隆状态必须用 remap 表重建 clocks，否则冷却全部丢失。
- `cellIndex` 越界曾返回 0 号格而不是 -1，导致毒气 / 火力线判断读到错误棋子并抛 `TypeError`。
- 大本营两个步兵格正交相邻 → 「是不是最后一个大本营步兵」必须按爆炸范围（自身 + 上下左右）算，不能只看剩余数量。
- 测试里 `createInstantState(10,"red",1)` 机器人执**蓝**方，蓝方大本营在 (8,16)/(9,16)。

### 3.25 R31：即时制点击根治、铁路行动互斥与铺设有源、迷雾瞄准反馈、时间流逝控制器

**A. 即时制真人点击失灵（根治）**：`instantLoop` 每 100ms 全量重建棋盘与侧栏 DOM；真人按压 80–150ms 会跨过重建边界，浏览器就再不发 `click`（playwright 实测只收到 pointerdown/up）。修法是在 `mountInstant` 只创建一次的稳定 wrapper 上加手势补偿层（`src/instant/ui.ts`）：pointerdown 记录起点，pointerup 满足同 pointerId、位移 ≤8px、时长 ≤700ms 时，用 `elementFromPoint` 取「当帧」节点并派发一次合成 `click`；wrapper 在 capture 阶段吞掉原生 click，保证一次手势只触发一次。R29 没修好的原因：`scripts/ui-check.mjs` 的即时制场景全用 `page.evaluate(node.click())` 合成点击，永远不会跨重建。

**B. 回合制铁路互斥（用户新规）**：本回合铺过 ≥1 格铁路后不能再建造其它棋子，但可继续铺剩余铁路（≤3 格）与执行棋子行动。`src/game/game.ts` 的 selectPiece / placeAt / 建造高亮三处用同一判据，`src/ai/moves.ts` 两个候选枚举器在 `railsUsedThisTurn > 0` 时停发建造，`rules.md` :20 与 :50 改写。

**C. 铁路铺设要有源（两模式）**：`src/game/rules.ts` 的 `canRailAt` 增加私有 `hasRailwaySource`——目标格在己方补给内，且 ① 目标格上是己方步兵/工兵，或 ② 8 邻内有己方已补给步兵/工兵，或 ③ 4 邻内有己方铁路（空铁路也算）。bot 侧 `influence.ts` 的 railCost 与 `route.ts` 的路线 BFS 改成同样的有源种子 + adj4 扩展；规划场不要求「当前已补给」，否则铁路链会在补给边界外一步断掉、击杀时间全变 Infinity。

**D. 迷雾下炮兵开炮（B2）**：点击链路本来就是通的；真因是 R21/R25「阴影下隐藏文字」藏过头——① `src/ui/render.ts` 用 `!fogActive` 把瞄准提示 / 命中 / 取消消息全部隐藏；② fogged 分支提前 return，火力区与目标高亮都不画，玩家瞄准时棋盘毫无变化。修法：fogged 分支给落在火力区内的迷雾格加 `.fog-aim` 与 `.fog-aim-zone`（只画「能打到这里」，不标出目标），消息条件改为「非迷雾，或非幽灵且当前是人类回合」。此前 ui-check 只数 `.cell.fog`，所以一直没暴露。

**E. 建造音效（B4）**：R26 把所有建造事件塞进 `NOTE_EVENTS`（noteblock 随机音高），步兵落子与毒气共用采样。现在 `src/main.ts` 的 `NOTE_EVENTS` 只留 `["click", "place"]`，`poison / artillery / fortress / gas` 回到各自 ogg。

**F. 时间流逝控制器（B5）**：AP 档位从抽签页搬进对局，`src/instant/ui.ts` 的 `.flow-control` = `<` 减速 + 暂停/继续 + `>` 加速 + 「0.x 点/秒」；`InstantHandlers.onSpeed` 在 `src/main.ts` 调新导出的 `setInstantTier`（`src/instant/engine.ts`，同时写 tier 与 apRate）。抽签页不再有 `[data-tier]`，空格暂停保留。

**验收**：`npx tsc --noEmit`、`pnpm test`（151 passed / 2 skipped）、`pnpm build`、`pnpm ui-check`（pageErrors 空）全过。ui-check 新增场景 G（真实慢按暂停 / 建造 / 落子，AP 只扣一次）与场景 H（迷雾炮兵：瞄准提示可见、`.fog-aim-zone` 9 个、命中后目标 hp=null），场景 C 改验时间流逝控制器（tier 1→2→0→1、rate 0.6→1.0→0.3）。`BOT_MATCH=1 BOT_MATCH_GAMES=10` 对旧即时 bot 10 局 10 胜（46.3–134.8 秒）。
### 3.26 R32：界面收口、即时制提示归属与机器人纠偏

**A. 抽签页左栏**：`.match-left` 保持 `flex column; gap:14px`，删除 `.match-left .action-button.primary` 的 `margin-top:auto`（保留 `width:100%`），并加 `justify-content: space-evenly`，设置项在左栏内均匀分布，主按钮不再贴底也不再把空白堆到底部；`.match-readme-body` 加 `max-height: min(42vh, 420px)`，卡片高度随 README 收缩到约 479px（900px 高视口），左右两栏底边对齐（实测 635px），回合制开始按钮 y575、即时制 y547，未新增任何文案。

**B. 即时制提示归属**：`InstantState` 新增 `messageOwner: Player | null`。动作入口（`placeAt` / `fire` / `turnArtillery` / `turnGas` / `upgrade` / `bomb` / `expandFortress` / `demolish` / `moveAlongRail`）写 `player`；`setPaused` / `setInstantTier` 写 `humanSide`；`processJobs` / `processMoves` 写 `job.owner`；`processGas` 写毒气所属 `player`；胜负消息写 `null`。`bot/index.ts` 与 `bot/reflex.ts` 执行前后连 `messageOwner` 一起保存恢复；`main.ts` 的 `finishInstantAction` / `onPalette` 写 `humanSide`，`startInstantMatch` 清空 message 与 owner。`instant/ui.ts` 的 `renderStatus` 只显示 `owner === null || owner === humanSide` 的消息，有消息只渲染一行 `.message`，否则显示 `.instant-hint`；删除底部 `.panel.instant-help` 小字。

**C. 退出**：回合制 / 即时制的对局内按钮文案由「重启」改「退出」，确认文案「确定要退出对局吗？当前进度会丢失。」，行为仍是确认后回抽签。

**D. 点击与要塞**：`main.ts` 的 `onCellClick` 在非建造 / 开炮 / 移动 / 拆除分支中，若再次点击同一己方棋子则清空 `selected` / `mode` / `placeChoice`；点其它己方棋子照旧选中。要塞未展开时始终显示「展开（2 点）」按钮，`disabled = !(建成满 10 秒 && AP≥2)`，已展开不显示；按钮旁的 note 说明剩余等待秒数。

**E. 机器人纠偏**：`legal.ts` 的 `BUILD_CHOICES` 删除 `barrier`，`planner.ts` 的防守 / 骚扰偏好同步删除，机器人不再建造屏障。工兵升级要求 8 邻内至少有一个可拆目标（敌单位脚下的铁路或任意屏障），没有目标就不升级。铁路不再全盘枚举：`enumerateActions(state, world, railTarget)` 只产生指定格的候选，`portfolio.railAllowed` 还要求 `route.nextRail` 正好是该格、`AP≥3`、`route.remaining≤6`、该格 3 格内有己方步兵 / 工兵 / 炮兵；`routeBonus` 从 30 / 8 降到 12 / 3。30 秒实时实测：蓝方步兵 2→11，铁路 0、屏障 0、工兵 0，玩家侧栏不出现机器人消息。

**F. 音乐顺序**：删除 `shuffleHistory`，`next()` 取 `order` 中当前曲目的下一位置（末尾回绕），`autoNext` 继续调 `next()`，`prev()` 反向回绕；拖拽只改 `order`，下一首 / 上一首立即按新顺序计算。实测 v0.1 → v0.2 → v0.3 → v0.1，上一首回到 v0.3。

**验收**：`pnpm test` 154 passed / 2 skipped（新增即时制消息归属、铁路门槛、工兵升级门槛用例）；`pnpm build` 40 modules（index-B7vfWptv.js 176.63kB、index-gJ9-BBTk.css 19.82kB、botWorker-D6S2hB3c.js 37.08kB）；`pnpm ui-check` exit 0、pageErrors=[]（退出文案、音乐顺序、即时制单行提示、同格取消、要塞禁用 / 可用展开、无 `.instant-help` 均已断言）。

**踩坑**：ui-check 场景 C 偶发「按压目标不可见」，复现时 4 个 hint 均可见，重跑即过，判定为 DOM 每 100ms 重建的竞态；`src/ui/render.ts` 的「退出」在 HEAD 里已是最终值，本轮实际无 diff；`messageOwner` 必须在每个动作入口先写，否则 `fail()` 的提示会沿用上一条归属；机器人铁路门槛要同时卡 AP、剩余段长度与附近有己方单位，只卡其中一项仍会空铺。

### 3.27 R33：开始弹窗 3:4、同格取消、即时制攻击范围与朝向浮层

- **开始弹窗 3:4**：`.match-card.draw` 改为竖版 `width: min(calc((100dvh - 56px) * 0.75), calc(100vw - 40px), 600px); aspect-ratio: 3 / 4; max-height: calc(100dvh - 40px)`；`.match-columns` 由左右两列改单列 `grid-template-rows: auto minmax(0, 1fr)`，DOM 不变。`.match-left` 去掉 `space-evenly`，设置项紧凑置顶；`.match-readme` 改上边框，`.match-readme-body` 取消 42vh 上限并内部滚动；删除 `@media (max-width:1000px)` 双列覆盖，760px 以下改 `aspect-ratio:auto` 并整卡滚动。1440×900 实测卡片 600×800（比例 0.750），README 在设置区下方滚动，未新增文案。
- **同格取消**：`src/ui/render.ts` 的 `renderMenu` 删除「取消」按钮；`src/game/game.ts` 的 `handleCellClick(state, coord, fromBot = false)` 在打开菜单前判断 `state.menu` 与点击坐标相同 → `clearSelection` + 清 message + 返回；`fromBot` 为真时跳过，避免 `applyBotMove` 重放炮兵移动后的免费转向时先清掉菜单（R33 曾因此让 `bot.test.ts` 的「移动后免费转向」失败）。即时制 `src/instant/ui.ts` 的 `renderSelection` 删除三处「取消 / 取消选择」按钮；`src/main.ts` 的 `onCellClick` 在开炮 / 移动 / 拆除模式点当前棋子退回 idle；`onPalette` 点击当前建造按钮退出建造。
- **即时制攻击范围**：`gasPathCells` 从 `src/ui/render.ts` 抽到 `src/game/effects.ts` 导出；`src/instant/ui.ts` 的 `render()` 只在选中己方、已补给、未瘫痪的单位时算 `zones`：炮兵 `artilleryZoneCells` → `.fire-red|.fire-blue`，毒气 `gasPathCells` → `.zone-gas`；`renderCell` 接收 zones，迷雾格因提前 return 不泄露。
- **即时制朝向浮层**：`InstantState` 增 `pendingPlace: Coord | null`（初始 null，胜负清空）；`src/main.ts` 的 place 分支对炮兵 / 毒气只校验 `placeableCells` 与 AP 后设锚点，不立即 `placeAt`；`src/instant/ui.ts` 新增 `renderPlaceOrientation`，复用 `.orient-layer / .orient-tip / .orient-arrow / .orient-cancel`，炮兵 4 箭头、毒气 8 箭头，箭头点击才写 `orientation / facing` 并 `placeAt`；侧栏不再有方向按钮，成功建造仍保持连续建造。
- **验证**：`pnpm test` 13 文件 11 passed / 2 skipped，154 passed / 2 skipped（含 fromBot 回归；另一次全量因另一会话 3D 渲染占用 CPU 出现 search 超时抖动，单独重跑与低负载复跑均通过）；`pnpm build` 40 modules（index-qr6YK-99.js 178.48kB、index-BX3ew4cr.css 19.83kB、botWorker-CYu6Ei6b.js 37.20kB）；`pnpm ui-check` exit 0、pageErrors=[]，新增断言：开始卡 600×800 比例 0.75、回合制菜单取消按钮 0 且同格再点关闭、即时制炮兵 4 箭头 / 火力区 12 格 / 无取消按钮、毒气 8 箭头 / 范围 1 格。
- **涉及文件**：`src/style.css`、`src/ui/render.ts`、`src/game/game.ts`、`src/game/effects.ts`、`src/instant/engine.ts`、`src/instant/ui.ts`、`src/main.ts`、`src/ai/moves.ts`、`scripts/ui-check.mjs`、`agent.md`。

### 3.28 R34：第二版 3D 并入主程序（v0.3，战场特效版）

> R35 起 3D 是唯一对局渲染，标题页「3D绘图」开关已删除；迷雾/毒气改为 3 层云并支持渐隐，`fx.update` 接收真实帧间隔。本节保留 R34 当时形态。

- **目标与边界**：2D 仍是默认渲染；抽签页「3D绘图」开关在回合制与即时制都可用。3D 只是观察与输入层，`GameState` / `InstantState` 只读，操作全部回原 handlers；`src/game/rules.ts`、`src/game/game.ts`、`src/instant/engine.ts` 的规则判定一行未改。V2 素材目录 `3d/` 仅作参考，主程序自带 `public/vendor/three.min.js`（r147 UMD，607,784 bytes），无 npm 依赖、运行时不联网。
- **新增文件**：`public/vendor/three.min.js`；`src/three3d/three-loader.ts`（动态插 `BASE_URL + vendor/three.min.js`，单例 Promise）、`tex3d.ts`（程序化战场泥地/暗卡其棋盘/锈铁/珐琅/木纹/序号/虚线贴图与材质池）、`kit3d.ts`（环/圆角方/多边形挤出、梁、柱、箭头、朝向角）、`pieces3d.ts`（棋子与铁路建模）、`board3d.ts`（世界坐标、`BoardModel`、key 与格坐标换算）、`model3d.ts`（2D 状态 → `BoardModel`）、`scene3d.ts`（场景/相机/拾取/HUD/补给线/战场残骸/箭头）、`fx3d.ts`（体积雾、毒气云、爆炸、炮口焰、曳光、尘土、要塞坍塌、余烬/烟柱与焦痕）、`three3d.css`（3D 暗角）；`src/ui/view3d.ts`、`src/ui/instant3d.ts`；`scripts/ui-check3d.mjs`（无截图 3D 冒烟）、`scripts/shot3d.mjs`（临时截图，产物 `preview3d/` 不入库）。
- **开关与挂载**：`VERSION_LABEL` 改为 `V0.3 测试版`。抽签页战争迷雾行下方新增 `input[data-use3d=toggle]`（label `.use3d-toggle`，文案「3D绘图」，两种模式都显示，默认 `match.use3d=false`）；`onUse3dChange` 只在 `phase==="draw"` 时生效。3D 场景只在 `match.use3d===true && match.phase!=="draw"` 时挂载，抽签页始终 2D；回合制 `mountGame3D` 内部先 `mountGame`，3D 就绪后给 `.app` 加 `use-3d`，`.app.use-3d .board` 改 `visibility:hidden; pointer-events:none`，画布叠在 viewport 上。2D 的滚轮与触摸 pointerdown 回调在 `closest(".app.use-3d")` 命中时直接 return，避免双份缩放。退出/重开先 `view.destroy()`，销毁 renderer、rAF、fx 粒子与监听并清 `window.__bocchi3d`；再次进入重新建场景。
- **标题页与手机横屏（需求 4）**：`.match-card.draw` 横版 4:3，`width: min(calc((100dvh - 56px) * 4 / 3), calc(100vw - 40px), 1040px)`、`aspect-ratio: 4 / 3`；`.match-columns` 为 `minmax(0, 4fr) minmax(0, 3fr)`，左设置、右 README，footer 跨两栏；未新增文案。≤760px 回落单列。新增 `@media (orientation: landscape) and (max-height: 560px)`：卡片 `width: calc(100vw - 12px)`、`height: calc(100dvh - 12px)`、`aspect-ratio: auto`，两栏 1.12fr/0.88fr、gap 12，压缩 padding 与字号，README 独立滚动；844×390 实测卡片 832×378、两栏 441/347、`leftScroll` 333=333 无溢出。1440×900 卡片 1040×780（1.333）。
- **音乐顺序**：`TRACKS` 定义不动，`order` 初始改 `[2, 1, 0]`，`init()` 先 `this.index = this.order[0] ?? 0` 再 `loadTrack`，首曲 v0.3-(prokofiev-sym.7-mvt.2)，下一首 v0.2-(shostakovich-sym.8-mvt.2)。
- **相机（需求 8）**：`PerspectiveCamera(fov=34, near=0.5, far=400)`，`camera.up=(0,0,-1)`，方位固定，只改俯仰与距离。全瞰 `FIT = max((rows*1.5+1.7)/tan(fov/2), (cols*1.5+1.7)/(tan(fov/2)*aspect))`，保证整盘可见。`t∈[0,1]`：`dist = FIT/(1+t*3.2)`，`elev = 90° - t*38°`（放大时俯角减小）。`t<=0.02` 强制 `pan=0`；放大后拖动按距离换算世界 x/z，夹紧 `limitX = max(0, cols*CELL/2 + CELL*0.2 - halfW*0.72)`、z 同理。滚轮 `targetT = clamp(targetT - deltaY*0.00115, 0, 1)`；触摸双指按距离比例缩放、单指拖动；指针总位移 >6px 不算点击。
- **坐标与棋子（需求 1、2）**：`CELL=3.0`，格 `(row,col)` → `x=(col-(cols+1)/2)*CELL`、`z=(row-(rows+1)/2)*CELL`，row 增大朝屏幕下方。棋子外径 2.0，普通高 0.80，要塞 1.20，铁路轨面 0.13，所有落地件 minY=0。八类语义严格对齐 2D 图标：步兵空心环 + 8 肋、工兵环 + 顶部铲形、屏障交叉 X 梁、炮兵按 V2 恢复为两条平行漆杆（`horizontal` 沿 X / `vertical` 沿 Z，不再有炮管/炮架/护盾）、毒气按 V2 恢复为 V 形漆墙（facing 八向，不再有罐体/阀门）、要塞 2.4 方板 + 城齿 + 序号贴片、铁路按四邻拼直/弯/T/十字。阵营色用珐琅/漆面：红基色 `#70160e`、蓝 `#0a1c42`，roughness 0.55、metalness 0.08；断补给去饱和，毒气瘫痪罩绿色半透明，大本营步兵脚下同色环。
- **迷雾与毒气（需求 2、4）**：观察者为人类方（`match.humanSide` / `instant.humanSide`），fogged 判定与 2D 完全一致 `!supply[viewer].has(key) && !(piece.owner===viewer)`。fogged 格不再铺平面，改 `fx3d` 的 5 层程序化云 Sprite：色 `#07090c`，y=0.08 起每层 +0.42，scale 4.9-6.0、xz ±1.5，opacity 0.66/0.56/0.46/0.36/0.27，`depthTest=false`、renderOrder 24，逐帧漂移呼吸；格内棋子、铁路、毒气不渲染，黑雾完全遮住。毒气格同样用 5 层云 Sprite（`#4f8a36`，y=0.2 起每层 +0.4，scale 4.8-5.8、xz ±1.3，opacity 0.74→0.34，renderOrder 20），新建毒气格先 `gasBurst` 再转常驻云。有雾时补给线只画观察者一侧。
- **补给线（需求 6）**：直接取 `computeSupplyLinks` 的 `from/to/player/kind`，在 y=0.42（高于轨面 0.13、低于棋子顶 0.80）铺宽 0.40 的带状虚线，从棋子中心到中心穿过单位内部；红方 `#e3482f`、蓝方 `#3d78e6`；纹理 `offset` 沿路径流动，速度 1.6，`renderOrder=6`、`depthWrite=false`。
- **提示、进度与朝向（需求 5、7）**：hint 黄 `0xffd34a`、target 红/蓝、fire 区半透明、gas 区绿、picked 白环均贴地；`readyActionCells` 命中格在 y=1.32 放黄色球（`0xffdd6a`）并脉动；即时制 job 在 y=1.5 画 1.6×0.18 底 + 1.5×0.1 红 `#b5483c` 填充，冷却在 y=1.34 画 1.5×0.14 底 + 1.4×0.08 绿 `#2f8f4e` 填充，均 billboard；AP 条仍在侧栏。朝向箭头为挤出箭头网格（长 1.0、宽 0.6、厚 0.07），放在锚点四周一格外 y=0.62，hover 放大；炮兵四向、毒气八向，中心 × 取消，贴边按 2D 规则翻面。
- **战场氛围（需求 3）**：棋盘外桌面改程序化焦土贴图（240×240、repeat 46），棋盘贴图改暗卡其 + 焦斑/污渍/磨边（基色 84），四边加 14 个焦坑、32 个沙袋、24 根木桩与两道铁丝网、6 个烧焦树桩、5 个弹药箱、26 枚黄铜弹壳；灯光 hemi .36 / key 1.55 / rim .9 / fill .18，toneMappingExposure 0.85，背景 `#090b0d` 与 `FogExp2(0.0045)`；`.app.use-3d .board-viewport::after` 加内阴影 + 径向暗角。地面与棋盘只保留纹理、残骸和阴影，不再铺会看成水洼的平面焦痕圆片。
- **战斗特效（需求 6）**：`scene3d.spawnTransitions(previous, next)` 对比前后 `BoardModel` 触发 `fx3d`：棋子消失 → 爆炸（多层火球/火光/火星/烟柱/冲击环/焦痕/碎片，`blastScale` 按兵种 0.68-1.15），若 3 格内同行同列有敌方炮兵再补炮口焰与曳光；hp 下降 → 命中火花；同类型同阵营 3 格内新出现 → 移动尘土；要塞 expanded false→true → 四块墙在格内坍塌；新增毒气 → `gasBurst`；新增铁路 → 尘土；新棋子 → 落地尘。`tick` 每帧 `fx.update(delta)`，`destroy` 释放全部 Sprite/几何/贴图。
- **炮兵直射（主程序修改 4）**：回合制在 `turnHandlers.onCellClick` 判断「`state.menu.options` 含 `fire`、菜单棋是己方炮兵、目标在 `artilleryTargets(...)` 内」，先 `chooseAction(state,"fire")` 再 `handleCellClick(state, coord)`；`renderMenu` 跳过 `fire`，行动菜单不再有「开炮」。即时制在 `instantHandlers.onCellClick` 判断「选中己方 idle 炮兵且 `fireTargets(...)` 含目标」，直接 `finishInstantAction(fire(...))`；`renderSelection` 已删「开炮」。弹药、误伤、遮挡、免费开炮计数等规则一律未改。
- **回退**：`mountScene3D` 加载 three 或建 WebGLRenderer 失败时只 `console.warn("3D 场景初始化失败，保持 2D")` 并移除 `use-3d` 类，2D 棋盘立即可用；`failed` 标记阻止同一视图内反复重试，重新进入对局会重挂。
- **验证**：`pnpm test` 13 文件 11 passed / 2 skipped，154 passed / 2 skipped（另一次与 3D 截图并发时出现 rule 与 bot 超时，单独重跑通过，属 CPU 竞争）。`pnpm build` exit 0，51 modules（`index-B1Kmjxfi.js` 231.92kB、`index-B6d1RwrQ.css` 21.46kB、`botWorker` 37.20kB），`tsc --noEmit` 通过。`BOCCHI_PORT=4179 node scripts/ui-check3d.mjs` exit 0：版本 V0.3、卡片 1.333、3D 开关默认关、2D 160 格、音乐 v0.3→v0.2、首帧 pieces8/fogged0/links2/calls189/triangles14296/smokeColumns20、pan0、滚轮 0.321、放大后拖动、缩回全瞰、点 3D 步兵得 `["bomb","upgrade"]`、回合制炮兵 palette→hint→arrows5→箭头落子、退出画布移除、迷雾 pieces4/fogged152/links1/fogClouds760/calls905、即时制 palette→place→hint→arrows5→箭头落子；pageerror/console.error 均空。`pnpm ui-check` exit 0、pageErrors=[]（「开炮按钮已移除」0、迷雾中直接点目标 hp→null、即时制直接点目标 hp 1→null）。截图脚本 15 张无 pageerror：棋盘/模型特写/毒气/炮兵/爆炸/要塞坍塌/浓雾/手机横屏均人工核对。
- **涉及文件**：`src/main.ts`、`src/ui/render.ts`、`src/instant/ui.ts`、`src/style.css`、`src/audio/music.ts`、`scripts/ui-check.mjs`、`scripts/ui-check3d.mjs`、`scripts/shot3d.mjs`、`src/ui/view3d.ts`、`src/ui/instant3d.ts`、`src/three3d/*`、`public/vendor/three.min.js`、`agent.md`。

### 3.29 R35：3D 本体、毛玻璃 HUD 与雾消散动画

- **目标与边界（m03567）**：把 3D 从「可选观察层」提升为对局本体；标题页删掉「3D绘图」开关，进入对局即 3D。2D 棋盘只保留为 WebGL 初始化失败的回退，正常对局不显示；2D 的侧栏 DOM 仍复用，但外观全部改为浮在战场上的毛玻璃 HUD。规则层 `rules.ts` / `game.ts` / `instant/engine.ts` 一行未改。
- **强制 3D（需求 2）**：`src/main.ts` 删 `MatchView.use3d` 与 `onUse3dChange`；`mountInstant3D` 去掉 use3d 参数。`src/ui/render.ts` 删标题页 checkbox（原 :834-846）与 `GameHandlers.onUse3dChange`。`src/ui/view3d.ts` 的 `sceneWanted(match) = match.phase !== "draw"`；`src/ui/instant3d.ts` 挂载即建场景。场景就绪后才给 `.app` 加 `use-3d`，失败时 `console.warn` 并保持 2D。
- **毛玻璃 HUD（需求 1）**：`src/style.css` 末尾 R35 块把 `.app.use-3d` 设为 `padding:0`、背景 `#090b0d`，`.layout` / `.board-viewport` 绝对铺满；`.side` / `.instant-side` 绝对定位右上、宽 312、`max-height:calc(100dvh - 24px)`、`backdrop-filter:blur(18px) saturate(1.12)`、暗橄榄渐变 `rgba(38,43,38,.7)→rgba(11,14,13,.62)`、1px `rgba(218,213,192,.22)` 边、16px 圆角与内外阴影；palette、行动按钮、消息、即时制 AP/进度条、结束遮罩统一浅色玻璃 + 金色高亮，主按钮橄榄绿。桌面面板只占内容高（约 312×332），棋盘不再被整栏挤窄。
- **手机布局**：`@media (max-width:900px) and (orientation:portrait)` 改底部抽屉 `left/right/bottom:8px`、`max-height:44dvh`；`@media (max-width:900px) and (orientation:landscape)` 改右侧 304px 竖栏。注意两条媒体查询顺序：后写的 portrait 规则会覆盖先写的 landscape，portrait 必须显式带 `orientation: portrait`。
- **相机让位**：`src/three3d/scene3d.ts` 新增 `SceneOptions { insetRight?: () => number; insetBottom?: () => number }`，`mountScene3D(host, initial, callbacks, options)`。`fitDistance()` 用 `usableWidth=max(220,hostWidth-insetRight)`、`usableHeight=max(200,hostHeight-insetBottom)`；`updateCamera` 用 `worldPerPixel=(2*dist*tan(FOV/2))/hostHeight` 把 `insetRight/2`、`insetBottom/2` 换算成相机偏移，棋盘居中于 HUD 之外的可视区。桌面 insetRight=336；手机竖屏 bottom=`min(46vh,380)`；手机横屏 right=320，`view3d` 与 `instant3d` 共用同一组判定。
- **雾/毒气渐隐（需求 3）**：`src/three3d/fx3d.ts` 把云拆成环境 `Cloud` 与 `EffectCloud`（material/key/rows/cols/baseOpacity/baseScale/fade/target）。`setClouds` 同尺寸按 key 差分：旧 key `target=0`，新 key 以 `opacity=0, scale=baseScale*0.55, fade=0, target=1` 淡入；尺寸变化才整体清空。`advanceCloud` 用 1.05s 显 / 1.3s 隐推进 fade，smoothstep 后 opacity=`baseOpacity*eased`，fog scale=`baseScale*(0.55+0.45*eased)`，gas 再乘脉动；`fade=0 && target=0` 时移除并 dispose。层数从 5 降到 3 控制性能：fog `[0.78,0.68,0.56]`、y .1/.68/1.26、scale 5.4-6.4、xz±1.5；gas `[0.8,0.7,0.58]`、y .24/.76/1.28、xz±1.3；`renderOrder` 24/20，`depthTest=false`。
- **真实时间与低帧率**：`scene3d.tick` 先取 `rawDelta`，再用 `delta=min(0.05,rawDelta)` 推进粒子，并把 `rawDelta` 传给 `fx.update(delta, rawDelta)`；`Fx3DHandle.update: (dt, fadeDt?)` 只在雾/毒气淡入淡出时用 `cloudStep=min(1,max(0,fadeDt))`。这样无头浏览器 rAF 只有 2-3 帧/2.4s 时，1.05s 渐显仍按真实时间完成，不会把动画拖成几十秒。
- **异步生命周期**：`mountGame3D` / `mountInstant3D` 增加 `disposed`；`destroy()` 置位并清场景。WebGL 挂载 Promise 在 destroy 后才 resolve 时直接 `handle.destroy()`，不把已卸载视图重新标成 `use-3d`。
- **调试字段清理**：最终 `info()` 只保留 `fogOpacity/gasOpacity` 等可观测值，临时 `fogFade/gasFade/fogBase/gasBase/updateCalls/lastDt` 与 `scripts/fade-debug.mjs` 已删除；`scripts/shot3d.mjs` 的截图超时设为 90s，雾放大滚轮从 -650 改 -420，避免无头 SWIFTSHADER 全屏雾过绘制超时。
- **验证**：`pnpm build` exit 0，51 modules（`index-CRfSsu4v.js` 233.073kB、`index-uIQgcnin.css` 26.472kB、`botWorker-CYu6Ei6b.js` 37.201kB）；`pnpm test` 13 文件 11 passed / 2 skipped，154 passed / 2 skipped。`BOCCHI_PORT=4179 node scripts/ui-check3d.mjs` exit 0：标题页 0 个 3D 开关、对局 160 格 + canvas + `use-3d`、音乐 v0.3→v0.2、首帧 pieces8/fogged0/links2/calls202/triangles14504、滚轮/拖动/缩回、点 3D 步兵、炮兵 arrows5→horizontal、毒气 gasClouds3→0 且 gasOpacity 峰值约 0.69、迷雾 fogged152/pieces4/links1/fogClouds456/fogOpacity约0.67/calls约616/triangles约9978、即时制落子成功；pageerror 与 console.error 均空。`BOCCHI_PORT=4180 node scripts/shot3d.mjs` 15 张全部成功、pageerrors []，人工复核桌面 HUD、手机横屏右侧栏、浓雾与雾放大。
- **退役说明**：旧 `pnpm ui-check` 是 2D DOM 点击流程，3D 成为默认后 `.cell` 不可点击，已不再作为 R35 验收；2D 回退实测：拦截 `vendor/three.min.js` 后 `use-3d=false`、canvas=0、160 个 `.cell` 可见、棋盘 1084×679、仍可正常落子（棋子 8→9）；控制台只有预期的「3D 场景初始化失败，保持 2D」警告。
### 3.30 R36：启动预载页（3D 引擎与音效先落地）

- **目标（m04096）**：进入主程序前先显示全屏加载页；3D 引擎与全部音效真正下载完成后才挂标题页；加载页下方有进度条，进度条下方实时显示下载速度（B/s、KB/s、MB/s）。3D 模型全部是程序化几何，没有独立模型文件，因此「3D 就绪」由 `three.min.js` 下载并执行成功代表。
- **页面与驱动**：`index.html` 内联 `#boot`（深色战场渐变/噪点/雾团、毛玻璃卡片、`BOCCHI · FIELD ASSEMBLY`、标题「正在部署战场」、说明、进度条、状态与已加载字节、下载速度、错误面板）；卡片底部顺序为说明 → `.boot-track` → `.boot-meta` → `.boot-rate`，速度单独一行在进度条下方。`src/boot/boot.ts` 的 `runBoot(onReady)` 负责预载，进度按引擎 0.9 / 音效 0.1 加权；`paint` 以 100ms 节流写 `#boot-fill`、`#boot-status`、`#boot-bytes`、`#boot-speed`，速度用 1.1s 滑动窗口和 `formatRate` 实时换算；完成后 `boot--done` 淡出 420ms 再移除，成功后才调用 `startApp`。
- **真加载**：`src/three3d/three-loader.ts` 的 `preloadThree()` 用 `fetch(BASE_URL + "vendor/three.min.js", { cache: "force-cache" })` + `ReadableStream` 流式读取并按 `THREE_BYTES = 607790` 计数，Blob + `<script>` 执行后清理 URL，缓存 Promise 供 `loadThree()` 复用；`disable3D()` 支持 2D 回退。`src/audio/engine.ts` 导出 `PRELOAD_AUDIO`：`ambient/open_air.mp3` + 全部 `SFX_FILE` + `noteblock.mp3` + `bell.mp3`，共 21 个，boot 并行 fetch；配乐仍由 `music.ts` 流式播放，不计入本次预载。单个音效失败只 `console.warn` 并继续；3D 引擎失败显示错误面板「重新加载 / 以 2D 继续」。
- **首帧与背景**：`src/main.ts` 删除顶部 `music.init()`，改为 `runBoot(startApp)`，`startApp` 内才 `music.init(); mountTurnView(); redraw()`；`src/ui/view3d.ts` / `src/ui/instant3d.ts` 挂载时给 `.app` 加 `scene-booting`，`src/three3d/three3d.css` 让背景为 `#090b0d` 且 `.board` 隐藏，3D ready 后移除，避免标题页下 2D 棋盘闪出。
- **验证**：`pnpm build` exit 0，53 modules（`index-TxPwBT4o.js` 237.58kB、`index-CRIdfSWp.css` 26.57kB、`botWorker-CYu6Ei6b.js` 37.20kB）。`pnpm test` 154 passed / 2 skipped。冷缓存 + 450KB/s 限速实测：`正在缓存音效 0/21`、已加载 605KB、90%、593KB/s，`#boot-fill` 宽 338.39px，`.boot-rate` 位于 `.boot-track` 下方；随后标题 `boot:false / sceneBooting:true / board hidden`，开局 `use3d:true / canvas:1 / calls:196`。阻断 `vendor/three.min.js` 时错误面板显示「3D 引擎没有成功启动：Failed to fetch」，点「以 2D 继续」得到 `cells:160 / canvas:0 / use3d:false / board visible`；pageErrors []，仅预期 `net::ERR_FAILED`。`BOCCHI_PORT=4179 node scripts/ui-check3d.mjs` exit 0：版本 V0.3、卡片 4:3、无 3D 开关、160 格回退、音乐 v0.3→v0.2、首帧 pieces8/calls201/triangles14548、炮兵 arrows5→horizontal、毒气 gasClouds3→0、迷雾 fogged152/fogClouds456/fogOpacity0.669、即时制落子；失败 []、pageerror []、console.error []。
- **踩坑**：`.boot-fill` 原 `transition: width 0.18s` 在冷缓存首帧测得 computed width 仍为 0，截图看起来像空进度条；已改为 0.09s。`scripts/ui-check3d.mjs` 的 `openTitle` 与 `scripts/shot3d.mjs` 都先等 `#boot` detached 再找标题，慢网时才不会在加载页上误点。
- **涉及文件**：`index.html`、`src/boot/boot.ts`、`src/three3d/three-loader.ts`、`src/audio/engine.ts`、`src/main.ts`、`src/ui/view3d.ts`、`src/ui/instant3d.ts`、`src/three3d/three3d.css`、`scripts/ui-check3d.mjs`、`scripts/shot3d.mjs`、`agent.md`。

### 3.31 R37：标题页黑场与音效 MP3

- **标题页黑场**：`src/ui/render.ts` 把 `bot-turn` / `fog-bot-turn` 只用于 `phase === "playing"`，避免标题页因初始 `locked=true` 被 `.app.bot-turn .action-button` 灰掉；`src/style.css` 新增 `match-card.draw` 暗色玻璃主题（近黑渐变、暖白正文、金色选中态、铜金主按钮、暗色 README 分隔线），并用 `.match-overlay:has(.match-card.draw)` 压暗遮罩。桌面 1040×780、横屏 832×378、竖屏 367×760 均无溢出。
- **音效 MP3**：`public/audio/sfx/*.ogg` 与 `ambient/open_air.ogg` 全部用 ffmpeg `libmp3lame` 128k / 44.1kHz 转成 mp3（20 个音效 + 1 个环境音）；`src/audio/engine.ts` 的 `SFX_FILE` / `NOTE_FILE` / `BELL_FILE` / `PRELOAD_AUDIO` / 环境音 URL 改为 `.mp3`；`make-sfx` / `make-ambient` 生成器与 `sfx-check` / `audio-probe` 同步。浏览器 `decodeAudioData` 逐个验证 21 个文件均成功，`canPlayType("audio/mpeg")` 返回 `probably`。旧 `music/theme.ogg` 已移除（R37，未引用）。
- **验证**：`pnpm build` 53 modules（`index-DPEFR-T2.js` 237.63kB、`index-DMpeMqOT.css` 28.70kB）；`pnpm test` 154 passed / 2 skipped；Playwright 三档尺寸截图与计算样式：卡片近黑背景、开始按钮 `opacity:1`、无横向/纵向溢出、pageerror / console.error 空。截图 `preview3d/30-title-black.png` / `31-title-black-landscape.png` / `32-title-black-mobile.png`。
- **涉及文件**：`src/style.css`、`src/ui/render.ts`、`src/audio/engine.ts`、`scripts/make-sfx.mjs`、`scripts/make-ambient.mjs`、`scripts/sfx-check.mjs`、`scripts/audio-probe.mjs`、`public/audio/**`、`agent.md`。

### 3.32 R38：3D 视觉修复与播放器深色化

- **目标（m04610、m04689、m05105）**：修掉机器人红点偏移、受损要塞浮空、恢复 V2 棋子锈迹、要塞序号 V2 字体居中放大，补回要塞保护范围并加强炮兵/毒气范围；播放器按钮改用 SVG、去掉 emoji，面板改黑底。规则层 rules.ts / game.ts / instant/engine.ts 未改。
- **红点**：根因在 src/ui/render.ts:884-904 每次 render 重建 .bot-cursor 时先按 2D 格子定位，src/ui/view3d.ts:58-70 随后改写成 3D 投影，而 src/style.css 的 .bot-cursor 带 left/top 0.18s 过渡，截图会拍到红点从 2D 位置飞向 3D 的中途。修法是只在 3D 下禁用过渡：.app.use-3d .bot-cursor { transition: none; }。实测 screenOf(5,8) 为 [518.9017,417.6404]，红点中心 [518.891,417.625]，误差小于 0.02px。
- **受损要塞**：src/three3d/pieces3d.ts 的 breached（hp<2）既移除北墙，也跳过北侧三个 merlon，避免垛口悬空；塔身从 y .56 降到 .54，cap 从 .90 降到 .88，scorch y .262、crack y .264，全部贴住 base 顶面。近景确认墙头不再浮空。
- **V2 锈迹**：src/three3d/tex3d.ts 移植 3d/v2 的 iron/paint/steel/brass/olive/wood/rope 采样器与 bakeSurface（颜色+roughness+normal），createMaterials 改用 v2Material；iron .56/ns1.05、paint .04/ns.42、steel .78/ns.85、brass .86/ns.70、olive .06/ns.90、wood .02/ns.75、rope 0/ns.90，paint 取 V2 红 [85,24,14]→[113,36,23]、蓝 [19,39,71]→[31,61,107]。
- **要塞序号**：保留 V2 的 1024 canvas、Bahnschrift/DIN Alternate 700、暗底 (522,534)+亮面 (512,522)、64 个缺口、14 条划痕；serialTexture 初始字号 980，按 measureText 宽度超过 970 时以 20 递减（下限 380），使单字尽量撑满；pieces3d 的序号平面从 1.86 放大到 1.96，位置 (0,.264,0)，transparent / roughness .82 / metalness 0 / depthWrite false / polygonOffset -2 / renderOrder 3。完整与受损要塞近景均确认数字居中并填充底面。
- **范围提示**：src/three3d/scene3d.ts 新增 stripeCache、stripeMaterial、zoneBorder；protection 由 .08 提到填充 .17 + 边框 .58（红 0x9a3b30、蓝 0x2f5c99），fire 填充 .64 + 边框 .55 并加 45°条纹（红 0xc0392b、蓝 0x2c5fd0），gas 填充 .62 + 边框 .55 并加 -45°条纹（绿 0x2f9448）；边框 y .065、填充 y .04。实测要塞 8 邻保护圈、炮兵红条纹、毒气绿条纹都清晰可见。
- **播放器（m05105）**：src/audio/music.ts 新增 musicIcon(name)（music / prev / play / pause / next / close / grip），用 createElementNS 建 24×24 SVG，stroke=currentColor、stroke-width 1.9，play/pause/prev/next 用 currentColor 填充；播放器启动按钮、暂停/播放、上一首/下一首、关闭、列表 grip 全部换成 SVG，按钮不再有 emoji 文本并补 aria-label。src/style.css 追加黑玻璃播放器主题（linear-gradient(158deg,#171c1a,#090b0a 72%,#050606)、暖白文字、金铜描边、金色播放键与滑块），后置覆盖原浅色规则。桌面、390×844 竖屏、844×390 横屏均实拍：竖屏面板 374×291、横屏 320×273，无横向/纵向溢出，面板内 7 个 SVG。
- **验证**：pnpm build exit 0，53 modules（index-C-0FwnDP.js 244.00kB、index-BYKcTJaT.css 30.54kB、botWorker 37.20kB）；无浏览器并发时 pnpm test 13 文件 11 passed / 2 skipped，154 passed / 2 skipped（此前 10 failed 全是截图并发抢 CPU 导致的 bot/search/tactics 超时，单独重跑全过）；BOCCHI_PORT=4179 node scripts/ui-check3d.mjs exit 0：版本 V0.3、标题卡 1.333、无 3D 开关、160 格回退、首帧 pieces8/calls207/triangles14632、炮兵 arrows5、毒气云 3 后淡出、迷雾 fogged152/fogClouds456/fogOpacity .669、即时制落子；失败 []、pageerror []、console.error []。截图 preview3d/46-cursor-fixed.png、47-player-dark.png、48b-fortress-crop.png、50-intact-serial.png、51-breached-serial.png、53-player-mobile.png、54-player-landscape.png。
- **涉及文件**：src/audio/music.ts、src/style.css、src/three3d/pieces3d.ts、src/three3d/scene3d.ts、src/three3d/tex3d.ts、src/ui/view3d.ts、agent.md。

### 3.33 R39：战场背景、补给线点击性能与可拖动 HUD

- **目标（m05461）**：补给线在点击动作时重刷导致动画卡顿；棋盘周围背景贴图重复粗糙、缩远时铁丝围栏线伸出棋盘、外围出现错误棕色圆盘；浮层操作栏可拖动，进入对局的鸟瞰要把棋盘放屏幕正中并拉远露出周围背景。规则层 rules.ts / game.ts / instant/engine.ts 未改。
- **补给线**：src/three3d/scene3d.ts 拆出 pieceSignature（rows/cols/pieces/railway/gasFilled/fogged），buildStatic(next, rebuildPieces) 仅在棋子世界变化时 clear(pieceGroup) 并重建棋子/铁路/毒气；选中、提示、火力区等点击态只清覆盖层，保留 pickables/readyDots/billboards。新增 linkPhase，tick 中 `linkPhase = (linkPhase + delta * 0.9) % 1`，所有补给线材质 offset.x = -linkPhase；重建覆盖层时沿用相位。探针点选红方步兵后 overlayBuilds 1→2、pieceBuilds 保持 1，linkPhase 从 .315 连续到 .36，不再归零。
- **背景**：src/three3d/tex3d.ts 新增 groundMacroTexture（768、ClampToEdge、唯一低频焦土/灰烬/车辙图）；原来的 256 细节贴图保留，repeat 46→18，基础颜色式降为 `52 + big*18 + low*12 + grain*11 + ash*8 - track*4`；scene3d 的 groundMaterial.onBeforeCompile 注入 `uniform sampler2D groundMacro;`，在 map_fragment 后乘 `0.58 + macroGround * 0.86` 并混入暖色，彻底打破重复方格。删除 addBattlefieldProps 内 14 个纯色 CircleGeometry 焦坑圆盘，也删除 fx3d 的 20 个远距 ambient smoke Sprite，消除误读成棕色圆盘的画面。
- **围栏**：铁丝网内缩到棋盘边缘外 0.55（原 ±2.2/±1.8），采样 `t = Math.min(1, (i + k/4) / (posts.length - 1))`，修掉最后一段越界 1.25 的问题；木桩、双层铁丝和弹壳保留，缩远时不再伸出棋盘。
- **可拖动 HUD**：新建 src/ui/hudDrag.ts 的 installHudDrag(panel)，在 aside.side / aside.instant-side 顶部插入 .hud-drag-handle（6 点 grip + “拖动”，role=button、tabindex=0），pointer capture 拖动、8px 边缘 clamp、双击或 Enter/空格复位；MutationObserver 在 render.ts 的 side.innerHTML="" 后把把手重新 prepend，避免被重建删除。src/ui/view3d.ts、src/ui/instant3d.ts 在 mount 后安装并在 destroy 时卸载；src/style.css 加深色玻璃把手、金色 hover、拖动阴影，且只在 .app.use-3d 下显示。
- **首屏相机**：src/three3d/scene3d.ts 新增 INITIAL_FIT_PADDING=1.26，fitDistance 返回 fitted*1.26；updateCamera 删除水平 shiftX，让桌面棋盘严格水平居中，仅保留手机底部抽屉的 shiftZ。初始 targetT 仍为 0，因此已经是最大拉远；实拍 1440×900 棋盘 770×462、中心 [720,450]，四周露出一圈战场。
- **手机视口**：原来的 mountScene3D 会在 host position 为 static 时写内联 relative，覆盖 .app.use-3d 的全屏绝对定位，导致 390×844 下 canvas 只有 574 高、棋盘偏上；删除该写入后，src/three3d/three3d.css 的 .app.scene-booting/.app.use-3d .board-viewport 改为 absolute inset:0; width/height:100%; max-height:none。手机实测 canvas 390×844、panel [8,474,374,362]，棋盘居中于面板上方空白区。
- **验证**：pnpm build exit 0，54 modules（index-DgCIdZAF.js 247.36kB、index-D_5yeBq0.css 31.80kB、botWorker 37.20kB）；无浏览器并发 pnpm test exit 0，13 文件 11 passed / 2 skipped，154 passed / 2 skipped；BOCCHI_PORT=4179 node scripts/ui-check3d.mjs 全绿：首帧 pieces8/calls205/triangles14856、炮兵 arrows5、毒气 3→0、迷雾 fogged152/fogClouds456/fogOpacity .669、即时制落子，失败 []、pageerror []、console.error []。截图 preview3d/60-r39-initial.png、61-r39-selected.png、62-r39-hud-drag.png、63-r39-far.png、64-r39-mobile.png。
- **CI 与线上**：首次 R39 CI run 47602877153 在 src/ai/search.test.ts 的「带随机源时开局不总是同一步」失败——6 轮随机采样恰好都撞到同一候选（该用例历史上已有同类抖动）。把采样从 6 轮提到 12 轮并注明原因（commit fda4b7d），CI run 47603744540 全绿。GitHub Pages 已更新到 R39：Playwright 线上实测 1440×900，canvas 1440×900、panel [1116,12,312,382]、handle [1127,21,290,24] 显示 flex；拖 handle 后 panel [686,142]，双击复位 [1116,12]；pageerror / console.error 均为 []，初始棋盘水平居中、四周露出一圈战场背景。截图 preview3d/65-live-r39-title.png、66-live-r39-initial.png、67-live-r39-drag.png。
- **涉及文件**：src/three3d/scene3d.ts、src/three3d/tex3d.ts、src/three3d/fx3d.ts、src/three3d/three3d.css、src/ui/hudDrag.ts、src/ui/view3d.ts、src/ui/instant3d.ts、src/style.css、src/ai/search.test.ts、agent.md。

### 3.34 R40：Windows 桌面端、启动器与联机大厅

- **目标（m00880、m00887）**：保留网页版与规则层不动，交付 Windows 桌面程序；启动器提供「联机模式 / 本地模式」；联机覆盖回合制与即时制，开局抽签定红蓝（红先），可从未完成残局开始并指定先手，悔棋需对方同意；版本不一致给出 GitHub 更新入口。版本号统一为 `src/version.ts` 的 `v0.4 公测版`。
- **桌面外壳**：`desktop/main.cjs` 启动只监听 127.0.0.1 的静态 HTTP 服务（端口 0，root=`app.getAppPath()/dist`），窗口加载 `/launcher.html`；MIME 覆盖 html/js/css/svg/png/jpg/mp3/ogg/woff2，HTML 不缓存；单实例锁；`setWindowOpenHandler`/`will-navigate` 只允许站内，https 交系统浏览器；`ipcMain.handle("bocchi:open-external")` 只接受 https 且 hostname 为 github.com。`desktop/preload.cjs` 用 contextBridge 暴露 `bocchiDesktop{isDesktop,version,openExternal,getVersion,online}`。
- **联机传输（关键环境结论）**：当前网络封掉 WebSocket 的 8083/8084，只放行 TCP 1883/8883；因此桌面端在 **Electron 主进程** 用 `desktop/online.cjs` 的 `TcpMqttClient` 走 MQTT 3.1.1 over TLS 8883，页面只通过 IPC 收发。broker 顺序 `mqttyyc.top:8883 → broker.emqx.io:8883 → broker.hivemq.com:8883 → test.mosquitto.org:8883`，连接失败自动切换、成功后重连同 broker（连续失败 2 次再换），指数重连 1s→10s，keepalive 30s，LWT 发空 retained presence，断线缓存非 retain 消息最多 64 条。网页端保留 `src/online/mqtt.ts`（WSS 8084）作为回退。`src/online/transport.ts` 的 `createTransport` 检测 `window.bocchiDesktop?.online` 走 `DesktopTransport`，否则走 WebSocket 客户端。
- **协议（`src/online/protocol.ts`）**：`TOPIC_ROOT="bocchi/v1/cn"`；`presence/<clientId>` retained、`room/<roomId>` retained、`room/<roomId>/msg`；信封 `OnlineEnvelope{v,from,fromName,to?,kind}`，kind = join/join-ok/join-reject/ready/start/command/state/undo-request/undo-answer/leave。`OnlineStart` 含 settings/hostSide/guestSide/firstPlayer/双方昵称/可选 `turnState`。
- **会话（`src/online/session.ts`）**：clientId=randomId(10)、昵称、room/role、presence 与 rooms Map、心跳 15s 重发 presence 与房主房间快照、pagehide 清残留。房主建房（open）→ 客人 join（校验版本完全一致与空位）→ ready → `beginStart` 抽签 `Math.random()` 定 hostSide、普通局 firstPlayer 红、残局用房间指定的 firstPlayer，深拷贝 initialTurnState 并 `currentPlayer=firstPlayer`。防重入判断 `room.status==="playing"`；`handleEnvelope` 用 `from===clientId` 丢弃自回显，避免房主收到自己的悔棋请求。
- **大厅（`src/online/lobby.ts` + `online.css`）**：`?online=1` 时盖 `.online-overlay`；在线玩家列表（presence，60s 过期）、开放房间列表、创建房间（模式/行数/迷雾/残局 + 先手）、房间等待页（房主开始、客人准备、离开）。残局只接受 `{mode:"turn", state, winner:null}` 且盘面行数 ≥5。版本不一致弹窗并 `openExternal(RELEASES_URL)`。
- **对局同步（`src/main.ts` + `src/online/snapshot.ts`）**：房主权威。客人把 UI 意图打包为 `TurnCommand`（select/cell/end/action/orientation/demolish/cancel/fire-at）或 `InstantCommand`（place/fire/move/demolish/turn/upgrade/bomb/expand/turn-gas/pause/speed），房主在本地状态上重放并广播全量 `state`；回合制直接替换 `state`（`applyOnlineTurnState`），即时制因视图长期持有对象引用，用 `applyInstantSnapshot` 原地改字段。即时制房主按 `instantPublishAt` 节流到 4Hz 广播，客人 `instantLoop` 不 tick 只 render。抽签后 `match.humanSide` 由 host/guestSide 决定，`maybeBotTurn` / `schedulePrefetch` / `stepInstantBot` 在联机时直接返回。悔棋走 `undo-request/undo-answer`，房主收到同意才 `undo` 并广播。
- **启动器（`launcher.html` + `src/launcher/`）**：背景 `public/launcher/beautiful-everyday.jpg`，pointermove 写 `--mx/--my` 驱动背景视差 ±13/±9px 与按钮 2.5D 倾斜；左侧 BOCCHI 衬线标题 + `v0.4 公测版` + 左下 GitHub 图标；右侧两枚毛玻璃按钮（多层渐变、backdrop-filter、hover 光泽、active 下压、click 音效）；本地 → `index.html`，联机 → `index.html?online=1`。`.github-link` 必须放在 `.stage`（不能放进带 transform 的 `.brand`，否则 fixed 相对品牌区定位）。
- **多页构建**：`vite.config.ts` 的 `build.rollupOptions.input = { main: "index.html", launcher: "launcher.html" }`（相对项目根路径，无需 `__dirname`，项目无 @types/node）；产物 `dist/launcher.html` + `dist/index.html`。
- **便携版打包**：electron-builder 因 `@electron/node-gyp` 的 git 依赖在当前网络拉不下来（TLS handshake），改用 `scripts/package-portable.mjs`：复制 `node_modules/.pnpm/electron@38.2.2/.../dist` → `release/BOCCHI-win32-x64`，`electron.exe` 改名 `BOCCHI.exe`、删 `resources/default_app.asar`，把 `desktop/*.cjs` 与 `dist/` 放进 `resources/app` 并写 `package.json{main:"desktop/main.cjs"}`，最后用 PowerShell `Compress-Archive` 出 `BOCCHI-0.4.0-win32-x64.zip`。实测打包后的 exe 能开启动器、`bocchiDesktop.isDesktop=true`。
- **踩坑**：① WebSocket MQTT 公共 broker 在本网络全部不可用，只放行 1883/8883，必须走主进程 TCP；② 安装 electron 相关包必须带 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`，否则 postinstall 下载二进制失败；③ pnpm 12 不再读 package.json 的 `pnpm.onlyBuiltDependencies`，应写 `pnpm-workspace.yaml`；④ 页面发 `Uint8Array` 给 WebSocket 会触发 TS7 的 `BufferSource` 类型错误，需 `bytes.buffer.slice(byteOffset, byteOffset+byteLength)`；⑤ 两个 Electron 实例调试必须加不同 `--user-data-dir`，否则单实例锁让第二个不启动；⑥ 联机测试点击后要等 700~1200ms 再断言状态，房主广播是异步的；⑦ 启动器按钮文案与标题页按钮重名会让 Playwright strict mode 报错，需限定在 `.online-wait` 内定位。
- **验证**：`pnpm exec tsc --noEmit` 干净；`pnpm test` 154 passed / 2 skipped；`pnpm build` 产出双页面；两个 Electron 实例走通建房/加入/抽签/回合制双向落子/即时制快照与暂停/悔棋同意；启动器截图与本地模式跳转正常；`scripts/online-check.mjs` 提供网页端两页联机冒烟。
- **涉及文件**：`desktop/main.cjs`、`desktop/preload.cjs`、`desktop/online.cjs`、`electron-builder.yml`、`pnpm-workspace.yaml`、`launcher.html`、`src/launcher/`、`src/online/`、`src/version.ts`、`src/desktop.d.ts`、`src/main.ts`、`src/ui/render.ts`、`vite.config.ts`、`package.json`、`scripts/package-portable.mjs`、`scripts/online-check.mjs`、`rules.md`、`agent.md`。

### 3.35 R41：启动器改版、联机房间能力、观战/聊天、教学模式与提示修正

- **目标（m01991）**：14 项界面/联机/教学需求 + 3 项整体问题：启动器排版与深蓝按钮、图标、本地返回主页、联机关闭回启动器、加载动画与共享背景、v0.4 配乐优先、开场动画与 Jingle、启动器/对局音量 0.7→0.3、房间密码与移除玩家、观战只读、对手红点、聊天浮窗、教学模式、可放置提示斜线、放大视角外红点隐藏。
- **启动器（launcher.html + src/launcher/）**：stage 两列（品牌 / 按钮），品牌 align-self:start、按钮区 align-self:end，实现「文字靠上、按钮靠下」；按钮改深蓝毛玻璃（--blue-face rgba(13,31,55,.62)），保留 2.5D 倾斜、backdrop-filter、hover 光泽与 click 音效；第三枚 tutorial-button 进入 index.html?tutorial=1。左上版本、左下 GitHub 仍在正确位置。开场 intro 黑底 + 圆形头像 Tomori-profile + 「Produced by 默默没有闻」，4.7s 后自动移除；同一次会话用 sessionStorage bocchi.introSeen 跳过重复开场。Jingle bocchi.mp3 只播一次；BGM 由 music 播放器启动即尝试 play（Electron 主进程 autoplayPolicy:"no-user-gesture-required"，浏览器被拦则首次手势补播），音量 0.7，点击模式按钮后 music.fadeTo(0.3,520) 再切页。
- **音乐**：src/audio/music.ts 的 TRACKS 增加 v0.4-(bruckner-sym.8-mvt.1).mp3，播放顺序 [3,2,1,0]（v0.4 优先），新增 fadeTo(volume,ms) 定时插值，游戏内仍由 engine 的 MUSIC_VOLUME=0.3 接管。
- **素材与图标**：public/launcher/beautiful-everyday.jpg（启动器背景）、tomori-profile.jpg（开场头像）、icon-source.jpg + icon.png（512×512，源 D:/pictures/oekaki_bibbi.jpg）；launcher.html/index.html favicon 与 Electron BrowserWindow icon 均指向 launcher/icon.png；public/audio/music/bocchi.mp3 与 v0.4 长曲入库。注意素材源文件带 Windows alternate streams，ops_copy 会报 METADATA_UNSUPPORTED，必须用 shell 复制。
- **共享背景与加载**：HTML 内联 url('./launcher/...') 会被 Vite 改写为 /assets/launcher/... 而 404，改为运行时 new URL("launcher/beautiful-everyday.jpg", document.baseURI) 写 CSS 变量 --game-bg/--bg-image；.match-overlay:has(.match-card.draw)、.online-overlay 与 .game-loader 共用该背景（暗化 + 模糊 + 缓慢漂移）。新 src/ui/loader.ts 提供 showLoader(text)/hideLoader(delay)，进入联机对局、本地对局、回到标题时覆盖空棋盘；加载层背景同样取启动器图。
- **本地返回主页**：GameHandlers 增加 onHome，标题页「载入进度」旁新增「返回主页」，跳 launcher.html；桌面端与网页端同路径。
- **联机房间（protocol/session/lobby）**：OnlineRoom 增加 hasPassword（retained 快照只暴露布尔值，明文密码只存房主内存）、hostSide/guestSide/spectatorCount；创建表单可填密码（≤16 位），加入带 hasPassword 的房间先弹密码框，错误提示「房间密码不正确」；房主房间页可移除客人或观战者（kick 信封，被移除者回大厅并提示，房主房间快照刷新）。watch/watch-ok/watch-start 支持观战中途加入，OnlineStart.spectator 携带只读标记；beginStart 防重入（status=playing），start/watch-start 把 hostSide/guestSide 写回客人/观战者的房间对象（否则 pointer 过滤会因 room.hostSide 为空而丢弃对手红点）。
- **观战与聊天**：src/main.ts 新增 onlineSpectator()、spectatorTag、chatHandle；观战进入后 match.locked=true、所有回合制/即时制 handlers 第一行拦截（tutorialActive || onlineSpectator() || !humanCanAct()），棋盘只读但保留侧栏与「观战中 · 只读」角标；聊天 src/online/chat.ts 悬浮可拖动、可收起，对局者与观战者都能发，房主转发并回显，去掉自己消息的重复回显（originId=clientId 跳过）。聊天、观战、密码、移除都在 src/online/online.css 的纸面主题内。
- **对手红点**：3D 下格子 DOM 被画布盖住，pointerover 不可靠，改为 scene3d.updateHover 用射线与 y=0 平面求 cellAt，变化时回调 onHoverCell；view3d 转 parseKey 后交给 turnHandlers.onHoverCell，src/main.ts 用 120ms 节流发 pointer 信封；noteOnlinePointer 过滤自己一方（观战除外）并 2.6s 后清除，match.cursors 由 syncOnlineCursors 汇入渲染，view3d.syncCursor 按 screenOf 投影，视角外（NDC |x|/|y|>1）隐藏红点，只留音效。scene3d.screenOf 同时修了越界仍返回坐标导致红点贴边的问题。
- **教学模式（src/main.ts）**：?tutorial=1 进入 10×16、无迷雾、人机固定脚本；TUTORIAL_STEPS 7 步：建步兵→结束回合（蓝方固定建步兵再还回合）→铺铁路→结束回合并由蓝方铺铁路→建炮兵并选横向朝向→选中炮兵查看火力区→完成；顶部 .tutorial-tip 显示第 n/N 步与说明，目标格 .tutorial-target 金色脉冲，非目标点击不推进，目标为 null 时显示「继续」；完成弹窗 .tutorial-done 可返回启动器。教学期间所有其它操作（建造/悔棋/导出/导入/联机）被屏蔽。
- **可放置提示**：.cell.hint 不再用黄底，改为 inset 金色描边；新增 .hint-shade 绝对定位斜线阴影（135deg 金色）并高于铁路（z-index:1），只选中建造时显示，瞄准态 .cell.target 仍为红底。
- **验证**：pnpm exec tsc --noEmit 0；pnpm test 154 passed / 2 skipped；pnpm build 双页成功；.tmp/r41-browser.mjs 验证启动器三按钮/开场文案/教学全 7 步/错误格不推进/教学完成返回；.tmp/r41-electron-online2.mjs 验证密码房、错误密码、客人加入、观战只读、双向落子三方同步、聊天无重复、悔棋同意、红点 count=1 visible=1、errors []；.tmp/r41-electron-lobby.mjs 验证移除观战者/客人、关闭大厅回 launcher.html；.tmp/r41-electron-instant.mjs 验证即时制双方时间推进与暂停同步。按用户要求本轮不跑 3D 验证。
- **踩坑**：① 3D 功能测试不能用 screenOf 坐标点击（投影偏移/被 DOM 挡住），应 page.evaluate 直接 click .cell；② GameState.board 是 0 基而 Coord 是 1 基，断言必须 board[row-1][col-1]；③ 即时制每 100ms 重绘会让 Playwright locator 的 pause 按钮 detached，点击要走 evaluate；④ 观战者若只锁 humanCanAct() 仍能操作，必须在每个 handler 最前加 onlineSpectator()；⑤ 客人房间对象不写 hostSide 会导致红点被 pointer.side !== room.hostSide 全部丢弃；⑥ 启动器 HTML 内联背景 URL 会被 Vite 改写，必须运行时解析。
- **涉及文件**：launcher.html、index.html、src/launcher/launcher.css、src/launcher/main.ts、src/audio/music.ts、src/version.ts、src/main.ts、src/style.css、src/ui/render.ts、src/ui/view3d.ts、src/ui/loader.ts、src/three3d/scene3d.ts、src/online/protocol.ts、src/online/session.ts、src/online/lobby.ts、src/online/chat.ts、src/online/online.css、desktop/main.cjs、public/launcher/、public/audio/music/、rules.md、agent.md。

### 3.36 R42：跨页音频、3D 棋盘提示、即时制侧栏、教学细化与桌面观感

- **目标（m02719）**：16 项：Jingle 到启动页再播、BGM 进页即播 100% / 对局 30%、棋盘悬停高亮、铁路上金色斜线提示、铁路加宽、即时制候选按钮闪烁、规则书删开头声明、本地即时制返回主页、开场文字放大与头像右置并渐显、README、教学模式细化到全部单位与战斗操作、3D 验证、载入页「下载模型」按平台区分、exe 图标、退出/规则弹窗统一。
- **跨页音频**：`src/audio/music.ts` 增加 `MUSIC_STATE_KEY="bocchi.musicState"`、`MUSIC_STATE_MAX_AGE=30_000` 与 `pendingSeek/restorePending/startWhenReady/restoredFromState/stateTimer`；`init()` 读取 sessionStorage，`loadedmetadata` 后 seek 回原曲位置，`pagehide/visibilitychange` 与每 3s 落盘，新增 `saveState()` / `wasRestored()`；`start()/play()` 在等待元数据时只记 `startWhenReady`。启动器 `src/launcher/main.ts` 立即 `music.init()` 并尝试起播（Electron `autoplayPolicy:"no-user-gesture-required"`，浏览器首次手势补播），恢复会话时 `fadeTo(1,700)`，否则音量为 1；`bocchi.mp3` 延迟 3800ms、只在未看过开场时播一次；点模式按钮 `fadeTo(0.3,420)+saveState()` 后 620ms 跳转；对局页 `startApp` 设 0.3 并 `start()`，`onHome` 先 `saveState()`。修复 `src/audio/engine.ts`：`createContext()` 里 `musicGain.gain.value` 原来写死常量 0.3，改为 `this.musicVolume`，否则启动器 100% 只到 30%。
- **开场与图标**：`launcher.css` 的 `.intro` 5.2s；`.intro-inner` 改横向 flex，文字在左（clamp(19px,2.2vw,32px)、字距 .2em）、圆形头像在右（clamp(88px,12vh,138px)），分别用 `intro-text-in 1.5s .3s` 与 `intro-avatar-in 1.1s .55s` 渐显，`intro-hold` 保持后 `intro-out` 淡出；DOM 在 5600ms 移除。`scripts/make-ico.mjs` 从 512×512 PNG 生成单条 PNG 压缩 `public/launcher/icon.ico`；`scripts/package-portable.mjs` 用 resedit（`NtExecutable`/`NtExecutableResource`/`Data.IconFile`/`Resource.IconGroupEntry.replaceIconsForResource`）把图标写进 `BOCCHI.exe`；桌面窗口 icon 与两个页面 favicon 同步。
- **3D 棋盘**：`scene3d.ts` 增加 `hoverGroup`（2.88 平面 + 方框，暖白，最终 opacity 0.26、边框 `0xffd58a`/0.9），`updateHover` 按 `hoveredKey` 移动/显隐；`buildStatic` 删除建造提示圆点，改为每格金色斜纹平面 `stripeMaterial(0xf0c25c, Math.PI*0.75, 0.44)`（y=0.24、renderOrder 4、金色 zoneBorder），目标格红色斜纹（`0xe4553c`, -π/4, 0.5, y=0.245），因此提示浮在铁路之上。`pieces3d.ts` 铁路改成 sleeper 2.98×0.08×0.92、rail 2.98×0.09×0.09、tie 0.18×0.05×0.9，钢轨 z=±0.3、y=0.16。
- **即时制**：`src/instant/ui.ts` 用 `sideSignature` 缓存四个面板，只有状态摘要变化才重建；AP 数值/进度条、暂停文案、速度文字、加减速禁用、选中说明与候选按钮的 disabled/active 都原地更新，信息行用 `infoEl` 原地改 `textContent`，10Hz 刷新下按钮不再闪烁。`InstantHandlers` 新增 `onHome`，本地即时制侧栏「退出」前增加「返回主页」，`main.ts` 保存音乐后回启动器（联机中则先离开对局）。
- **教学大改（src/tutorial/lesson.ts + src/main.ts）**：改为独立 `Tutorial` 控制器，33 步，`TutorialTarget` 支持 cell/palette/action/orientation；提示、箭头定位、目标校验归它，真实操作仍走正常对局函数，**不代替玩家点选**。流程：欢迎→建步兵→建屏障→铺铁路→建炮兵→选横向→选中炮兵→开炮→选中炮兵→转向→选纵向→建要塞→选中要塞→展开→建毒气→选方向→选中毒气→毒气转向→选步兵→升级工兵→选中工兵→爆破→预置铁路与炮兵→移动→完成；覆盖建造通则、各兵种建造条件与上限、补给、铁路、开炮、炮兵/毒气转向、要塞建造与展开、工兵升级/爆破、单位移动与朝向。错误格/错误按钮抖动提示且不推进；目标元素 `.tutorial-target` 金色脉冲，`div.tutorial-arrow` 指向元素（高于视口顶部时翻到下方），空目标显示「继续」；完成弹窗回启动器。工兵演示从 (2,2) 移到铁路 (2,3)、蓝步兵 (2,4)，避免 3×3 爆炸摧毁大本营补给源导致 `winner="blue"` 后菜单为空；移动演示保留 (2,3)(2,4) 两格铁路，因为爆破会毁掉 (2,3) 原铁路。
- **文案、弹窗与文档**：`index.html` 的 `#boot-note` 改「首次进入需要加载 3D 引擎与音效」、`#boot-rate` 标签改「加载速度」；`src/boot/boot.ts` 用 `window.bocchiDesktop?.isDesktop` 判断桌面版，文案改「正在加载本地资源…」「正在加载 3D 模型」并隐藏加载速度，网页版仍显示下载进度。`.confirm-card` 改成与 `.rules-card` 同款纸面卡片（#fffdf7、1px #9c8f78、radius 8、`::before` 标题「请确认」），退出对局与查看规则风格统一。`rules.md` 删掉开头两行 blockquote 声明；`README.md` 网页试玩改 v0.4 并加 Windows 便携包 Releases 链接（README 仍由用户维护，不扩写）。顺手删掉 `.match-overlay:has(.match-card.draw)::before` 的全屏 `filter: blur(14px)` 漂移动画，它会让软件渲染下点击「开始对局」卡 28s。
- **验证**：`pnpm exec tsc --noEmit` 0；`pnpm test` 154 passed / 2 skipped；`pnpm build` 双页成功（main 296.08 kB、css 46.06 kB）。`.tmp/r42-tutorial.mjs` 33 步标题逐条正确、错误格不推进、完成后弹窗正常、pageerror 空；`.tmp/r42-audio.mjs` 验证启动器母线 1.0、对局元素 0.3、v0.4 跨页 currentTime 续播且只 play 一次、jingle 在 t≈8.5s 播一次、intro 约 5.6s 移除；`.tmp/r42-hover-instant.mjs` 确认侧栏结构替换 0 次、信息行原地更新；`.tmp/r42-visual.mjs` 截图确认悬停高亮、斜线提示、铁路宽度、即时制返回主页、弹窗风格；`scripts/ui-check3d.mjs` 全绿（失败 []、pageerror []、console.error []，含毒气淡出、456 个迷雾云、即时制 3D 建造）。
- **踩坑**：① `engine.ts` 音乐母线初值写死常量，导致启动器音量设置只改了元素音量；② 截图太晚会只拍到主界面，开场验证要按时间点采样；③ 在 3D 画布上注入 DOM 铁路再 redraw 只重建 DOM，不能证明斜线浮在 3D 铁路上，层级要看 y/renderOrder；④ MutationObserver 统计 `.ap-value` 会把文本节点替换也算成重建，测结构闪烁要只算子元素；⑤ 软件 WebGL 只有约 2 FPS，Playwright `waitForFunction` 默认 rAF 轮询易在长流程超时，测试统一 `polling:100, timeout>=30000`，且 ui-check3d 必须串行跑（并发抢 CPU 会让点击超时）；⑥ 教学爆炸位置必须避开大本营补给源，爆破会摧毁铁路，后续移动演示要重铺。
- **涉及文件**：`README.md`、`agent.md`、`rules.md`、`index.html`、`desktop/main.cjs`、`package.json`/`pnpm-lock.yaml`（resedit）、`scripts/make-ico.mjs`、`scripts/package-portable.mjs`、`scripts/ui-check3d.mjs`、`public/launcher/icon.ico`、`src/audio/engine.ts`、`src/audio/music.ts`、`src/boot/boot.ts`、`src/instant/ui.ts`、`src/launcher/launcher.css`、`src/launcher/main.ts`、`src/main.ts`、`src/online/online.css`、`src/style.css`、`src/three3d/pieces3d.ts`、`src/three3d/scene3d.ts`、`src/tutorial/lesson.ts`。

### 3.37 R43：教学改完整对局、棋盘格高亮、大本营标记与音频/铁路修正

- **目标（m04051，第 14 项由 m04014 取消）**：教学改成一局完整真实对局、箭头改棋盘高亮、毒气/工兵/铁路/要塞文案校准、场景切换音乐不断、屏障教学位置、铁路连续三格、大本营步兵高亮、退出回启动器、补齐全部机制与实战胜利。原第 14 项只要求报告，m04014「按计划执行」改为直接实现。
- **教学战役（新 `src/tutorial/campaign.ts`）**：标准 10×16 开局，红方玩家、蓝方固定脚本、无迷雾、回合制；80 步决策点全部通过 `selectPiece` / `handleCellClick` / `chooseAction` / `chooseOrientation` / `endTurn` 推进，不再有 `putPiece` / `putRail` / `freshTurn` 或任何直接改棋盘。蓝方脚本只在前 9 个蓝方回合行动：沿行 8 与列 15 铺铁路、建一门横向炮兵、朝红方要塞开一炮（削到 1 血）、建一名铁路步兵；之后停手由玩家进攻。`finishCampaignStep` 在步骤标记 `endTurnAfter` 时结束红方回合并跑蓝方脚本。
- **80 步流程**：建第一个步兵 → 连铺 3 格铁路（连续演示 3 格上限）→ 铁路远程建步兵 → 建要塞并让蓝炮打到 1 血 → 屏障顶炮口、封掉整个方向 → 建炮兵、选横向、开炮击毁蓝炮 → 升级工兵、拆 2 格铁路、断补给与重连 → 要塞通行、展开要塞（生命保持 1、仍保护 8 格、每座一次）→ 建毒气、朝蓝铁路蔓延 → 铁路向下再向右推进、与蓝方铁路共用 → 前线炮兵清路 → 两名步兵连续自爆清掉蓝方两个大本营步兵，触发实战胜利。文案同时说明：屏障封角、要塞挡毒气、毒气击杀步兵、要塞保护要塞、铁路归属、铁路可叠步兵/炮兵、炮兵不能打铁路、断补给单位状态、步兵自身爆炸与工兵十字 5 格爆炸的区别。
- **教学控制器（`src/tutorial/lesson.ts`）**：删除旧的浮动 `div.tutorial-arrow`、`positionArrow` 与所有 `setup`；`TutorialTarget` 保留 cell/palette/action/orientation/null，目标格用 2D `.cell.tutorial-target` 或 3D `tutorialCell` 金色格高亮，朝向目标直接高亮 3D 朝向箭头（`tutorialArrow`），palette/action 高亮真实按钮。`TutorialHost` 增加 `onQuit` 与 `setBoardTarget(cell,arrow)`；`view3d.setTutorialTarget` 保存目标并重绘，2D 仍靠 DOM 类。错误格/错误按钮抖动且不推进。
- **3D 高亮**：`model3d.ts` 的 `buildTurnModel(state, fogViewer, tutorial)` 把 `tutorialCell` / `tutorialArrow` 写进模型；`scene3d.ts` 画金色格填充、四角标记与环，朝向箭头按匹配值改白色、`emissive 0xffc247`、强度 2.2、缩放 1.3，与普通箭头明显区分。3D 大本营步兵由 `baseInfantryCells` 标 `base`，`pieces3d.ts` 加黄铜环、旗杆与旗；2D 用 `.piece.base::before` 金色脉冲框。孤立铁路不再走 sleeper + 黄铜圆盘特例，直接走现有直线 sleeper + tie + 双钢轨，尺寸/材质/连通段不变。
- **规则与铁路**：`src/game/rules.ts` 的 `canPickRailCell` 允许己方炮兵作铁路宿主（铁路可铺在炮兵格上，仍限己方、无铁路、无毒气）；原有补给、毒气、屏障、要塞、铁路判定未改。`src/main.ts` 教学 `onDemolishConfirm` 先走 `tutorial.acceptAction("demolishConfirm")`，成功后 `completeStep`。
- **音频与退出**：`music.init()` / `setVolume(0.3)` / `start()` 从 `startApp` 移到模块底部、`runBoot(startApp)` 之前，载入界面与场景切换期间音频元素不销毁、音乐不断；`startApp` 不再重复初始化。新增 `quitTutorial()`：停控制器、`music.saveState()`、`location.assign(launcher.html)`；教学右上角「退出教学」、完成页「返回启动器」、两处 `onRestart` 教学分支统一走它，不再回本地抽签弹窗。
- **验证**：`pnpm exec tsc --noEmit` 0；`pnpm build` 0（main 299.87 kB、css 45.90 kB）；`pnpm test` 155 passed / 2 skipped（25.07s），新增 `campaign.test.ts` 断言 80 步无拒绝提示、红方获胜、蓝方两个大本营步兵被清、要塞 `hp===1 && expanded===true`；`.tmp/r43-tutorial.mjs` 80 步标题全对、完成页「教学完成」、返回启动器、pageerror []；`scripts/ui-check3d.mjs` 最终全绿（失败 []、pageerror []、console.error []，含 3D 朝向箭头、毒气淡出、456 个迷雾云、即时制 3D 建造）；`.tmp/r42-audio.mjs` exit 0：启动器 100%、index 继续同一首 v0.4（当前 19.45s）、进对局 24.02s 无重新 play、返回启动器 64.07s 续播；截图 `.tmp/r43-base.png`、`r43-rail-isolated.png`、`r43-orient.png`、`r43-tutorial-1..3.png`、`r43-tutorial-final.png`。
- **踩坑**：① UI 不渲染「开炮」按钮，选中炮兵后必须直接点火力区目标，教学步骤也照此；② 蓝方脚本的炮兵朝向值是 `horizontal`，传 `left` 会被 `chooseOrientation` 拒绝；③ 要塞展开不清 `hp`，测试用「先打一炮再展开」断言生命保持 1；④ `endTurn` 后 TypeScript 仍按旧字面量收窄，蓝方收尾判断要先赋给 `string`；⑤ 教学每步点击要等 `completeStep` 的 420ms，自动化脚本用 650ms 间隔最稳；⑥ 3D 朝向箭头必须用亮白/高自发光才有明显对比，原来的暖白在沙色棋盘上几乎看不出。
- **涉及文件**：`src/tutorial/campaign.ts`、`src/tutorial/campaign.test.ts`、`src/tutorial/lesson.ts`、`src/main.ts`、`src/game/rules.ts`、`src/three3d/model3d.ts`、`src/three3d/scene3d.ts`、`src/three3d/pieces3d.ts`、`src/three3d/board3d.ts`、`src/ui/render.ts`、`src/ui/view3d.ts`、`src/style.css`、`src/online/online.css`、`rules.md`、`agent.md`。

### 3.38 R44：教学 85 步重排、深色弹窗与 iframe 壳层音频连续

- **目标（m05143 / m05207）**：按九点反馈重排教学语言与顺序（首步语气、补给链条、要塞十字通道、20–24 步错位、毒气与铁路、要塞挡毒气、炮兵转向、音乐中断、弹窗白色），分三阶段落地：教学与规则 → 弹窗 → 单页壳。用户明确要求先梳理教学，再改教学与弹窗并提交，最后做壳层重构。
- **教学 85 步（src/tutorial/campaign.ts）**：补给改为「大本营步兵 → 周围 8 格 → 已补给步兵/工兵/要塞/铁路继续外传」的链条；要塞改为十字通道：四邻有一格己方已补给步兵，另外三格可建步兵，目标格仍须补给、斜角不行；第 20 步建要塞后由教学结束回合、蓝方架炮，第 21 步观察架炮，第 22 步观察要塞挨炮剩 1 血且仍保护 8 格，第 23–24 步才放屏障并让蓝方建步兵；击毁蓝炮后插入「选中炮兵 → 转向 → 选纵向」三步，说明开炮不耗行动、转向耗本回合行动；毒气步骤明确铁路补给照常、毒气只阻断通行/建造/铺轨，新增「毒气怎么蔓延」「毒气对单位和铁路」两步；总步数 80 → 85。`lesson.ts` 的 `TutorialHost` 增加 `flushScriptedSounds()`，蓝方脚本结束立即排空事件，修复音效拖到玩家下一次点击才播。
- **弹窗（src/style.css）**：规则弹窗与确认弹窗统一深色金边 HUD；overlay 改为 rgba(6,8,6,.64)+blur(4px)，卡片 linear-gradient(160deg,#26221b,#15130f)、边框 rgba(201,164,94,.38)、圆角 12、深阴影，标题 #f0dfb8、正文 #cfc3ab、分隔线 rgba(201,164,94,.22)、code 深底暖白，确认按钮金底深字、取消按钮半透明。instant/ui.ts 复用 `.rules-card` 自动生效。
- **壳层音频（src/ui/shell.ts、launcher.html、src/launcher/main.ts、src/audio/music.ts）**：整页导航会销毁 HTMLAudioElement，sessionStorage 续播只能缩短停顿，因此改为同源 iframe 壳层：启动器父文档持有唯一 MusicPlayer，对局 `index.html?embedded=1` 放进 `#game-shell` iframe，通过 `window.__bocchiMusic` 复用父播放器；父页面只显示/隐藏 iframe，不再跳页。`music.init()` 后 `publishMusic()`，`sharedMusic()` 在 iframe 内取父单例；对局退出统一走 `exitToLauncher()`，嵌入时 postMessage `{type:'bocchi:exit'}`，父页面卸载 iframe、关面板、音量从 30% 渐回 100%。直接打开 `index.html` 仍保留原来的整页导航。`src/audio/music.css` 从 style.css 抽出音乐面板样式，供启动器单独加载，避免引入整份游戏 CSS；`.launcher-page .music-panel` z-index 100，直接对局仍是 25。
- **验证**：`pnpm exec tsc --noEmit` 0；`pnpm test` 155 passed / 2 skipped；`pnpm build` exit 0（main 302.31 kB、main CSS 46.84 kB、launcher 2.59 kB）。独立 `index.html?tutorial=1` 85 步标题逐条正确、done「教学完成」、退出回 launcher、errors []。壳层 E2E：启动器 → 本地 iframe → 返回主页 → 教学 → 退出教学，父音乐元素 currentTime 2.67 → 4.72 → 15.05 → 17.74 连续增长，逻辑音量 1 → 0.3 → 1，URL 始终 launcher.html，errors []；iframe 内音乐按钮打开父页面面板，脚本截图确认覆盖在 iframe 之上。
- **踩坑**：① Windows 源码是 CRLF，多行替换必须先归一化换行，否则静默不落盘；② 从 style.css 截取 media query 时少复制一个收尾 `}`，会把 z-index 覆盖包进 max-width:760px，桌面端面板被 iframe 盖住；③ 抽签遮罩会挡住侧栏音乐按钮，跨 iframe 面板测试要放在教学/对局界面；④ `element.volume` 始终是 1（音量走 musicGain），验证淡入淡出要读 MusicPlayer 的逻辑 volume；⑤ 面板 z-index 覆盖只能限定在 launcher 页面，否则直接对局时会盖住规则/确认弹窗。
- **涉及文件**：`src/tutorial/campaign.ts`、`src/tutorial/campaign.test.ts`、`src/tutorial/lesson.ts`、`src/main.ts`、`src/ui/shell.ts`、`src/audio/music.ts`、`src/audio/music.css`、`src/launcher/main.ts`、`src/launcher/launcher.css`、`launcher.html`、`src/online/lobby.ts`、`src/style.css`、`rules.md`、`agent.md`。

### 3.39 R44.1：教学补要塞保护要塞机制

- **目标（m05660）**：用户指出教学缺少「要塞保护要塞」的计算机制与细则，现有 85 步没有真正演示；本轮补三步实操，并把编号、补给、范围和限制写进规则书。
- **教学 85→88（src/tutorial/campaign.ts）**：第 19 步文案补「同一方内，后建要塞编号更大，能替编号更小的先建要塞挡炮，反过来不行；保护者自己也要接着补给」；新增第 23 步选「要塞」、第 24 步在旧要塞 (3,9) 左边 (3,8) 建第二座（endTurnAfter），第 25 步观察蓝方再朝第一座开炮后被第二座挡住、第一座仍 1 血。蓝方脚本 B9 改为再朝 (3,9) 开火，B10 才建步兵 (8,11)，`blueHasScript` 扩到 10；原垂直转向变第 35 步、毒气变第 56 步，总步数 88。
- **规则书（rules.md 第 14 章）**：补保护者必须仍在补给；同一方内编号必须严格更大（后建保护先建），反过来不成立；多座要塞逐座检查，只要 8 邻存在任意一座己方、已补给、编号更大的要塞就挡下；受损/展开不改编号，重建才获得新编号；保护只挡敌方炮击，不挡工兵爆炸、步兵爆炸、毒气或步兵通行；己方炮兵仍无视己方保护。
- **验证**：`campaign.test.ts` 断言 88 步无拒绝提示、第 24 步后 guard (3,8) 为 red fortress 且 `serial 2 > target serial 1`、第一座仍 `hp===1`，最终红方获胜；`pnpm exec tsc --noEmit` 0；`pnpm test` 155 passed / 2 skipped（25.05s）；`pnpm build` 0（main 303.78 kB）。`index.html?tutorial=1` 实跑 88 步标题 1/88…88/88 全对，done「教学完成」，返回 launcher，errors []；截图 `.tmp/r44-fortress-2.png`（第二座放置前）、`r44-fortress-3.png`（两座要塞编号 2/1，第一座仍 1 血）。
- **踩坑**：① (3,8) 与己方步兵 (2,9) 是斜角接壤；`isDiagonalBlocked` 只在两枚屏障夹住斜角时阻挡，所以该格可建；② 蓝方多一回合脚本后必须同步 `blueHasScript` 到 10，否则 B10 不会执行；③ 插入三步后所有后续索引后移 3，测试的垂直转向 31→34、毒气 52→55、总步数 85→88 要一起改。
- **涉及文件**：`src/tutorial/campaign.ts`、`src/tutorial/campaign.test.ts`、`rules.md`、`agent.md`。

### 3.40 R45 安卓横屏移植（Capacitor）

- **工程**：Capacitor 7.6.11；`capacitor.config.json` 的 `appId` 为 `com.fromrhein.bocchi`、`webDir` 为 `dist`、`server.androidScheme` 为 `https`。`android/` 是标准 Android 工程，`pnpm build && pnpm exec cap sync android` 把 `dist/` 复制到 `app/src/main/assets/public`；该生成目录已 gitignore，clone 后必须先 sync 再 Gradle。
- **入口**：Capacitor 默认加载 `index.html`；`index.html` 检测到 native 且不是 `embedded=1` 时 `location.replace('launcher.html')`，对局仍由启动器用同源 iframe 嵌入，因此父文档继续持有唯一 MusicPlayer。
- **系统 UI 与返回键**：`MainActivity` 保持屏幕常亮、状态栏透明、导航栏 `#090b0d`，`WindowCompat.setDecorFitsSystemWindows(false)` + `WindowInsetsControllerCompat.hide(systemBars)` 全屏沉浸；`screenOrientation=sensorLandscape`；`layoutInDisplayCutoutMode=NEVER` 避免刘海压住棋盘。系统返回先调 `window.bocchiHandleBack()`：启动器关闭 iframe；对局页按教学 / 抽签 / 对局分别退出、直接回主页或弹确认框，返回 `false` 才由原生结束 Activity。
- **短横屏适配**：`@media (orientation:landscape) and (max-height:560px)` 压缩 padding/gap、侧栏 `clamp(248px,37vw,304px)`、按钮至少 38px；启动器恢复双列；教学提示改左上角并让出右侧 HUD；3D 相机增加 `topInset` 与水平 `shiftX`，棋盘落在提示下方且不被侧栏遮住。
- **图标与主题**：应用图标由 `public/launcher/icon.png` 生成五档 `ic_launcher.png` / `ic_launcher_round.png`，删除默认 adaptive-icon XML 改用 legacy 图标；`values/styles.xml` 用深色 `@color/bocchiBackground` 启动背景，`versionCode 4 / versionName 0.4.0`。
- **构建与安装**：`JAVA_HOME` 指向 JDK 21、`ANDROID_HOME` 指向 SDK；`cd android && ./gradlew.bat assembleDebug`，产物 `android/app/build/outputs/apk/debug/app-debug.apk`。安装用 `adb install -r ...`，或把 APK 拷到手机允许未知来源安装。本机工具链在 `.tmp/android-toolchain/`，`android/local.properties` 不入库。
- **验证边界（R45）**：Chromium 915×412 / 800×360 的启动器与 88 步教学已跑通，第 3 步真实点击可推进，3D 棋盘避让与按钮尺寸正常；APK 已用 aapt2 确认包名、版本、minSdk 23、targetSdk 35 与横屏 Activity。宿主无 hypervisor，TCG 模拟器在本机无法启动（QEMU 0xC0000005），因此 R45 尚未在模拟器/真机安装；真机验证需连 USB 调试后安装。

### 3.41 R46 启动器/加载页/侧栏/教学缩放/高音质音乐

- **开场与视差（src/launcher/main.ts、src/launcher/launcher.css）**：开场黑幕每次页面加载都完整播一次，不再被 sessionStorage 跳过；jingle 固定 3.8s 后播；启动器同时接 pointermove 与 DeviceOrientationEvent，手机倾斜时背景与按钮轻微位移；短横屏选项缩到 288px 宽、按钮 48–56px 高，教程入口 29px。
- **加载页（index.html）**：`#boot` 增加 `launcher/beautiful-everyday.jpg` 背景（object-fit cover、opacity .42），深色径向/纵向遮罩压暗，加载卡 z-index 2；首屏不再只有纯色。
- **侧栏与 3D 棋盘（src/style.css、src/three3d/three3d.css、src/ui/view3d.ts）**：短横屏侧栏收窄为 `--r46-side: clamp(236px,31vw,282px)` 并撑满 `100dvh`，3D 画布同步让出侧栏宽度，底部黑带消失；教学 3D 顶部预留固定为 `min(innerHeight*0.52,152)` 并锁定，步骤切换时不再重算 fit/自动缩放，只能手动缩放。
- **聊天气泡（src/online/chat.ts、src/online/online.css）**：标题栏 `touch-action:none`，pointerdown/pointermove `preventDefault`，按元素实际宽高 clamp，修复手机触摸拖动被页面滚动接管。
- **音乐（public/audio/music）**：用用户替换后的 `music/v0.1–v0.3` 覆盖同名 web 资源，v0.4 与 bocchi.mp3 保持不变；web/win 只替换文件，Android 重新 sync 打包。
- **验证**：tsc 0；155 passed / 2 skipped；build 0；Chromium 915×412/800×360 启动器无溢出、侧栏满高、教学提示不遮棋盘；88 步教学两尺寸全绿，done「教学完成」、回 launcher、errors []，教学 fit 分别固定 109.06/119.12、topInset 固定 152，步骤间不再自动缩放；加载页背景截图 `.tmp/r46-boot-final.png`；开场截图 `.tmp/r46-intro-915x412.png`。真机/模拟器仍受宿主无 hypervisor 限制，未安装验证。
- **涉及文件**：`src/launcher/main.ts`、`src/launcher/launcher.css`、`index.html`、`src/online/chat.ts`、`src/online/online.css`、`src/style.css`、`src/three3d/three3d.css`、`src/ui/view3d.ts`、`public/audio/music/*.mp3`、`agent.md`。

### 3.42 R47 安卓原生浮层 HUD

- **仅 native 生效**：所有新规则都要求 `html.native-app`，桌面版和网页版仍走 R46 的布局，避免把桌面窗口的形变带进手机。
- **2D/3D 统一浮层**：对局区铺满视口，右侧 HUD 改为 `position:absolute`、`top/right:8px`、宽 `clamp(208px,27vw,248px)`、高度自适应、毛玻璃背景，不再是一整列不透明黑底；棋盘与 HUD 外缘保留约 26px 重叠，3D 画布不再从 right 截断。
- **标题页**：右侧选项整体下移、左侧品牌上移，选项宽度 `clamp(208px,30vw,252px)`、间距 18px，按钮外扩阴影收紧，避免相邻按钮视觉叠在一起。
- **倾斜**：R47 曾用 DeviceOrientation + MainActivity 加速度计 `window.bocchiTilt` 兜底；R48 按用户要求取消传感器，改为固定背景。

### 3.43 R48 原生启动器、棋盘平移边界与 4:3 弹窗

- **启动器（仅 native）**：删除传感器、`window.bocchiTilt` 与 ambient 漂移，背景图固定为 `center -12% / cover`（负百分比让 cover 后高于容器的人物再下移）、无 transform/transition，品牌与按钮也取消倾斜；网页端 pointermove 与 DeviceOrientation 视差保留。`MainActivity` 同步删除加速度计监听，回到纯沉浸式壳。
- **3D 平移边界**：`SceneOptions.clampPanToBoard` 在 native 下启用；`updateCamera` 用视锥半宽/半高算出镜头中心允许范围，并把 HUD 水平偏移、教学 topInset 计入，拖拽/缩放后 `panX/panZ` 不会越过棋盘外缘导致整盘移出画面；到边界后再让出 `reveal = CELL * 0.9`（约一格），棋盘外框完整可见。桌面仍用旧限制公式。
- **设置弹窗（仅 native）**：4:3 卡片，宽 `min(calc((100dvh - 36px) * 4 / 3), calc(100vw - 48px), 560px)`、`aspect-ratio: 4 / 3`、`max-height: calc(100dvh - 36px)`；周边 padding 10/16，内边距 10/14/8、gap 5；左栏 1.5fr、README 1fr；左栏 gap 5、右 padding 10，主按钮 30px、普通按钮 28px；README 标题与正文 11px，其余字号 12/12.5/16px 不变。
- **规则弹窗（仅 native）**：与设置弹窗同一 4:3 公式与 560px 上限，`aspect-ratio: 4 / 3`、`overflow: hidden`；头/身 padding 收紧，正文 12.5px、正文区内部滚动。
- **验证**：tsc 0；`pnpm build` 0；Chromium 原生代理 915×412 与 800×360 启动器无溢出；设置卡 501.3×376 / 432×324（均 1.333），README 11px，主按钮真实鼠标点击可进对局（915 约 30.8s、800 9.7s，3D 初始化阻塞）；3D 拖拽下界 `panX=-18.516` 等于计算下界（inside true），棋盘左缘在屏幕 x≈111px；规则卡 501.3×376 / 432×324，正文 12.5px、内部滚动。按用户要求未重跑 88 步教学；宿主无 hypervisor，真机仍未安装验证。
- **涉及文件**：`src/launcher/main.ts`、`src/launcher/launcher.css`、`src/style.css`、`src/three3d/scene3d.ts`、`src/ui/view3d.ts`、`src/ui/instant3d.ts`、`android/app/src/main/java/com/fromrhein/bocchi/MainActivity.java`。

### 3.44 R49 安卓启动器居中背景、16:9 弹窗与四格平移

- **启动器（仅 native）**：背景改为 `center center / cover`，人物垂直居中；不再做任何下移百分比。
- **设置/规则弹窗（仅 native）**：卡片改 16:9，宽 `min(calc((100dvh - 36px) * 16 / 9), calc(100vw - 48px), 760px)`；设置左栏沿用 R48 的 4:3 推导宽度 `--r48-left-width = (min((dvh - 36) * 4 / 3, vw - 48, 560) - 38) * 0.6`，只有右侧 README 列加宽；规则弹窗同 16:9。
- **3D 平移**：原生最远边界由 `reveal = CELL * 0.9` 改为 `CELL * 4`，边缘额外让出四格。
- **打包**：按用户要求只执行 `pnpm build`、`cap sync android`、Gradle `assembleDebug`（BUILD SUCCESSFUL），未跑单测、浏览器探针或教学；真机未安装。

### 3.11 版本记录

> 本表是 agent.md 自己的开发日志；`rules.md` 从 2026-11-29 起不再使用版本号，早期行中的「规则书 vN」只作历史记录。

| 轮次 | 内容 |
| --- | --- |
| R0 | 初始化 Vite + TS 工程骨架、规则书与工作手册；构建与 dev server 验证通过 |
| R1 | 规则书 v2（口径确认）；棋盘 10×16、1×4 大本营、候选栏 6 项、己方步兵接壤建造、铁路三格铺设、回合交替；规则层 16 个单测全过，构建通过，浏览器交互验证通过 |
| R2-infra | 对外可玩三路径：GitHub Pages 工作流（待管理员启用）、cloudflared 临时隧道、单文件 play.html；新增 cdn-check/make-single-file 脚本；CI 失败自动开 issue 取证；清理误提交的 .tmp |
| R3 | 规则书 v4（8.3 裁定表）；实现全部 R3 规则：手动换回合 + 悔棋、爆炸、要塞展开与编号、要塞保护、要塞通行、铁路延伸建造、炮兵 3×3 炮击/转向/沿铁路移动、毒气发生器蔓延与瘫痪、屏障封角、胜负判定；27 个单测全过，浏览器交互验证通过 |
| R4 | 音频系统：18 种音效 + 雨声环境音 + 循环配乐（音量低于音效）+ 静音开关；单文件版改到 docs/play.html 以带上音频；新增 audio-check / mute-check / file-play-check 验证脚本；类型检查、27 个单测、构建与浏览器验证通过 |
| R6 | 换掉突兀的金属音：建要塞/建炮兵由铁砧音、换回合由铜钟音改为 deepslate/calcite 方块放置音并补增益，运行音量下调；新增 make-sfx / sfx-check 脚本；27 个单测与浏览器验证通过 |
| R5 | 音频调优：环境音去掉鸟鸣并按用户"仍偏突出"的反馈再降 7 dB（低通 520 Hz、起伏 0.25、播放音量 0.16）；配乐加入动态压缩 + 响度归一（LRA 19.7 → 7.3 LU，I -18.9 LUFS，峰值 -3.7 dBFS）；新增 make-ambient / make-music 可复现脚本；27 个单测与浏览器验证通过 |
| R8 | 删除静音按钮与 `state.muted`；音频引擎由 `HTMLAudioElement` 改为 WebAudio（`AudioContext` + `decodeAudioData` + 三条母线，失败回退旧通路）；补给连线由「格子边界描边」改为棋子之间的 SVG 链路（`computeSupplyLinks`，两端缩进 0.26 格），加 `supply-flow` 流动动画；31 个单测、构建、无头 Edge（含 `AudioContext.state=running` 与 21 次 source.start 断言）通过 |
| R7 | 规则书 v6；棋盘改横版 16×10 并重排大本营；补给系统（BFS 逐层外传 + 动态红蓝虚线 + 行动门禁）；工兵升级与拆除铁路/屏障；毒气与补给联动（失补给消散、重连立刻蔓延、转向/移除消散）；全部棋子改 SVG 矢量图标（要塞放大带编号、炮兵横竖同形、毒气箭头随开口旋转）；炮兵红色斜线火力区 + 毒气绿色反向斜线；整盘一屏自适应（4 种窗口尺寸无滚动）；28 个单测、构建与浏览器全流程验证通过 |
| R9 | 补给链路补「受补给单位」支线（炮兵/毒气发生器从补给单位拉出同色更淡更细的 feed 线，主链路按离大本营步数定向）；长音轨由整段解码改为 `<audio>` 流式 + `MediaElementSource`（配乐起播 10.1s → 0.6s）；新增 `scripts/audio-probe.mjs`（AnalyserNode 取 RMS / 大小文件对照 / 虚线位移）与 `scripts/serve-dist.mjs`（免 Host 校验、支持 Range 的静态服务器）；33 个单测、构建、无头 Edge 全流程通过 |
| R12 | 炮兵开炮改为不占本回合行动（每门炮兵每回合限 1 次）：新增 `GameState.firedArtillery` / `movedArtillery`，开炮走 `markPlaced` 而非 `useAction`，移动过的炮兵当回合仍不能开炮；可行动黄点的炮兵分支改为独立于 `turnUsed`；41 个单测、构建与无头 Edge 全流程通过 |
| R11 | 补给链路恢复恒定流动且主干加粗到 0.09 格（支线仍 0.026）；毒气发生器建成当回合不蔓延、下一己方回合才冒第一格；转向改为「停住后的下一个己方回合」（新增 `Piece.gasTurnReady`，`gasBlocked` 只记物理停住）；炮兵火力区与毒气预定路径只在选中该单位时显示（`selectedUnit` + `ZoneView`），可行动黄点的毒气分支同步收紧；38 个单测、构建与无头 Edge 全流程通过 |
| R13 | 炮兵开口方向的正前方一格有屏障时该方向整块 3×3 火力区关闭（屏障移除即恢复）：判定放进 `artilleryZoneCells`，`artilleryTargets` / 火力区渲染 / 黄点自动一致；44 个单测、构建与无头 Edge 全流程通过 |
| R10 | 毒气改为纯绿色斜线阴影（去掉绿底）；补给链路只在开局未落子时流动、周期修正为 0.28 消除回跳，明暗只区分主干/支线，feed 支线只连最近补给单位；炮兵火力区按阵营红/蓝斜线并与要塞保护淡底色区分；毒气转向先 dissolveGasOf 清盘面；失补给单位分阵营灰显（灰红/灰蓝）；大本营步兵加同色外框；可行动炮兵/毒气加黄点；悔棋旁「查看规则」弹窗（rules.md?raw 内联 + 极简 Markdown 渲染）；rules.md 重写为只含实质规则的 13 节；iOS Safari 音频兜底（webkitAudioContext / kickOutput / touchend / pageshow / playsinline）；36 个单测、构建与无头 Edge 全流程通过 |
| R14 | 人机对决：开局抽签随机先后手、结束后「再来一局」；机器人回合人类输入灰化锁定、红点表示鼠标、每次点击前 3 秒；新增 `src/ai/`（15 种机制枚举、1 层贪心 + 未用机制 +18 覆盖奖励、推演与点击序列等价）、19 个机器人单测；修复 `selectPiece` 在拆除后拒绝选子的旧限制；63 个单测、构建、无头 Edge 四场景（含默认首步延迟 3243ms）通过 |
| R15 | 抽签前「超前搜索」滑块（2~5 步，默认 3）；新增 `src/ai/plan.ts` 进攻计划（向敌方大本营推进 / 炮口覆盖 / 毒气路径 / 铁路推进，按敌我差值计入所有深度）与 `src/ai/search.ts`（先 2 层保底再直搜目标层、alpha-beta、根束宽 5/深层 2、1800ms 预算、`searchStats`）；`__bocchi.getSearchStats()` 暴露完成深度；69 个单测（含 6 个搜索/计划用例）、构建、本地与公网无头 Edge 通过（默认首步延迟 3627ms、5 层搜索 169ms/40 节点） |
| R16 | 毒气转向保留旧方向毒气（`gasPath` 独立 5 格预算，`gasCells` 只存全部存量）；再次点同一候选退出部署、部署中点己方棋子先取消再开菜单；新增 `GameState.deployedArtillery`，新炮兵下一己方回合才能开炮；炮兵在铁路上或紧邻己方铁路时可沿连通铁路移动（可跨己方、敌方阻断），移动与开炮互斥；补给线改 `requestAnimationFrame` 逐帧推进（周期 0.28、约 0.42 格/秒，不受 reduced-motion 影响）；抽签卡加「本地双人」模式（无机器人、无灰化/红点/延迟）；机器人默认点击延迟 3000 → 1000ms；工兵图标重绘为圆圈 + 斜置铲子；74 个单测、构建、本地与公网无头 Edge 五场景通过（默认首步延迟约 1.85s） |
| R17 | 架构：RuleCache、快速克隆与局面指纹，候选枚举提速约 3 倍；AI 重写：大本营威胁评估 + 廉价着法排序 + 迭代加深 alpha-beta + 束宽随滑块放大；修复要塞保护补给阵营错用、重叠毒气被误清两处 bug；新增战术探针；78 个单测通过 |
| R18 | 修复 AI 炮口转向死循环（枚举不再给已移动炮兵强补 turn；`chooseAction` 只执行菜单内选项）；AI 不再把自己的单位列为炮击目标；80 个单测通过 |
| R19 | AI 重做：整回合计划为搜索节点、迭代加深 + 长程推演、随机源打破固定开局、前线推进评估；滑块改 10~20（默认 12）；81 个单测通过 |
| R20 | 20 条规则落地：毒气逐格消散与重连延迟、铁路运输禁毒气/炮兵仅铁路上移动、工兵下回合免费爆炸、要塞只保护己方且己方炮兵可打保护圈、屏障中立不接补给线、迷雾、5~20 行动态棋盘、导入导出、棋盘内朝向浮层、本回合无限悔棋、按钮黑/灰字、毒气重叠音效；人机改 1/2/3 秒思考时间、500ms 点击延迟、Web Worker 后台预计算与时间预算搜索，修复根候选只在家门口、毒气自伤、瞄准不开炮、往敌炮口送兵；rules.md 整体重写；100 个单测、构建、本地 ui-check 通过 |
| R21 | 阴影模式只保留在人机模式：本地无迷雾开关并强制关雾；阴影下隐藏敌方补给线、机器人光标与侧栏文字提示（音效照常）；铁路建造时在迷雾格上叠可建/已选范围，点到毒气或敌方单位时棋盘顶部浮层显示具体原因并保留 invalid 音效；本地与公网 ui-check、102 个单测通过 |
| R22 | 玩家建造的屏障固定为中立：不再染色、不再接补给支线，旧存档导入时归一；机器人搜索改用 `budget - 30% 预留` 并取消提前收手，推演按总 deadline 多轮采样，3 秒档连续 6 个回合实测都跑满 3.00 秒；104 个单测、构建、本地 ui-check 通过 |
| R23 | 正常毒气蔓延补 `gas` 音效：每回合最多一次，与重叠/撞墙提示共用事件；与 R24 一并验证 |
| R24 | 全量操作音效：文档级按钮/滑块/复选框/文件选择播放 `click`，引擎同 Id 40ms 去重；补齐悔棋失败、空点、取消、拦截、瞄准/转向、非法铁路等静默分支；导入清事件、旧档屏障连悔棋快照归一、全盘炮兵补给同步；109 个单测、构建、本地 ui-check 通过 |
| R25 | 思考档改 1/3/5 秒；迷雾人机机器人回合进入 ghost：朝向浮层、菜单、临时高亮、红点、候选栏灰态全部隐身，按钮不加灰度，音效照常；开始弹窗改双栏，左设置右 README，底栏仓库链接 + GitHub logo + 版本号「V0.1 测试版」，Markdown 支持链接；109 个单测、构建、本地 ui-check 通过 |
| R26 | 按钮音只保留开始交互界面，对局内规则层 `click` 静默；落子/建造改音符盒并随机 ±6 半音；Markdown 支持 `***` 粗斜体与 `*` 斜体；README 两条站内链接改为完整网页 URL；棋盘支持滚轮与双指缩放（0.6~2.5）；109 个单测、构建、本地 ui-check 通过 |
| R27 | 对局内按钮与棋盘点击改音符盒（随机音高），开始界面保留普通 click；规则层 click 与文档级补音二选一，避免同一次点击双响；109 个单测、构建通过，按用户要求直接推送 |
| R28 | 即时制：双方同时行动、AP 0.5/1/1.5、暂停队列（不暴露条数 / 操作名）、真实时间建造 / 冷却 / 毒气 / 移动 / 迷雾、独立机器人；回合制铁路「铺设铁路」与「下一回合」拆分；删除本地双人；补给失联重连冷却、单位上限；123 个单测、构建、本地 ui-check 通过 |
| R29 | 音乐播放器（三首 mp3、拖拽排序、随机下一首、进度 / 音量）；删抽签说明；即时制 AP 0.3/0.6/1.0、暂停建造立即扣点 / 显示 ghost、连续建造、队列音效去重与真实消息；回合制铁路改逐格立即铺设（每回合 3 格、不占行动、须补给），即时制铁路立即落成；重启确认；124 个单测、构建、本地 ui-check 通过 |
| R29.2 | `D:\bocchi-local-test.bat` 一键本地部署（依赖检查 / build / preview / 浏览器）；`--dev` / `--port` / `--no-open`；构建与 Playwright 验证通过 |
| R30 | 即时制机器人彻底重写：`src/instant/bot/` 分层实时 AI（世界快照 / 影响力场 / 合法动作 / 击杀时间竞速 / 前向模型 / 组合贪心搜索 / 战略层 / 对手建模 / 反射层），旧 bot 归档到 `scripts/legacy-instant-bot.ts`；对旧实现 30 局 30 胜 0 负；单帧思考 10 行 avg 5.98ms / p99 9.59ms；新增 bot 单测 23 项 + `BOT_MATCH` 胜率对照 |
| R31 | 修复即时制真人点击失灵（每帧全量重绘跨按压 → 手势补偿层派发合成 click；ui-check 新增真实慢按场景）；回合制铺过铁路后禁止再建造其它棋子（AI 同步停发）；铁路铺设收紧为「有源」（己方补给内 + 己方步兵接壤或四邻己方铁路）；迷雾下炮兵瞄准/开炮补可见反馈（`.fog-aim-zone` + 消息不再被阴影吞掉）；建造音效恢复各自采样；AP 档位搬进对局内时间流逝控制器（< / 暂停 / >）；151 个单测、构建、ui-check 全过，对旧即时 bot 10 局 10 胜 |
| R32 | 抽签页左栏紧凑排版、设置项均匀分布、README 高度收紧；即时制消息加 `messageOwner` 只显示玩家自己的单行提示、删底部小字；对局按钮「重启」改「退出」；再次点击同一棋子取消选择、要塞展开按钮常显并带禁用态；机器人不再建屏障、工兵升级需可拆目标、铁路只铺 route.nextRail（AP≥3、剩余≤6、附近有己方单位）；音乐严格按列表顺序播放；154 单测 / 构建 / ui-check 全过 |
| R33 | 开始弹窗改 3:4 竖版并重排 README；移除行动菜单 / 即时制选中面板的取消按钮，同格再点取消（机器人重放走 fromBot 跳过）；即时制选中炮兵 / 毒气显示火力与毒气范围；即时制放置改用棋盘浮层选朝向（4 / 8 箭头）；154 单测 / 构建 / ui-check 全过 |
| R34 | 第二版 3D 并入主程序（v0.3，战场特效版）：抽签页「3D绘图」开关；V2 形态炮兵双漆杆/毒气 V 形墙；5 层体积迷雾与毒气云、爆炸/炮击曳光/炮口焰/移动尘土/要塞坍塌/焦痕；战场残骸与暗角；俯视缩放相机、补给线、提示与 3D 朝向箭头；版本 V0.3、4:3 双栏 + 手机横屏标题页、音乐 v0.3 起播、两模式炮兵直射并移除开炮按钮；154 单测 / 构建 / 3D 探针 / 2D ui-check 全过 |
| R35 | 3D 成为对局本体（删标题页 3D 开关，2D 仅回退）；右侧毛玻璃 HUD + 相机让位，手机竖屏底部抽屉/横屏右侧栏；迷雾/毒气改 3 层体积云并支持 1.05s 渐显/1.3s 渐隐，雾/毒气淡出按真实帧间隔推进；异步 3D 挂载加 disposed 防护；154 单测 / 构建 / 3D 探针 / 15 张截图全过 |
| R36 | 启动预载页：先流式下载 3D 引擎（`three.min.js`）与全部 21 个音效，完成后再挂标题页；加载页下方的进度条与实时 B/s·KB/s·MB/s、错误重载/2D 兜底；加载期隐藏 2D 棋盘，154 单测 / 构建 / 3D 探针 / 冷缓存限速验证全过 |
| R37 | 标题页改黑场（近黑玻璃卡片、暖白正文、金色/铜金控件，非对局阶段不再灰按钮）；音效与环境音 OGG→MP3（20+1），运行时、预载、生成器与探针同步；三档尺寸截图、21 个 MP3 浏览器解码、154 单测 / 构建全过 |
| R38 | 3D 视觉修复：机器人红点禁用 3D 过渡、受损要塞去掉悬空垛口并贴地、棋子恢复 V2 锈迹材质、要塞序号 V2 字体放大居中填充（980px/1.96 平面）、要塞保护与炮兵/毒气范围加粗描边+斜纹；播放器按钮全部改内联 SVG、面板改黑玻璃深色主题；154 单测 / 构建 / 3D 探针 / 桌面与手机截图全过 |
| R39 | 补给线点击只重建覆盖层并保留流动相位；外围地面改 256 细节 + 1:1 低频焦土 macro、删除焦坑圆盘与远距烟团、铁丝网贴边并裁掉越界端点；3D HUD 增加可拖动把手（双击复位），首屏相机水平居中并放宽 1.26 倍露出背景；手机画布修回全屏；154 单测 / 构建 / 3D 探针 / 桌面与手机截图全过 |
| R40 | Windows 桌面端：Electron 主进程内置 127.0.0.1 静态服务 + 启动器（BOCCHI/v0.4/视差背景/毛玻璃按钮/GitHub 入口/点击音效）；多页构建 launcher.html；联机大厅（presence/房间/抽签定红蓝红先/残局指定先手/悔棋需同意/版本不一致跳 GitHub）；桌面端在主进程用 TCP 8883 跑 MQTT（WebSocket 8084 在本网络被封）、网页端 WSS 回退；即时制全量快照 4Hz 同步；便携版 zip 打包；154 单测 / 双页构建 / 双 Electron 实例端到端全过 |
| R41 | 启动器改版：文字靠上/深蓝毛玻璃按钮靠下、三入口（联机/本地/教学）、开场制作人头像与 Jingle、BGM 0.7→0.3、v0.4 长曲优先、图标与 favicon、共享背景与加载层、本地返回主页、联机关闭回启动器；联机新增房间密码、房主移除玩家、观战只读、聊天浮窗、对手操作红点（视角外隐藏）；教学模式 7 步固定流程；可放置提示改斜线阴影；154 单测 / 双页构建 / 三 Electron 实例联机与观战全过 |
| R42 | 跨页音频（启动器 100%→对局 30%、jingle 延迟、sessionStorage 续播、音乐母线修复）；开场文字放大/头像右置/渐显；icon.ico 写入 BOCCHI.exe；3D 悬停高亮、铁路上金色斜线提示、铁路加宽；即时制侧栏结构缓存与信息行原地更新（不闪）；本地即时制返回主页；教学 33 步箭头引导覆盖全部单位、建造要求与战斗操作（含屏障/要塞建造、炮兵转向）；载入页「加载模型」按桌面/网页区分、确认与规则弹窗统一、rules 去声明、README v0.4；tsc/test/build/3D 验收通过 |
| R43 | 教学改完整真实对局（80 步：真实建造/铺铁路/开炮/升级工兵/要塞展开/毒气/铁路推进/步兵自爆到实战胜利，蓝方固定脚本，无直接改棋盘）；浮动箭头改 2D 格子与 3D 格子/朝向按钮高亮；大本营步兵 2D/3D 高亮；孤立铁路复用直线模型；铁路可叠己方炮兵；音乐初始化提前到启动器前、场景切换不断；教学退出/结束回启动器；要塞/屏障/毒气/工兵文案补齐；155 单测 / 构建 / 80 步教学 / 3D 探针 / 音频探针全过 |
| R44 | 教学 80→85 步重排：补给链条、要塞十字通道、20–24 步观察顺序、炮兵转向、毒气蔓延与单位/铁路效果，蓝方脚本音效即时排空；规则与确认弹窗统一深色金边；启动器改 iframe 壳层，父文档持有唯一 MusicPlayer，本地/教学/联机退出只卸载 iframe，音乐 currentTime 连续且音量 30%↔100%，直接打开对局页仍兼容；155 单测 / 构建 / 85 步独立教学 / 壳层 E2E / 3D 探针全过 |
| R44.1 | 教学 85→88：补要塞保护要塞实操（第 23 步选要塞、第 24 步在旧要塞旁建第二座、蓝方再开炮被挡、第 25 步观察第一座仍 1 血），讲清编号更大/保护者须补给/只防炮击；蓝方 B9 再开火、B10 建步兵；155 单测 / 构建 / 88 步教学全过 |
| R45 | 安卓横屏移植（Capacitor 7.6.11）：新增 `android/` 工程与 `com.fromrhein.bocchi`；native 入口重定向到 launcher；沉浸式全屏、刘海 `NEVER`、系统返回键桥接；短横屏 CSS（启动器双列、侧栏 248–304px、按钮 38px）、教学提示避开 HUD、3D 相机 topInset + 水平让位；替换应用图标与深色启动主题；`versionCode 4 / 0.4.0`，APK 构建；Chromium 915×412 / 800×360 与 88 步教学通过，真机待验证 |
| R46 | 恢复开场黑幕与制作者、启动器重力视差与缩小选项、加载页共享背景；侧栏收窄并撑满、3D 让位，教学顶部预留锁定不再自动缩放；聊天触摸拖动修复；web/win/android 同步高音质 v0.1–v0.3；88 步教学 915×412/800×360 全绿、tsc/test/build 通过，真机待验证 |
| R47 | 安卓原生浮层 HUD：2D/3D 侧栏改绝对定位、宽度随视口、去掉整列黑底，棋盘/3D 让位；标题页选项下移、品牌上移、间距与宽度调整；曾加倾斜兜底，R48 取消 |
| R48 | 仅安卓：启动器改静止背景（center -12%，删除传感器与 ambient）、3D 平移限制在棋盘内并让出一格、设置/规则弹窗改 4:3 且更小（README 11px、其余字号不变）；设置主按钮真实点击可进对局；未重跑教学、真机待验证 |
| R49 | 仅安卓：启动器背景人物垂直居中；设置/规则弹窗改 16:9，左栏保持原宽、README 加宽；3D 平移边缘再让出 4 格；只构建 APK，未跑验证 |
