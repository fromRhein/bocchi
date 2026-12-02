import {
  BOARD_COLS,
  DIRECTION_DELTA,
  baseInfantryCells,
  coordKey,
  getCell,
  inBounds,
  isInfantryLike,
  sameCoord,
} from "../game/board";
import { artilleryTargets, artilleryZoneCells, isParalyzedByGas } from "../game/effects";
import { getHighlightCells, remainingCounts, supplyView } from "../game/game";
import type { ActionKind, GameState } from "../game/game";
import { fortressProtectionCells } from "../game/rules";
import { computeSupplyCells, computeSupplyLinks } from "../game/supply";
import type { BuildChoice, Cell, Coord, Direction8, Orientation, Piece, Player } from "../game/types";
import { createPaletteIcon, createPieceIcon } from "./icons";
import { renderMarkdown } from "./markdown";
// 规则正文直接取 rules.md（Vite 的 ?raw 导入），规则书改一次弹窗就同步一次
import rulesText from "../../rules.md?raw";
// 开始弹窗右栏直接显示用户的 README；只读，不修改文件
import readmeText from "../../README.md?raw";

/** 候选栏可建造的项目 */
const PALETTE: { choice: BuildChoice; label: string }[] = [
  { choice: "infantry", label: "步兵" },
  { choice: "barrier", label: "屏障" },
  { choice: "fortress", label: "要塞" },
  { choice: "artillery", label: "炮兵" },
  { choice: "poison", label: "毒气" },
  { choice: "railway", label: "铁路" },
];

/** 行动按钮文字 */
const ACTION_LABEL: Record<ActionKind, string> = {
  bomb: "爆炸",
  expand: "展开",
  fire: "开炮",
  turn: "转向",
  move: "沿铁路移动",
  turnGas: "毒气转向",
  upgrade: "升级为工兵",
  demolishRail: "拆除铁路",
  demolishBarrier: "拆除屏障",
};

/** 八方向按钮文字 */
const DIRECTION_LABEL: Record<Direction8, string> = {
  up: "↑",
  upRight: "↗",
  right: "→",
  downRight: "↘",
  down: "↓",
  downLeft: "↙",
  left: "←",
  upLeft: "↖",
};

/** 棋盘格四邻的铁路线段 */
const RAIL_SIDES: { name: "up" | "down" | "left" | "right"; dr: number; dc: number }[] = [
  { name: "up", dr: -1, dc: 0 },
  { name: "down", dr: 1, dc: 0 },
  { name: "left", dr: 0, dc: -1 },
  { name: "right", dr: 0, dc: 1 },
];

/** SVG 命名空间（补给链路用矢量画线） */
const SVG_NS = "http://www.w3.org/2000/svg";

/** 公开仓库地址：开始弹窗底部的仓库链接 */
const REPO_URL = "https://github.com/fromRhein/bocchi";

/** 当前版本号：显示在开始弹窗最下方 */
const VERSION_LABEL = "V0.1 测试版";

export interface GameHandlers {
  onSelectPalette: (choice: BuildChoice) => void;
  onCellClick: (coord: Coord) => void;
  onEndTurn: () => void;
  onUndo: () => void;
  onAction: (kind: ActionKind) => void;
  onOrientation: (value: Orientation | Direction8) => void;
  onDemolishConfirm: () => void;
  onCancel: () => void;
  /** 抽签：随机决定人机先后手 */
  onDraw: () => void;
  /** 再来一局：回到抽签界面 */
  onRestart: () => void;
  /** 抽签前选择机器人思考时间（1 / 3 / 5 秒） */
  onThinkChange: (ms: number) => void;
  /** 抽签前调整棋盘行数（5~20，列按比例） */
  onBoardRowsChange: (rows: number) => void;
  /** 抽签前开关战争迷雾 */
  onFogChange: (enabled: boolean) => void;
  /** 抽签前切换回合制 / 即时制 */
  onModeChange: (mode: "turn" | "instant") => void;
  /** 即时制行动点档位 */
  onInstantTierChange: (tier: 0 | 1 | 2) => void;
  /** 只结算铁路，不结束回合 */
  onSettleRailway: () => void;
  /** 把当前进度导出成文件 */
  onExport: () => void;
  /** 从文件恢复进度 */
  onImport: (file: File) => void;
}

/** 对局阶段：抽签 / 对弈中 / 已结束 */
export type MatchPhase = "draw" | "playing" | "over";

/** 机器人鼠标位置：棋盘格子，或侧栏里的某个按钮 */
export type BotCursor = { kind: "cell"; coord: Coord } | { kind: "element"; selector: string };

/** 主程序交给渲染层的人机对局信息 */
export interface MatchView {
  phase: MatchPhase;
  /** turn = 回合制人机；instant = 即时制人机对抗 */
  mode: "turn" | "instant";
  humanSide: Player | null;
  botSide: Player | null;
  /** 人类输入被锁住（机器人正在操作，或还没抽签） */
  locked: boolean;
  /** 机器人正在思考 / 操作 */
  botThinking: boolean;
  cursor: BotCursor | null;
  /** 机器人单回合思考时间（毫秒），抽签前三档选择 */
  thinkMs: number;
  /** 对局前选择的棋盘行数（5~20），列数按比例自动算 */
  boardRows: number;
  /** 战争迷雾：只显示当前观察者补给范围内的信息 */
  fog: boolean;
  /** 即时制行动点档位：0=0.5/秒，1=1/秒，2=1.5/秒 */
  instantTier: 0 | 1 | 2;
}

export type GameView = { render: (state: GameState, match: MatchView) => void };

