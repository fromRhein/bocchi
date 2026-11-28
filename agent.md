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
8. **规则书**：`rules.md` 由我维护，每次用户输入新规则时同步更新，并标注规则来源轮次。
9. **命名与注释**：变量名/函数名通俗易懂（英文小驼峰、语义直白），关键逻辑加中文注释。
10. **环境**：Node 24 / pnpm 已就绪，需要新工具自行安装（用户已开代理）。

## 二、当前轮次策略

### R7 轮（进行中：阻塞，等待用户裁定）

**状态**：规则已归档（rules.md 第 9 节），发现 5 组阻塞项，按注意事项第 7 条**停轮**，未写业务代码。

**已完成的非规则事项**：用户第 17 条（GitHub Pages）已核实——仓库 Settings → Pages 的 Source 已是 `GitHub Actions`，`https://fromrhein.github.io/bocchi/` 返回 200，无头浏览器跑通完整交互（落子 / 换手 / 建炮兵 / 转向 / 铺 1 格铁路），无 pageErrors。远端 R4 音效提交（fffb4e8 / f35d26b / 970738a / 48a3db7）保持不动，`music/` 未跟踪目录不入库。

**阻塞项**（详见 rules.md 9.1）：补给传导与阻断、工兵拆除语义、规则 6 荧光范围、横版棋盘落位、斜线方向。

