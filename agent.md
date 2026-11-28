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

（暂无进行中的轮次。新一轮开始时在此写下该轮策略，完成并验证后归档到第三节。）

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
├─ .gitignore          node_modules / dist / ui-check.png
├─ scripts/
│  └─ ui-check.mjs     playwright-core 驱动 Edge 跑最小交互流程
├─ src/
│  ├─ main.ts          应用入口：取 #app，装配状态与界面
│  ├─ style.css        全局样式（棋盘、棋子、候选栏、高亮）
│  ├─ vite-env.d.ts    /// <reference types="vite/client" />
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

### 3.4 启动链路

`index.html` → `<script type="module" src="/src/main.ts">` → `main.ts` 取 `#app` → `createGame()` 建局面 → `mountGame()` 搭界面 → `render(state)` 画首帧。找不到 `#app` 直接抛错，避免静默失败。

### 3.5 规则层（R1 已实现的核心）

**数据结构**
```
Cell  { railway: boolean; piece: Piece | null }
Piece { type: PieceType; owner: Player | null }        // 屏障 owner = null（双方共用）
Board = Cell[16][10]，board[row-1][col-1]；row 1..16 上→下，col 1..10 左→右
GameState { board, currentPlayer, selectedPiece, selectedRailCells }
```

**初始局面** `createInitialBoard`：模板 `[屏障, 步兵, 步兵, 屏障]` 写入红方 (1, 1..4)、蓝方 (16, 7..10)，屏障 `owner = null`。

**单位可落格** `canPlacePiece`，按顺序短路判定：
1. 越界 → 否
2. 格上已有棋子 → 否
3. 8 邻域内没有**己方**步兵 → 否
4. 该格有铁路 → 仅 `infantry` 可放，其余不行
5. 否则可放

**铁路三格** `canPlaceRailway`：恰好 3 格；全在界内；三格均为空地（无棋子、无铁路）；**每格**都与己方步兵 8 邻接壤；三格按上下左右四邻接连成一片。

**交互状态机** `clickCell`
- 未选棋子时点击棋盘 → 忽略。
- 选铁路：逐格点选；点已选格 → 取消该格；首格从 `getRailwayFirstCells` 取，第 2/3 格必须与已选格四邻接（`getRailwayNextCells`）且仍合法；满 3 格校验通过才铺轨并换手，校验失败回退最后一格；未满 3 格不消耗回合。
- 选其他棋子：点合法格 → 落子 → 换手 → 清空选择；点非法格不消耗回合。
- 换手 `finishTurn`：`currentPlayer` 取反、`selectedPiece` 置 null、清空 `selectedRailCells`。

**高亮** `getHighlightCells`：未选棋子返回空；铁路按「已选格数」返回首格集合或次格集合；其他棋子返回 `getPlaceableCells` 全量合法格。

### 3.6 渲染约定

- 棋盘用 CSS Grid：10 列 × 16 行，格宽由 CSS 变量 `--cell-size` 控制。
- 棋子字形：步兵 `O`、屏障 `X`、要塞 `■`、炮兵 `=`、毒气 `V`；颜色红 `#c0392b`、蓝 `#2857b8`、共用黑 `#1c1a16`。
- 铁路是地形：按上下左右四个方向是否有铁路，画 `.rail` 内的 `.up/.down/.left/.right` 线段，栅格与棋子共存（棋子在铁路之上）。
- 可放置格加 `.cell--highlight`（黄色荧光），已点选的铁路格加 `.cell--rail-picked`。
- 渲染层只读 `GameState`，不改状态；所有状态变更都走 `game.ts` 的导出函数，改完再 `render(state)` 重绘。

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

### 3.9 版本记录

| 轮次 | 内容 |
| --- | --- |
| R0 | 初始化 Vite + TS 工程骨架、规则书与工作手册；构建与 dev server 验证通过 |
| R1 | 规则书 v2（口径确认）；棋盘 10×16、1×4 大本营、候选栏 6 项、己方步兵接壤建造、铁路三格铺设、回合交替；规则层 16 个单测全过，构建通过，浏览器交互验证通过 |