/** 造一个元素 */
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** 毒气还能往前推几格（沿开口方向，最多 5 格，撞要塞或出界就停） */
function gasPathCells(board: GameState["board"], coord: Coord, piece: Piece): Coord[] {
  const result: Coord[] = [];
  if (piece.gasBlocked) return result;
  const delta = DIRECTION_DELTA[piece.facing ?? "up"];
  // R16：只预览当前方向还没冒出来的格子；旧方向的毒气由 cell.gas 正常显示
  const gasPath = piece.gasPath ?? [];
  const used = gasPath.length;
  // 从「当前方向最后一格」继续往外推，而不是从发生器本身重算：
  // 否则中途在毒气格上建了要塞时，会把预订路径整段截断。
  const start = used > 0 ? gasPath[used - 1] : coord;
  let row = start.row;
  let col = start.col;
  for (let step = used; step < 5; step++) {
    row += delta.dr;
    col += delta.dc;
    if (!inBounds(row, col)) break;
    const cell = getCell(board, row, col);
    if (cell.piece && cell.piece.type === "fortress") break;
    result.push({ row, col });
  }
  return result;
}

type ZoneView = { cells: Set<string>; player: Player | null };

const EMPTY_ZONE: ZoneView = { cells: new Set<string>(), player: null };

/**
 * 当前被「选中」的单位：点棋子打开行动菜单、开炮瞄准、选新朝向都算。
 * 火力区与毒气预定路径只在选中时显示（R11）。
 */
function selectedUnit(state: GameState): { coord: Coord; piece: Piece } | null {
  const coord = state.menu
    ? state.menu.coord
    : state.aiming
      ? state.aiming
      : state.turning
        ? state.turning.coord
        : null;
  if (!coord) return null;
  const piece = getCell(state.board, coord.row, coord.col).piece;
  if (!piece || piece.owner !== state.currentPlayer) return null;
  return { coord, piece };
}

/** 选中炮兵的火力区；没选中炮兵时为空（平时不显示） */
function fireZoneCells(state: GameState): ZoneView {
  const unit = selectedUnit(state);
  if (!unit || unit.piece.type !== "artillery") return EMPTY_ZONE;
  if (isParalyzedByGas(getCell(state.board, unit.coord.row, unit.coord.col))) return EMPTY_ZONE;
  if (!computeSupplyCells(state.board, unit.piece.owner!).has(coordKey(unit.coord))) return EMPTY_ZONE;
  const cells = new Set<string>();
  for (const zone of artilleryZoneCells(state.board, unit.coord, unit.piece.orientation)) {
    cells.add(coordKey(zone));
  }
  return { cells, player: unit.piece.owner };
}

/** 选中毒气发生器「还没冒出来」的预定路径；没选中发生器时为空 */
function gasZoneCells(state: GameState): ZoneView {
  const unit = selectedUnit(state);
  if (!unit || unit.piece.type !== "poison") return EMPTY_ZONE;
  if (isParalyzedByGas(getCell(state.board, unit.coord.row, unit.coord.col))) return EMPTY_ZONE;
  if (!computeSupplyCells(state.board, unit.piece.owner!).has(coordKey(unit.coord))) return EMPTY_ZONE;
  const cells = new Set<string>();
  for (const path of gasPathCells(state.board, unit.coord, unit.piece)) cells.add(coordKey(path));
  return { cells, player: unit.piece.owner };
}

/**
 * 本回合「现在就能动」的己方单位（右上角黄点）：
 * 接了补给、没被毒气瘫痪、本回合还没用掉行动；炮兵还要火力区里真有目标。
 */
function readyActionCells(state: GameState, supply: Record<Player, Set<string>>): Set<string> {
  const result = new Set<string>();
  if (state.winner) return result;
  const lit = supply[state.currentPlayer];
  for (let row = 1; row <= state.board.length; row++) {
    for (let col = 1; col <= (state.board[0]?.length ?? BOARD_COLS); col++) {
      const coord = { row, col };
      const cell = getCell(state.board, row, col);
      const piece = cell.piece;
      if (!piece || piece.owner !== state.currentPlayer) continue;
      const key = coordKey(coord);
      if (!lit.has(key) || isParalyzedByGas(cell)) continue;
      if (piece.type === "artillery") {
        // R12：开炮不占行动，所以即使本回合已经建造/行动过，只要这门炮还没开过炮就提醒
        // R16：刚部署的炮兵当回合不能开炮，不亮黄点
        if (
          state.firedArtillery.includes(key) ||
          state.movedArtillery.includes(key) ||
          state.deployedArtillery.includes(key) ||
          state.turnedArtillery.includes(key) ||
          state.resupplyLockedArtillery.includes(key)
        ) {
          continue;
        }
        if (artilleryTargets(state.board, coord, piece.orientation, supply).length > 0) result.add(key);
        continue;
      }
      // 其余单位都要用掉本回合唯一的行动才能动，行动用掉后不再提示
      if (state.turnUsed) continue;
      // 毒气只有「已经停住、本回合可转向」时才值得提醒
      if (piece.type === "poison" && piece.gasTurnReady) result.add(key);
    }
  }
  return result;
}

/** 棋盘坐标 → 格子中心的 SVG 坐标（一格 = 1 个用户单位） */
function cellCenter(coord: Coord): { x: number; y: number } {
  return { x: coord.col - 0.5, y: coord.row - 0.5 };
}

/**
 * 补给链路：把补给怎么从大本营传导下去画成棋子/铁路之间的动态虚线。
 * 棋盘是等大的正方形格，viewBox 直接用当前行 / 列数，一格一个单位，
 * 换分辨率时线宽会自动跟着格子缩放。
 */