**裁定后的实现策略草案**（待细化，按此执行）：
1. 棋盘转置：`BOARD_ROWS=10 / BOARD_COLS=16`，`getCell` 仍为 `board[row-1][col-1]`；初始大本营改由「转置映射」生成——旧 (r,c) → 新 (c,r)，红 `(1,1)(1,2)(1,3)(1,4)`、蓝 `(7,16)(8,16)(9,16)(10,16)`；`checkVictory` 与 `BASE_LAYOUT` 同步。
2. 补给层：新增 `src/game/supply.ts`，`computeSupply(board, player): boolean[][]`——以「已补给」集合做 BFS，每个已补给补给单位（步兵/铁路/要塞）把自身 + 8 邻域加入下一层，直到不动点；`isSupplied(state,coord)` 供行动校验调用；`GameState.supply` 缓存，任何棋盘变更后重算。
3. 行动门禁：`canPlacePiece` / `availableOptions` / 炮击 / 展开 / 毒气蔓延 / 要塞保护全部加 `isSupplied` 前置判定。
4. 工兵：`Piece.type` 增 `"sapper"`（由步兵升级而来），`GameState.menu` 给步兵追加「升级为工兵」；升级消耗本回合动作；工兵行动 = 拆铁路（选 ≤2 格，须自身或其 8 邻）/ 拆屏障（选 ≤2 个，须 8 邻）。
5. 矢量图标：新增 `src/ui/icons.ts`，用 SVG 画要塞（放大方块 + 居中编号）、炮兵（两条平行线，横竖同一路径旋转）、毒气（V 形开口按 facing 旋转）、工兵（圆 + 铲子）；候选栏与棋盘复用同一图标函数。
6. 斜线阴影：`.fire-zone`（红 `/`）、`.gas-zone`（绿 `\\`）用 `repeating-linear-gradient` 铺满格子，火力区无单位也画。
7. 布局：`.board` 改 16 列 × 10 行，`--cell: clamp(...)` 由视口最短板推导，整页 `overflow: hidden`；删除顶部状态栏，回合按钮左侧放红/蓝圆点。
8. 唯一真相：所有新增判定写成纯函数，单测覆盖补给连通/断链、工兵拆除、横版大本营、胜负判定。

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
├─ package.json        依赖与脚本
├─ tsconfig.json       TS 配置（include: src, vite.config.ts）
├─ vite.config.ts      Vite 配置（base "./"，端口 5173）
├─ .gitignore          忽略 node_modules / dist / docs / 素材 audio / *.m4a / 截图 / .tmp / .tools
├─ .github/workflows/
│  └─ deploy.yml       推送 main 自动构建 + 发布 GitHub Pages（失败自动开 issue 取证）
├─ scripts/
│  ├─ ui-check.mjs     playwright-core 驱动 Edge 跑最小交互流程
│  ├─ cdn-check.mjs    用无头浏览器打开任意 URL，检查棋盘是否渲染
│  ├─ make-single-file.mjs  把 docs/ 产物合并成自包含 docs/play.html
│  ├─ extract-mc-sounds.mjs 按 Minecraft 资产表解出 ogg 音效素材
│  ├─ audio-check.mjs  钩 play() 验证音效触发
│  ├─ mute-check.mjs   钩 Audio 实例验证音量/循环/静音
│  ├─ file-play-check.mjs 验证 file:// 打开 docs/play.html
│  ├─ sfx-check.mjs    验证建要塞/换回合/建炮兵各自播放哪个音效
│  ├─ make-ambient.mjs 合成环境音（风声）
│  ├─ make-music.mjs   配乐动态压缩 + 响度归一
│  └─ make-sfx.mjs     个别音效重制（换素材 + 增益）
├─ docs/               构建产物（含 play.html 与 audio/，已 gitignore）
├─ public/audio/       生产音频：sfx/*.ogg、ambient/open_air.ogg、music/theme.ogg
├─ audio/              素材库（Minecraft 解包结果，已 gitignore）
├─ src/
│  ├─ main.ts          应用入口：取 #app，装配状态与界面
│  ├─ style.css        全局样式（棋盘、棋子、候选栏、高亮）
│  ├─ vite-env.d.ts    /// <reference types="vite/client" />
│  ├─ audio/
│  │  └─ engine.ts     音频引擎：解锁、音效、环境音、配乐、静音
│  ├─ game/
│  │  ├─ types.ts      Player / PieceType / Piece / Cell / Board / Coord
│  │  ├─ board.ts      棋盘尺寸、坐标工具、初始大本营
│  │  ├─ rules.ts      接壤判定、单位可落格、铁路可铺判定
│  │  ├─ rules.test.ts 规则层单测
│  │  └─ game.ts       游戏状态与点击处理
│  └─ ui/
│     └─ render.ts     DOM 渲染（棋盘 + 候选栏 + 状态栏）
├─ rules.md            规则书（按轮次维护）
└─ agent.md            本手册
```

### 3.3 常用命令

- `pnpm dev`：开发服务器（http://127.0.0.1:5173）
- `pnpm build`：`tsc --noEmit` 类型检查 + 打包到 `dist/`
- `pnpm test`：规则层单测
- `pnpm ui-check`：用真实浏览器跑一遍最小交互流程（需先起 dev server）
- `pnpm preview`：预览构建产物
- `pnpm ambient`：重新合成环境音 `public/audio/ambient/open_air.ogg`
- `pnpm music`：重做配乐动态压缩 `public/audio/music/theme.ogg`（需根目录有源曲 `*.m4a`）
- `pnpm sfx`：重制个别音效（目前是要塞/炮兵/换回合三个，换素材后补增益）
- `node scripts/sfx-check.mjs`：验证这三类动作在浏览器里播放的是哪个音效文件
- `pnpm build:docs`：打包到 `docs/`（供 CDN 直链或下载）
- `node scripts/make-single-file.mjs`：由 `docs/` 生成自包含单文件 `docs/play.html`（音频在 `docs/audio/`）
- `node scripts/cdn-check.mjs <URL>`：无头浏览器打开任意地址，报告棋盘格数/候选栏数/报错
- `node scripts/audio-check.mjs`：验证点击/落子触发对应音效（需先 `pnpm preview`）
- `node scripts/mute-check.mjs`：验证配乐/环境音音量、循环与静音行为
- `node scripts/file-play-check.mjs`：验证 `file://` 打开 `docs/play.html` 可玩且有声音

### 3.4 启动链路

`index.html` → `<script type="module" src="/src/main.ts">` → `main.ts` 取 `#app` → `createGame()` 建局面 → `mountGame()` 搭界面 → `render(state)` 画首帧。找不到 `#app` 直接抛错，避免静默失败。

### 3.5 规则层实现（R1 基础 + R3 全量规则）

**数据结构**（`src/game/types.ts`）
```
Cell  { railway: boolean; piece: Piece | null; gas: Player | null }
Piece { type, owner: Player | null, hp, serial?, orientation?, facing?,
        expanded?, gasCells?: Coord[], gasBlocked? }
Board = Cell[16][10]，board[row-1][col-1]；row 1..16 上→下，col 1..10 左→右
GameState { board, currentPlayer, turnUsed, selectedPiece, railPlan, menu, aiming,
            moving, placingAt, placingType, turning, message, winner, serials, history }
```
- 屏障 `owner = null`（双方共用）；`gas` 是地形层，可与棋子同格共存。
- `serial`：每方要塞按建造顺序从 1 累加，用于「本局第几个」显示与要塞互保的大小比较。
- `history`：每步操作前压入状态快照，悔棋 = 弹出并恢复（保留 history 数组本身，才能连续悔）。

**初始局面** `createInitialBoard`：模板 `[屏障, 步兵, 步兵, 屏障]` 写入红方 (1,1..4)、蓝方 (16,7..10)。

**回合状态机**（`src/game/game.ts`）
- 一个回合只有**一个动作**：建造 / 爆炸 / 展开 / 开炮 / 转向 / 沿铁路移动，用 `useAction` 置 `turnUsed = true`；动作做完**不自动换手**，必须手动点「进入下一回合」。
- `endTurn`：若 `railPlan` 非空且本回合未行动 → 先 `canPlaceRailway` 校验再铺轨；随后换手、清空全部临时选择、`turnUsed = false`，并执行毒气蔓延（`spreadGasForPlayer` + `applyAllGasEffects`）。
- `handleCellClick` 决策顺序：胜负已定→返回；`placingType`/`turning` 等朝向→返回；`aiming` 选炮击目标；`moving` 选移动落点；`selectedPiece` 建造 / 铁路点选；否则点棋子开行动菜单（`availableOptions` 为空则提示「这个棋子现在没有可用行动」）。
- `availableOptions`：步兵→爆炸；要塞→展开（未展开过）；炮兵→开炮 / 转向 / 沿铁路移动（在铁路上时）；毒气→转向。均要求本回合未行动，只有「移动后免费转向」是例外（`state.menu` 已在同一格时额外给 turn）。
- `chooseAction` / `chooseOrientation` / `cancelPending`：动作选择、朝向选择（分新放置与转向两个分支）、取消当前点选。

**建造判定** `canPlacePiece`（顺序短路，`src/game/rules.ts`）
1. 越界或格上已有棋子 → 否；
2. 铁路格只允许步兵 / 炮兵（炮兵可建在铁路上）；
3. 炮兵、毒气发生器各自上限 3（`MAX_ARTILLERY` / `MAX_POISON`）；
4. 通路 A：邻接己方步兵，且 `isDiagonalBlocked` 不成立（四正交相邻两向都有屏障时，夹住的斜角不能放）；
5. 通路 B：要塞通行，仅限步兵——目标格与己方要塞四邻相邻，且该要塞四邻站着己方步兵；
6. 通路 C：铁路延线，仅限步兵 / 炮兵——己方（含共有）铁路上的己方步兵，沿同一连通铁路 `collectRailNetwork` 能到的空格。

**铁路** `canPlaceRailway`：1..3 格、互不重复、每格空地；连通时只需起点接壤己方步兵，不连通时每格都要接壤。`getRailwayFirstCells` / `getRailwayNextCells` 提供连续点选候选。`railwayOwner` / `isOwnRailway` 实现「空铁路共有、有己方棋子即归该方」。

**炮兵**（`src/game/effects.ts`）
- `artilleryZoneCells`：沿开口方向**第 1 格起算**的 3 宽 × 3 深，两个开口各一份；`orientation` 决定打横还是打竖。
- `isProtectedFromArtillery`：己方要塞 8 邻保护；要塞对要塞时保护者 `serial` 必须**大于**目标（后建挡先建）。
- `fireAt`：`hp - 1`，≤0 移除；`artilleryTargets` 过滤掉被保护与空格。

**爆炸 / 展开 / 毒气**
- `bombAt`：自身 + 上下左右清棋子，并把途经格的 `railway` 置 false（爆炸毁铁路）。
- `expandFortressAt`：清 8 邻域棋子（含己方、含铁路上的步兵，铁路本身保留），`expanded = true`，四方向非铁路空位生成 `barrier(null)`。
- `spreadGasForPlayer`：逐发生器检查——自身格已有毒气 / 已 `gasBlocked` 则跳过；`gasCells` 已达 5 则置 `gasBlocked`；下一格出界或撞要塞 → `gasBlocked`；否则写入 `cell.gas` 并 `applyGasOnCell`（步兵立即移除）。
- `applyGasOnCell` **必须先判 `if (!cell.gas) return;`**，否则会在没有毒气的格子上误清步兵（本轮踩过的坑）。
- `isParalyzedByGas`：炮兵 / 发生器所在格有毒气 → 丧失行动力，「直至毒气消散」按实时推导，不设回合数。

**胜负** `checkVictory`：红方 (1,2)(1,3)、蓝方 (16,8)(16,9)；某方这两格上没有己方步兵 → 对方获胜（重建的步兵也算存在）。

### 3.6 渲染约定

- 棋盘用 CSS Grid：10 列 × 16 行，格宽由 CSS 变量 `--cell` 控制；`.cell[data-row][data-col]` 是统一的可点选单元。
- 棋子字形：步兵 `O`、屏障 `X`、要塞 `■`、炮兵横 `=` / 竖 `‖`、毒气 `V`；颜色红 `#c0392b`、蓝 `#2c5fd0`、共用黑 `#3a3a3a`。
- 铁路是地形：按上下左右四向是否也有铁路画 `.rail-seg.rail-{up,down,left,right}` + 中心 `.rail-dot`，与棋子共存、棋子在铁路之上。
- 高亮类：`.hint`（可放置，黄）、`.target`（炮击目标，红）、`.picked`（已点选的铁路格，绿框）、`.shield`（己方要塞保护范围，浅蓝）。
- 状态类：`.gas.gas-red/.gas-blue`（毒气迷雾）、`.piece.paralyzed`（被毒气瘫痪，灰化降透明）、`.piece.damaged`（要塞仅剩 1 血，画斜线）、`.serial`（要塞编号角标）。
- 侧栏：`.palette` 候选栏、`.counts` 数量提示、`.panel` 行动菜单 / 朝向选择 / 回合按钮、`.winner` 胜负、`.help` 操作说明。
- 渲染层只读 `GameState`，不改状态；所有状态变更走 `game.ts` 的导出函数，改完调用 `render(state)` 重绘（当前实现是整盘重建，160 格无性能问题）。
### 3.7 后续轮次的实现约定

- 新规则先在 `rules.md` 落条文，再在第二节写策略，最后编码。
- 规则判定继续写成纯函数（输入局面 → 输出合法着法/结果），便于单测。
- 新增棋子/规则时优先扩展 `types.ts` 的 `PieceType` 与 `rules.ts` 的判定分支，避免把规则散落到渲染层。

### 3.8 已踩过的坑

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
   - `vite.config.ts` 的 `server.allowedHosts` 必须含 `.trycloudflare.com`，否则 Vite 的 Host 校验返回 403。
3. **单文件 docs/play.html（离线兜底）**
   - `pnpm build:docs && node scripts/make-single-file.mjs` 生成自包含 `docs/play.html`：CSS/JS 全部内联、去掉 `type="module"`，双击即可玩，也能直接发给别人。
   - 音频保持独立文件（`docs/audio/`），因此 play.html 必须和 `audio/` 同目录；这也是它从仓库根移到 `docs/` 的原因。

相关坑：
- jsDelivr / statically.io 把 `.html` 按 `text/plain` 返回，浏览器只显示源码，不能当网页托管（JS/CSS 正常）。
- 未登录、无 token 时读不到 Actions 运行日志（`/actions/runs/<id>` 重定向到 commit 页）。因此工作流在失败时用 `gh issue create` 把日志写进 issue（issue 页匿名可读），这是本项目排查 CI 的主要手段。

### 3.10 音频系统（R4）

- **素材**：音效取自 Minecraft 资源包（`scripts/extract-mc-sounds.mjs` 按 `indexes/34.json` 解出 4961 个 ogg 到 `audio/minecraft/sounds`，素材目录与 `*.m4a` 均 gitignore）；配乐由用户提供的 `v0.1-(shubert-sym.9-mvt.2).m4a` 用 ffmpeg 转 opus 64k。生产素材只放 `public/audio/`：`sfx/*.ogg`（18 个）、`ambient/open_air.ogg`、`music/theme.ogg`，Vite 会原样复制到 `dist/` 与 `docs/`。
- **引擎**：`src/audio/engine.ts` 导出单例 `audio`。`unlock()` 首次手势后起播两条循环长音轨；`play(id)` 每次 `new Audio(...)` 播一次性音效（允许叠音，播完即弃）；`setMuted()` 同时静音并暂停/恢复长音轨。
- **环境音（开阔户外，60 秒无缝循环）**：不用现成的雨声/水下音，改用 ffmpeg 合成——粉红噪声经 `acrossfade` 首尾交叉成无缝循环，再过 90 Hz 高通 + 520 Hz 低通 + `tremolo=f=0.1:d=0.25` 做一层缓慢起伏的低频风声。刻意保持单调：**不加鸟叫、水声等可辨识事件**（R5 按用户要求删掉鸟鸣），避免从背景里"跳"出来。整段 `mean_volume` 约 -37 dB，比 R4 再轻 7 dB。
- **配乐动态压缩（R5）**：源曲是交响曲，段落强弱相差约 20 LU，直接循环会忽大忽小。`scripts/make-music.mjs`（`pnpm music`）先过 `acompressor`（阈值 -20 dB、比率 2.5:1、40 ms 启动、900 ms 释放）压动态，再 `loudnorm=I=-19:TP=-3:LRA=6` 做响度归一，最后 `alimiter=level=false:limit=0.55` 兜底限幅，输出 opus 64k。实测 `I: -14.4 → -18.9 LUFS`、`LRA: 19.7 → 7.3 LU`、峰值 `-3.7 dBFS`。
- **音量关系**：音效 0.35~0.85（默认 0.6）> 环境音 0.16（约 -53 dB，若有若无）> 配乐 0.12，满足「配乐比音效小声」。
- **音效素材溯源与替换（R6）**：用 `find … -printf '%s %p\n'` 建"字节数 → 素材路径"索引，再用 `ffprobe` 时长排掉同大小的撞车项，就能反查每个音效的来源。据此发现 `fortress`=`random/anvil_land`、`artillery`=`random/anvil_use`（铁砧，mean -14 dB、峰值满幅，比配乐响 20 dB，正是"突兀"的根源）、`endturn`=`block/bell/bell_use01`（铜钟）。三者改用 `block/deepslate/place1/place3` 与 `block/calcite/place2` 的方块放置音，并各补 +6/+7/+6 dB 增益（`scripts/make-sfx.mjs`），实际响度落在 -32 dB 上下，听得见但不扎耳朵。其余 15 个音效来源一并记录在脚本注释里可按需替换。
- **事件通道**：`GameState.events: SoundId[]` + `emit(state, id)`；规则层只登记事件，`main.ts` 的 `flushSounds()` 在每次交互后取走并播放。这样 `render()` 可以反复重绘而不会重播音效。
- **映射（18 种）**：click 选棋子/点格、place 建步兵或屏障、fortress 建要塞、artillery 建炮兵、poison 建毒气、rail 铺铁路结算、endturn 换回合、undo 悔棋、bomb 爆炸、expand 要塞展开、fire 炮击命中、turn 转向、move 沿铁路移动、gas 毒气蔓延/改向、kill 单位被清除、remove 格内棋子移除、invalid 非法操作（`note/bass.ogg`）、win 终局。
- **静音开关**：`state.muted` 存在游戏状态里，回合框按钮切换（🔊 声音 / 🔇 静音）；静音时 `play()` 直接返回，长音轨 `pause()`。

### 3.11 版本记录

| 轮次 | 内容 |
| --- | --- |
| R0 | 初始化 Vite + TS 工程骨架、规则书与工作手册；构建与 dev server 验证通过 |
| R1 | 规则书 v2（口径确认）；棋盘 10×16、1×4 大本营、候选栏 6 项、己方步兵接壤建造、铁路三格铺设、回合交替；规则层 16 个单测全过，构建通过，浏览器交互验证通过 |
| R2-infra | 对外可玩三路径：GitHub Pages 工作流（待管理员启用）、cloudflared 临时隧道、单文件 play.html；新增 cdn-check/make-single-file 脚本；CI 失败自动开 issue 取证；清理误提交的 .tmp |
| R3 | 规则书 v4（8.3 裁定表）；实现全部 R3 规则：手动换回合 + 悔棋、爆炸、要塞展开与编号、要塞保护、要塞通行、铁路延伸建造、炮兵 3×3 炮击/转向/沿铁路移动、毒气发生器蔓延与瘫痪、屏障封角、胜负判定；27 个单测全过，浏览器交互验证通过 |
| R4 | 音频系统：18 种音效 + 雨声环境音 + 循环配乐（音量低于音效）+ 静音开关；单文件版改到 docs/play.html 以带上音频；新增 audio-check / mute-check / file-play-check 验证脚本；类型检查、27 个单测、构建与浏览器验证通过 |
| R6 | 换掉突兀的金属音：建要塞/建炮兵由铁砧音、换回合由铜钟音改为 deepslate/calcite 方块放置音并补增益，运行音量下调；新增 make-sfx / sfx-check 脚本；27 个单测与浏览器验证通过 |
| R5 | 音频调优：环境音去掉鸟鸣并按用户"仍偏突出"的反馈再降 7 dB（低通 520 Hz、起伏 0.25、播放音量 0.16）；配乐加入动态压缩 + 响度归一（LRA 19.7 → 7.3 LU，I -18.9 LUFS，峰值 -3.7 dBFS）；新增 make-ambient / make-music 可复现脚本；27 个单测与浏览器验证通过 |