function createSupplyLinks(state: GameState, viewer: Player | null): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  // 补给链路始终流动（R11：用户要求任何时候都能看出补给在传导）
  svg.setAttribute("class", "supply-links animated");
  const rows = state.board.length;
  const cols = state.board[0]?.length ?? BOARD_COLS;
  svg.setAttribute("viewBox", "0 0 " + cols + " " + rows);
  // 线的两端各缩进一点，让虚线只出现在两枚棋子的空隙里，不会戳进图标内部
  const trim = 0.26;
  const lines: SVGLineElement[] = [];
  for (const link of computeSupplyLinks(state.board)) {
    // 阴影模式只画玩家自己的补给线，敌人的补给线藏起来
    if (viewer !== null && link.player !== viewer) continue;
    const from = cellCenter(link.from);
    const to = cellCenter(link.to);
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    const unitX = dx / length;
    const unitY = dy / length;
    const line = document.createElementNS(SVG_NS, "line");
    line.setAttribute("x1", String(from.x + unitX * trim));
    line.setAttribute("y1", String(from.y + unitY * trim));
    line.setAttribute("x2", String(to.x - unitX * trim));
    line.setAttribute("y2", String(to.y - unitY * trim));
    // 明暗只区分「主干 / 支线」，不再区分敌我；敌我靠红蓝本身的颜色区分
    line.setAttribute("class", "supply-line " + link.player + " " + link.kind);
    svg.append(line);
    lines.push(line);
  }
  // R16：用 requestAnimationFrame 自己推进虚线偏移。
  // 不再依赖 CSS animation / prefers-reduced-motion，系统关掉动画时也会流动。
  const cycle = 0.28;
  const speed = 0.42;
  let offset = 0;
  let lastTime = performance.now();
  const tick = (now: number): void => {
    if (!svg.isConnected) return;
    offset = (offset + ((now - lastTime) / 1000) * speed) % cycle;
    lastTime = now;
    for (const line of lines) line.style.strokeDashoffset = String(-offset);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return svg;
}

/** 装配界面 */
export function mountGame(root: HTMLElement, handlers: GameHandlers) {
  root.innerHTML = "";
  const wrapper = element("div", "app");
  const layout = element("div", "layout");
  const viewport = element("div", "board-viewport");
  const boardEl = element("div", "board");
  const side = element("aside", "side");
  viewport.append(boardEl);
  layout.append(viewport, side);
  wrapper.append(layout);
  root.append(wrapper);

  // 棋盘缩放：滚轮/双指以指针为锚点，缩放后保持锚点下的格子不动
  const MIN_ZOOM = 0.6;
  const MAX_ZOOM = 2.5;
  let zoom = 1;
  let pinchStartDistance = 0;
  let pinchStartZoom = 1;
  let pinching = false;
  let suppressClick = false;
  let suppressClickTimer = 0;
  const touchPoints = new Map<number, { x: number; y: number }>();

  /** 把缩放值夹在允许范围内 */
  const clampZoom = (value: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));

  /** 更新 --zoom，并调整滚动位置让锚点下的棋盘位置不动 */
  function applyZoom(next: number, clientX?: number, clientY?: number): void {
    const target = clampZoom(next);
    if (Math.abs(target - zoom) < 0.001) return;
    const oldZoom = zoom;
    const boardRect = boardEl.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    // 指针不在棋盘上（例如滚轮停在留白处）时，以视口中心为锚点
    const anchorX =
      clientX !== undefined && clientX >= boardRect.left && clientX <= boardRect.right
        ? clientX
        : viewportRect.left + viewportRect.width / 2;
    const anchorY =
      clientY !== undefined && clientY >= boardRect.top && clientY <= boardRect.bottom
        ? clientY
        : viewportRect.top + viewportRect.height / 2;
    const relativeX = anchorX - boardRect.left;
    const relativeY = anchorY - boardRect.top;
    zoom = target;
    boardEl.style.setProperty("--zoom", target.toFixed(3));
    boardEl.dataset.zoom = target.toFixed(2);
    // 等浏览器完成缩放后的布局，再补滚动，锚点才不会跳
    requestAnimationFrame(() => {
      const nextRect = boardEl.getBoundingClientRect();
      const scale = target / oldZoom;
      viewport.scrollLeft += nextRect.left + relativeX * scale - anchorX;
      viewport.scrollTop += nextRect.top + relativeY * scale - anchorY;
    });
  }

  boardEl.dataset.zoom = "1";
  viewport.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      // deltaMode 为 1 时单位是「行」，按像素换算
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      applyZoom(zoom * Math.exp(-delta * 0.0015), event.clientX, event.clientY);
    },
    { passive: false },
  );

  /** 两指的距离和中点，用于捏合缩放 */
  function pinchInfo(): { distance: number; centerX: number; centerY: number } {
    const points = [...touchPoints.values()];
    if (points.length < 2) return { distance: 0, centerX: 0, centerY: 0 };
    const a = points[0]!;
    const b = points[1]!;
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      centerX: (a.x + b.x) / 2,
      centerY: (a.y + b.y) / 2,
    };
  }

  viewport.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.size === 2) {
      pinching = true;
      suppressClick = true;
      const info = pinchInfo();
      pinchStartDistance = Math.max(1, info.distance);
      pinchStartZoom = zoom;
    }
  });

  window.addEventListener("pointermove", (event) => {
    if (!touchPoints.has(event.pointerId)) return;
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!pinching || touchPoints.size !== 2) return;
    const info = pinchInfo();
    applyZoom(pinchStartZoom * (info.distance / pinchStartDistance), info.centerX, info.centerY);
  });

  /** 手指抬起：结束捏合，并短暂吞掉浏览器补发的 click */
  const endPointer = (event: PointerEvent): void => {
    if (!touchPoints.delete(event.pointerId)) return;
    if (touchPoints.size < 2) pinching = false;
    if (!suppressClick) return;
    window.clearTimeout(suppressClickTimer);
    suppressClickTimer = window.setTimeout(() => {
      suppressClick = false;
    }, 350);
  };
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);
  viewport.addEventListener(
    "click",
    (event) => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

  // 毒气消散动画：记住上一帧的毒气格，消失后 0.5 秒内用 CSS 动画淡出
  let previousGasKeys = new Set<string>();
  // 迷雾消散动画：上一帧被阴影盖住、这一帧露出来的格子，淡出 0.5 秒
  let previousFogKeys = new Set<string>();
  const fogFadeUntil = new Map<string, number>();
  const gasFadeUntil = new Map<string, number>();

  /** 渲染一个格子 */
  function renderCell(
    state: GameState,
    coord: Coord,
    highlights: Coord[],
    protection: { red: Set<string>; blue: Set<string> },
    fire: ZoneView,
    gas: ZoneView,
    supply: Record<Player, Set<string>>,
    ready: Set<string>,
    fogViewer: Player | null,
    ghost: boolean,
    now: number,
  ): HTMLElement {
    const cell: Cell = getCell(state.board, coord.row, coord.col);
    const key = coordKey(coord);
    const node = element("div", "cell");
    node.dataset.row = String(coord.row);
    node.dataset.col = String(coord.col);

    // 战争迷雾：观察者补给范围外全部遮住；但自己断补给的棋子仍露出脚下这一格
    const fogged =
      fogViewer !== null &&
      !supply[fogViewer].has(key) &&
      !(cell.piece !== null && cell.piece.owner === fogViewer);
    if (fogged) {
      node.classList.add("fog");
      node.append(element("div", "fog-cover"));
      // 铁路建造时，可建范围和已选格要能穿透阴影显示；阴影底本身仍保留
      if (state.selectedPiece === "railway" && !ghost) {
        const picked = state.railPlan.some((item) => sameCoord(item, coord));
        const buildable = highlights.some((item) => sameCoord(item, coord));
        if (picked || buildable) {
          node.classList.add("fog-buildable");
          node.append(element("div", picked ? "fog-range-picked" : "fog-range"));
        }
      }
      node.addEventListener("click", () => handlers.onCellClick(coord));
      return node;
    }

    // 刚散去的迷雾：盖一层与阴影相同的纹理，交给 CSS 在 0.5 秒内淡出
    const fogFadeEnd = fogFadeUntil.get(key);
    if (fogFadeEnd !== undefined && fogFadeEnd > now) {
      node.append(element("div", "fog-fade"));
    }

    // 毒气：预定路径是浅绿斜线，已经冒出来的毒气格是更深的绿斜线（都不铺底色）
    if (!ghost && gas.player !== null && gas.cells.has(key)) node.classList.add("zone-gas");
    if (cell.gas) node.classList.add("gas-filled");
    // 刚消失的毒气格：盖一层绿色，交给 CSS 动画在 0.5 秒内淡出
    const fadeEnd = gasFadeUntil.get(key);
    if (!cell.gas && fadeEnd !== undefined && fadeEnd > now) {
      node.append(element("div", "gas-fade"));
    }
    // 炮兵火力区：红方红斜线、蓝方蓝斜线，与要塞保护的淡底色区分开
    if (!ghost && fire.player !== null && fire.cells.has(key)) node.classList.add("fire-" + fire.player);
    // 要塞保护范围（红蓝各自显示，淡底色）
    if (protection.red.has(key)) node.classList.add("shield-red");
    if (protection.blue.has(key)) node.classList.add("shield-blue");

    if (cell.railway) {
      node.classList.add("railway");
      let linked = 0;
      for (const sideInfo of RAIL_SIDES) {
        const nearRow = coord.row + sideInfo.dr;
        const nearCol = coord.col + sideInfo.dc;
        if (!inBounds(nearRow, nearCol)) continue;
        if (!getCell(state.board, nearRow, nearCol).railway) continue;
        node.append(element("div", "rail-seg rail-" + sideInfo.name));
        linked += 1;
      }
      // 孤立的铁路格（四周没有别的铁路）画一条贯穿的横轨，否则只剩一个点看不出是铁路
      if (linked === 0) {
        node.append(element("div", "rail-seg rail-left"));
        node.append(element("div", "rail-seg rail-right"));
      }
      node.append(element("div", "rail-dot"));
    }

    // 毒气只用斜线阴影表达，不再铺绿色底（gas-filled 决定阴影深浅）

    if (!ghost && highlights.some((item) => sameCoord(item, coord))) {
      node.classList.add(state.aiming ? "target" : "hint");
    }
    if (!ghost && state.railPlan.some((item) => sameCoord(item, coord))) node.classList.add("picked");
    if (!ghost && state.demolish && state.demolish.cells.some((item) => sameCoord(item, coord))) {
      node.classList.add("picked");
    }

    if (cell.piece) {
      const piece = cell.piece;
      const holder = element("span", "piece");
      // 屏障一律按中立渲染，旧存档里被写上 owner 的屏障也不再染色。
      holder.classList.add(piece.type === "barrier" || piece.owner === null ? "neutral" : piece.owner);
      if (isParalyzedByGas(cell)) holder.classList.add("paralyzed");
      // 脱离补给：双方都变灰，但灰里保留各自的色调（灰红 / 灰蓝）
      if (piece.type !== "barrier" && piece.owner !== null && !supply[piece.owner].has(key)) {
        holder.classList.add("cutoff");
      }
      if (piece.type === "fortress" && piece.hp < 2) holder.classList.add("damaged");
      // 大本营里的步兵加一圈同色外框
      if (
        piece.owner !== null &&
        isInfantryLike(piece) &&
        baseInfantryCells(piece.owner).some((item) => sameCoord(item, coord))
      ) {
        holder.classList.add("base");
      }
      holder.append(createPieceIcon(piece));
      node.append(holder);
    }
    // 本回合可以立刻行动的炮兵 / 毒气发生器
    if (!ghost && ready.has(key)) node.append(element("span", "ready-dot"));

    node.addEventListener("click", () => handlers.onCellClick(coord));
    return node;
  }

  /** 候选栏 */
  function renderPalette(state: GameState, ghost: boolean): HTMLElement {
    const box = element("div", "palette");
    for (const item of PALETTE) {
      const button = element("button", "palette-item");
      button.dataset.choice = item.choice;
      button.append(createPaletteIcon(item.choice), element("span", "palette-text", item.label));
      // 迷雾里的机器人回合不显示选中态和禁用灰态，避免暴露它点了哪个按钮
      if (!ghost && state.selectedPiece === item.choice) button.classList.add("active");
      if (!ghost && (state.turnUsed || state.demolitionUsed)) button.classList.add("disabled");
      button.addEventListener("click", () => handlers.onSelectPalette(item.choice));
      box.append(button);
    }
    return box;
  }

  /** 剩余数量：红蓝双方都显示 */
  function renderCounts(state: GameState): HTMLElement {
    const counts = remainingCounts(state);
    const box = element("div", "counts");
    const rowOf = (label: string, red: number, blue: number) => {
      const row = element("div", "count-row");
      row.append(
        element("span", "count-label", label),
        element("span", "count-value red", String(red) + "/3"),
        element("span", "count-value blue", String(blue) + "/3"),
      );
      return row;
    };
    box.append(
      rowOf("炮兵剩余", counts.red.artillery, counts.blue.artillery),
      rowOf("毒气剩余", counts.red.poison, counts.blue.poison),
    );
    return box;
  }

  /** 棋子行动菜单 */
  function renderMenu(state: GameState): HTMLElement | null {
    if (!state.menu) return null;
    const box = element("div", "panel");
    box.append(element("div", "panel-title", "行动"));
    const row = element("div", "panel-row");
    for (const option of state.menu.options) {
      const button = element("button", "action-button", ACTION_LABEL[option]);
      button.dataset.action = option;
      button.addEventListener("click", () => handlers.onAction(option));
      row.append(button);
    }
    const cancel = element("button", "action-button ghost", "取消");
    cancel.addEventListener("click", () => handlers.onCancel());
    row.append(cancel);
    box.append(row);
    return box;
  }

  /**
   * 朝向选择浮层：不再占用侧栏，直接把箭头画在棋盘上、围着要操作的单位。
   * 炮兵只给横向 / 纵向两种；毒气给八个方向。data-orientation 保留给红点与自动化。
   */
  function renderOrientationOverlay(state: GameState): HTMLElement | null {
    const anchor = state.placingAt ?? state.turning?.coord ?? null;
    if (anchor === null) return null;
    const kind = state.placingType ?? state.turning!.kind;
    const rows = state.board.length;
    const cols = state.board[0]?.length ?? BOARD_COLS;
    const layer = element("div", "orient-layer");
    layer.append(element("div", "orient-tip", "选择朝向"));

    const put = (
      dr: number,
      dc: number,
      label: string,
      value: Orientation | Direction8,
      title: string,
    ): void => {
      // 贴边时把箭头翻到另一侧，保证按钮一定落在棋盘内
      let row = anchor.row + dr;
      let col = anchor.col + dc;
      if (!inBounds(row, col)) {
        row = anchor.row - dr;
        col = anchor.col - dc;
      }
      const button = element("button", "orient-arrow", label);
      button.dataset.orientation = value;
      button.title = title;
      button.style.left = ((col - 0.5) / cols) * 100 + "%";
      button.style.top = ((row - 0.5) / rows) * 100 + "%";
      button.addEventListener("click", () => handlers.onOrientation(value));
      layer.append(button);
    };

    if (kind === "artillery") {
      put(0, -1, "↔", "horizontal", "横向：左右开火");
      put(0, 1, "↔", "horizontal", "横向：左右开火");
      put(-1, 0, "↕", "vertical", "纵向：上下开火");
      put(1, 0, "↕", "vertical", "纵向：上下开火");
    } else {
      for (const key of Object.keys(DIRECTION_DELTA) as Direction8[]) {
        const delta = DIRECTION_DELTA[key];
        put(delta.dr, delta.dc, DIRECTION_LABEL[key], key, "向这个方向蔓延");
      }
    }

    const cancel = element("button", "orient-cancel", "×");
    cancel.title = "取消朝向选择";
    cancel.style.left = ((anchor.col - 0.5) / cols) * 100 + "%";
    cancel.style.top = ((anchor.row - 0.5) / rows) * 100 + "%";
    cancel.addEventListener("click", () => handlers.onCancel());
    layer.append(cancel);
    return layer;
  }

  /** 工兵拆除确认 */
  function renderDemolish(state: GameState): HTMLElement | null {
    if (!state.demolish) return null;
    const plan = state.demolish;
    const box = element("div", "panel");
    box.append(
      element(
        "div",
        "panel-title",
        (plan.mode === "rail" ? "拆除铁路" : "拆除屏障") + " ｜ 已选 " + plan.cells.length + "/2",
      ),
    );
    const row = element("div", "panel-row");
    const confirm = element("button", "action-button primary", "确认拆除");
    confirm.dataset.action = "demolishConfirm";
    confirm.addEventListener("click", () => handlers.onDemolishConfirm());
    const cancel = element("button", "action-button ghost", "取消");
    cancel.addEventListener("click", () => handlers.onCancel());
    row.append(confirm, cancel);
    box.append(row);
    return box;
  }

  /** 当前打开的规则弹窗（同时只允许一个） */
  let rulesOverlay: HTMLElement | null = null;

  /** 抽签 / 结束遮罩（每次渲染重建，避免叠层） */
  let matchOverlay: HTMLElement | null = null;

  /** 顶部对局信息：谁执哪一方、机器人是否正在操作 */
  function renderMatchInfo(match: MatchView, _state: GameState, fogActive: boolean): HTMLElement {
    const box = element("div", "match-info");
    const sideName = (player: Player): string => {
      const color = player === "red" ? "红方" : "蓝方";
      if (match.mode === "instant") return color;
      return color + (player === "red" ? "（先手）" : "（后手）");
    };
    if (match.phase === "draw" || match.humanSide === null || match.botSide === null) {
      box.append(element("div", "match-line", "还没有抽签"));
      return box;
    }
    box.append(
      element("div", "match-line", (match.mode === "instant" ? "即时制 · " : "") + "你：" + sideName(match.humanSide)),
      element("div", "match-line", "机器人：" + sideName(match.botSide)),
    );
    if (match.botThinking && !fogActive) {
      box.append(element("div", "match-line bot-thinking", "机器人正在操作…"));
    }
    return box;
  }

  /** 内联 GitHub 标志，颜色跟随链接文字 */
  function githubLogo(): SVGSVGElement {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "github-logo");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("fill", "currentColor");
    path.setAttribute(
      "d",
      "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z",
    );
    svg.append(path);
    return svg;
  }

  /** 开始弹窗右栏：只读渲染 README（README 已写完整网页链接） */
  function renderReadmeColumn(): HTMLElement {
    const box = element("div", "match-readme");
    box.append(element("div", "match-readme-title", "README.md"));
    const body = element("div", "match-readme-body rules-body");
    const fragment = renderMarkdown(readmeText);
    for (const anchor of fragment.querySelectorAll("a")) {
      const href = anchor.getAttribute("href") ?? "";
      if (href.startsWith("/")) {
        anchor.setAttribute("href", REPO_URL + "/blob/main" + href);
      } else if (!/^(?:https?:|mailto:|#)/.test(href)) {
        anchor.setAttribute("href", REPO_URL + "/blob/main/" + href);
      }
    }
    body.append(fragment);
    box.append(body);
    return box;
  }

  /** 抽签界面与结束界面（对弈中不显示） */
  function renderMatchOverlay(match: MatchView, state: GameState): HTMLElement | null {
    if (match.phase === "playing") return null;
    const overlay = element("div", "match-overlay");
    const card = element("div", "match-card");
    const isInstant = match.mode === "instant";
    if (match.phase === "draw") {
      // 对局前设置放左栏，README 放右栏
      card.classList.add("draw");
      const left = element("div", "match-left");
      // 模式切换放在左栏顶部：回合制 / 即时制
      const modeRow = element("div", "mode-row");
      const modeButton = (mode: "turn" | "instant", label: string) => {
        const button = element("button", "mode-button" + (match.mode === mode ? " active" : ""), label);
        button.dataset.mode = mode;
        button.addEventListener("click", () => handlers.onModeChange(mode));
        return button;
      };
      modeRow.append(modeButton("turn", "回合制"), modeButton("instant", "即时制"));
      left.append(
        modeRow,
        element("div", "match-title", isInstant ? "即时制" : "回合制"),
        element(
          "p",
          "match-text",
          isInstant ? "双方同时行动；抽签决定你执红方还是蓝方。" : "抽签决定你执红方还是蓝方，红方先手。",
        ),
      );

      if (!isInstant) {
        const thinkRow = element("div", "config-row");
        thinkRow.append(element("span", "config-label", "思考时间"));
        const seg = element("div", "seg-row");
        for (const ms of [1000, 3000, 5000]) {
          const button = element(
            "button",
            "seg-button" + (match.thinkMs === ms ? " active" : ""),
            ms / 1000 + " 秒",
          );
          button.dataset.think = String(ms);
          button.addEventListener("click", () => {
            handlers.onThinkChange(ms);
            for (const child of seg.children) child.classList.toggle("active", child === button);
          });
          seg.append(button);
        }
        thinkRow.append(seg);
        left.append(thinkRow, element("p", "match-hint", "时间越长算得越深，机器人每回合最多想这么久。"));
      } else {
        // 即时制：行动点增长档位（不选思考时间）
        const tierRow = element("div", "config-row");
        tierRow.append(element("span", "config-label", "行动点速度"));
        const tierSeg = element("div", "seg-row");
        const tierNames = ["0.5 点/秒", "1 点/秒", "1.5 点/秒"];
        for (const tier of [0, 1, 2] as const) {
          const button = element(
            "button",
            "seg-button" + (match.instantTier === tier ? " active" : ""),
            tierNames[tier],
          );
          button.dataset.tier = String(tier);
          button.addEventListener("click", () => {
            handlers.onInstantTierChange(tier);
            for (const child of tierSeg.children) child.classList.toggle("active", child === button);
          });
          tierSeg.append(button);
        }
        tierRow.append(tierSeg);
        left.append(tierRow, element("p", "match-hint", "行动点自动增长；暂停时操作排队，取消暂停后统一生效。"));
      }

      // 棋盘大小：只选行数，列数按 1.6 倍自动算；拖动时不整页重绘，避免滑块丢焦点
      const boardRow = element("div", "config-row");
      const boardLabel = element(
        "span",
        "config-label",
        match.boardRows + " 行 × " + Math.max(8, Math.round(match.boardRows * 1.6)) + " 列",
      );
      const boardSlider = document.createElement("input");
      boardSlider.type = "range";
      boardSlider.className = "config-slider";
      boardSlider.min = "5";
      boardSlider.max = "20";
      boardSlider.step = "1";
      boardSlider.value = String(match.boardRows);
      boardSlider.dataset.boardRows = "slider";
      boardSlider.addEventListener("input", () => {
        const value = Number(boardSlider.value);
        handlers.onBoardRowsChange(value);
        boardLabel.textContent =
          value + " 行 × " + Math.max(8, Math.round(value * 1.6)) + " 列";
      });
      boardRow.append(element("span", "config-label", "棋盘大小"), boardSlider, boardLabel);
      left.append(boardRow);

      // 战争迷雾在两种人机模式都可选
      {
        const fogRow = element("div", "config-row");
        const fogLabel = element("label", "fog-toggle");
        const fogInput = document.createElement("input");
        fogInput.type = "checkbox";
        fogInput.checked = match.fog;
        fogInput.dataset.fog = "toggle";
        fogInput.addEventListener("change", () => handlers.onFogChange(fogInput.checked));
        fogLabel.append(fogInput, element("span", "", "战争迷雾"));
        fogRow.append(fogLabel);
        left.append(fogRow);
      }

      // 载入进度：文件选择框藏在按钮后面
      const importRow = element("div", "config-row");
      const importButton = element("button", "action-button ghost", "载入进度");
      importButton.dataset.action = "import";
      const fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = ".json,application/json";
      fileInput.className = "hidden-file";
      importButton.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", () => {
        const file = fileInput.files?.[0];
        if (file) handlers.onImport(file);
        fileInput.value = "";
      });
      importRow.append(importButton, fileInput);
      // 即时制是实时对局，旧进度与悔棋都不再生效
      if (!isInstant) left.append(importRow);

      const draw = element("button", "action-button primary", "开始对局");
      draw.dataset.action = "draw";
      draw.addEventListener("click", () => handlers.onDraw());
      left.append(draw);

      // 底栏：仓库链接（文字 + GitHub 标志）与版本号
      const footer = element("div", "match-footer");
      const repoLink = document.createElement("a");
      repoLink.className = "repo-link";
      repoLink.href = REPO_URL;
      repoLink.target = "_blank";
      repoLink.rel = "noreferrer";
      repoLink.dataset.uiSound = "true";
      repoLink.setAttribute("aria-label", "查看项目仓库（GitHub）");
      repoLink.append(element("span", "repo-link-text", "查看项目仓库→"), githubLogo());
      footer.append(repoLink, element("span", "version-label", VERSION_LABEL));

      const columns = element("div", "match-columns");
      columns.append(left, renderReadmeColumn());
      card.append(columns, footer);
    } else {
      const humanWon = state.winner !== null && state.winner === match.humanSide;
      card.append(
        element("div", "match-title", humanWon ? "你赢了！" : "机器人获胜"),
        element("p", "match-text", (state.winner === "red" ? "红方" : "蓝方") + "获胜。"),
      );
      const restart = element("button", "action-button primary", "再来一局");
      restart.dataset.action = "restart";
      restart.addEventListener("click", () => handlers.onRestart());
      card.append(restart);
    }
    overlay.append(card);
    return overlay;
  }

  /** 把红点放到目标元素中心，表示机器人正在点这里 */
  function placeCursor(cursor: BotCursor): HTMLElement {
    const dot = element("div", "bot-cursor");
    let target: Element | null = null;
    if (cursor.kind === "cell") {
      target = wrapper.querySelector(
        '.cell[data-row="' + cursor.coord.row + '"][data-col="' + cursor.coord.col + '"]',
      );
    } else {
      target = wrapper.querySelector(cursor.selector);
    }
    if (target === null) return dot;
    target.classList.add("bot-hover");
    const rect = target.getBoundingClientRect();
    const base = wrapper.getBoundingClientRect();
    dot.style.left = rect.left - base.left + rect.width / 2 + "px";
    dot.style.top = rect.top - base.top + rect.height / 2 + "px";
    return dot;
  }

  /** 关闭规则弹窗 */
  function closeRules(): void {
    if (rulesOverlay === null) return;
    rulesOverlay.remove();
    rulesOverlay = null;
  }

  /** 打开规则弹窗（内容直接来自 rules.md） */
  function openRules(): void {
    if (rulesOverlay !== null) return;
    // data-ui-sound 让点遮罩空白关闭时也有按钮反馈音
    const overlay = element("div", "rules-overlay");
    overlay.dataset.uiSound = "true";
    const card = element("div", "rules-card");
    const head = element("div", "rules-head");
    head.append(element("div", "rules-title", "游戏规则"));
    const close = element("button", "rules-close", "×");
    close.addEventListener("click", () => closeRules());
    head.append(close);
    const body = element("div", "rules-body");
    body.append(renderMarkdown(rulesText));
    card.append(head, body);
    overlay.append(card);
    // 点遮罩空白处关闭
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeRules();
    });
    wrapper.append(overlay);
    rulesOverlay = overlay;
  }

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeRules();
  });

  /** 回合按钮与胜负 */
  function renderTurnBox(state: GameState, ghost: boolean): HTMLElement {
    const box = element("div", "panel turn-box");
    const row = element("div", "panel-row");
    const dot = element("span", "turn-dot " + state.currentPlayer);
    // R28：铺铁路与结束回合拆开；铺完还能继续开炮 / 拆除
    const pendingRail =
      !ghost && state.selectedPiece === "railway" && state.railPlan.length > 0 && !state.turnUsed;
    row.append(dot);
    if (pendingRail) {
      const settle = element("button", "action-button primary settle-rail", "铺设铁路（" + state.railPlan.length + " 格）");
      settle.dataset.action = "settleRailway";
      settle.addEventListener("click", () => handlers.onSettleRailway());
      row.append(settle);
    }
    const endTurn = element("button", "action-button primary end-turn", "下一回合");
    endTurn.dataset.action = "endTurn";
    endTurn.addEventListener("click", () => handlers.onEndTurn());
    const undoButton = element("button", "action-button ghost", "悔棋");
    undoButton.dataset.action = "undo";
    undoButton.addEventListener("click", () => handlers.onUndo());
    const exportButton = element("button", "action-button ghost", "导出进度");
    exportButton.dataset.action = "export";
    exportButton.addEventListener("click", () => handlers.onExport());
    const rulesButton = element("button", "action-button ghost", "查看规则");
    rulesButton.addEventListener("click", () => openRules());
    row.append(endTurn, undoButton, exportButton, rulesButton);
    box.append(row);
    if (state.winner) {
      box.append(element("div", "winner", (state.winner === "red" ? "红方" : "蓝方") + "获胜！"));
    }
    return box;
  }

  function render(state: GameState, match: MatchView): void {
    const highlights = getHighlightCells(state);
    const supply = supplyView(state);
    const protection = {
      red: fortressProtectionCells(state.board, "red", supply.red),
      blue: fortressProtectionCells(state.board, "blue", supply.blue),
    };
    // R11：只有选中某个单位时才显示它自己的火力区 / 毒气预定路径
    const fire = fireZoneCells(state);
    const gas = gasZoneCells(state);
    const ready = readyActionCells(state, supply);
    // 统计这一帧还存在的毒气格；上一帧有、这一帧没有的格子开始 0.5 秒淡出
    const now = performance.now();
    const currentGas = new Set<string>();
    for (let row = 1; row <= state.board.length; row++) {
      const cols = state.board[row - 1]?.length ?? 0;
      for (let col = 1; col <= cols; col++) {
        if (getCell(state.board, row, col).gas) currentGas.add(row + "," + col);
      }
    }
    for (const key of previousGasKeys) {
      if (!currentGas.has(key)) gasFadeUntil.set(key, now + 500);
    }
    previousGasKeys = currentGas;

    const rows = state.board.length;
    const cols = state.board[0]?.length ?? BOARD_COLS;
    // 棋盘格数写进 CSS 变量，格子尺寸和列数都随所选棋盘大小变化
    boardEl.style.setProperty("--rows", String(rows));
    boardEl.style.setProperty("--cols", String(cols));
    // 战争迷雾只在人机模式生效，并且站在人类玩家一侧
    const fogActive = match.fog;
    // 机器人回合 + 战争迷雾：隐藏所有会泄露它正在做什么的临时反馈（音效照旧）
    const ghost = fogActive && match.locked;
    wrapper.classList.toggle("fog-bot-turn", ghost);
    let fogViewer: Player | null = null;
    if (fogActive) fogViewer = match.humanSide ?? state.currentPlayer;

    // 统计这一帧的迷雾格；上一帧有、这一帧没有的格子开始 0.5 秒淡出
    const currentFog = new Set<string>();
    if (fogViewer !== null) {
      const viewerSupply = supply[fogViewer];
      for (let row = 1; row <= rows; row++) {
        const cols = state.board[row - 1]?.length ?? 0;
        for (let col = 1; col <= cols; col++) {
          const cell = getCell(state.board, row, col);
          const key = row + "," + col;
          const fogged = !viewerSupply.has(key) && !(cell.piece !== null && cell.piece.owner === fogViewer);
          if (fogged) currentFog.add(key);
        }
      }
    }
    for (const key of previousFogKeys) {
      if (!currentFog.has(key)) fogFadeUntil.set(key, now + 500);
    }
    previousFogKeys = currentFog;

    boardEl.innerHTML = "";
    // 补给链路铺在棋格底纹之上、棋子之下
    boardEl.append(createSupplyLinks(state, fogViewer));
    for (let row = 1; row <= rows; row++) {
      for (let col = 1; col <= cols; col++) {
        boardEl.append(
          renderCell(
            state,
            { row, col },
            highlights,
            protection,
            fire,
            gas,
            supply,
            ready,
            fogViewer,
            ghost,
            now,
          ),
        );
      }
    }
    // 阴影下右栏文字被隐藏，建造失败的原因改为浮在棋盘顶部
    if (fogActive && !ghost && state.buildNotice) {
      boardEl.append(element("div", "fog-notice", state.buildNotice));
    }
    // 朝向箭头浮在棋盘上，围着正在放置 / 转向的单位；阴影下机器人转朝向也不显示
    if (!ghost) {
      const orientation = renderOrientationOverlay(state);
      if (orientation) boardEl.append(orientation);
    }

    side.innerHTML = "";
    side.append(renderPalette(state, ghost), renderCounts(state), renderMatchInfo(match, state, fogActive));
    // 行动菜单与拆除面板同样是临时反馈，阴影下不画
    if (!ghost) {
      const menu = renderMenu(state);
      if (menu) side.append(menu);
      const demolish = renderDemolish(state);
      if (demolish) side.append(demolish);
    }
    side.append(renderTurnBox(state, ghost));
    // 获胜时只留面板里的「X 方获胜！」，不再重复一行小字提示；
    // 阴影模式下连普通操作提示也隐藏，只保留棋盘上的建造错误浮层
    if (!state.winner && !fogActive) side.append(element("div", "message", state.message));

    // 人机对决：输入锁（机器人操作时人类不能点）+ 抽签/结束遮罩 + 机器人红点
    wrapper.classList.toggle("bot-turn", match.locked);
    if (matchOverlay !== null) {
      matchOverlay.remove();
      matchOverlay = null;
    }
    matchOverlay = renderMatchOverlay(match, state);
    if (matchOverlay !== null) wrapper.append(matchOverlay);
    const previousCursor = wrapper.querySelector(".bot-cursor");
    if (previousCursor !== null) previousCursor.remove();
    // 阴影模式下不暴露机器人的点击位置（红点与红框都不画）
    if (match.cursor !== null && !fogActive) wrapper.append(placeCursor(match.cursor));
  }

  return { render };
}
