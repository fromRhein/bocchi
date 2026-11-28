import {
  BOARD_COLS,
  BOARD_ROWS,
  DIRECTION_DELTA,
  coordKey,
  getCell,
  inBounds,
  sameCoord,
} from "../game/board";
import { artilleryZoneCells, isParalyzedByGas } from "../game/effects";
import { getHighlightCells, remainingCounts, supplyView } from "../game/game";
import type { ActionKind, GameState } from "../game/game";
import { fortressProtectionCells } from "../game/rules";
import { computeSupplyCells, computeSupplyLinks } from "../game/supply";
import type { BuildChoice, Cell, Coord, Direction8, Orientation, Piece, Player } from "../game/types";
import { createPaletteIcon, createPieceIcon } from "./icons";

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

export interface GameHandlers {
  onSelectPalette: (choice: BuildChoice) => void;
  onCellClick: (coord: Coord) => void;
  onEndTurn: () => void;
  onUndo: () => void;
  onAction: (kind: ActionKind) => void;
  onOrientation: (value: Orientation | Direction8) => void;
  onDemolishConfirm: () => void;
  onCancel: () => void;
}

export type GameView = { render: (state: GameState) => void };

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
  const delta = DIRECTION_DELTA[piece.facing ?? "up"];
  const used = (piece.gasCells ?? []).length;
  let row = coord.row;
  let col = coord.col;
  for (let step = 1; step <= 5; step++) {
    row += delta.dr;
    col += delta.dc;
    if (!inBounds(row, col)) break;
    const cell = getCell(board, row, col);
    if (cell.piece && cell.piece.type === "fortress") break;
    // 已经冒出毒气的格子不再算「预定路径」
    if (step > used) result.push({ row, col });
  }
  return result;
}

/** 一方所有炮兵的火力区（只算接了补给、没被毒气瘫痪的炮兵） */
function fireZoneCells(state: GameState, player: Player): Coord[] {
  const supply = computeSupplyCells(state.board, player);
  const result: Coord[] = [];
  for (let row = 1; row <= BOARD_ROWS; row++) {
    for (let col = 1; col <= BOARD_COLS; col++) {
      const cell = getCell(state.board, row, col);
      const piece = cell.piece;
      if (!piece || piece.owner !== player || piece.type !== "artillery") continue;
      if (isParalyzedByGas(cell)) continue;
      if (!supply.has(coordKey({ row, col }))) continue;
      result.push(...artilleryZoneCells(state.board, { row, col }, piece.orientation));
    }
  }
  return result;
}

/** 一方所有毒气发生器的预定路径（绿斜线阴影） */
function gasZoneCells(state: GameState, player: Player): Coord[] {
  const supply = computeSupplyCells(state.board, player);
  const result: Coord[] = [];
  for (let row = 1; row <= BOARD_ROWS; row++) {
    for (let col = 1; col <= BOARD_COLS; col++) {
      const cell = getCell(state.board, row, col);
      const piece = cell.piece;
      if (!piece || piece.owner !== player || piece.type !== "poison") continue;
      if (isParalyzedByGas(cell)) continue;
      if (!supply.has(coordKey({ row, col }))) continue;
      result.push(...gasPathCells(state.board, { row, col }, piece));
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
 * 棋盘是 16×10 格等大的正方形格，所以 viewBox 直接用 16×10，一格一个单位，
 * 换分辨率时线宽会自动跟着格子缩放。
 */
function createSupplyLinks(state: GameState): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "supply-links");
  svg.setAttribute("viewBox", "0 0 " + BOARD_COLS + " " + BOARD_ROWS);
  // 线的两端各缩进一点，让虚线只出现在两枚棋子的空隙里，不会戳进图标内部
  const trim = 0.26;
  for (const link of computeSupplyLinks(state.board)) {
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
    // 当前行动方更粗更亮，另一方淡一点；feed 分支比主干更淡更细
    const active = link.player === state.currentPlayer ? " active" : "";
    line.setAttribute("class", "supply-line " + link.player + " " + link.kind + active);
    svg.append(line);
  }
  return svg;
}

/** 装配界面 */
export function mountGame(root: HTMLElement, handlers: GameHandlers) {
  root.innerHTML = "";
  const wrapper = element("div", "app");
  const layout = element("div", "layout");
  const boardEl = element("div", "board");
  const side = element("aside", "side");
  layout.append(boardEl, side);
  wrapper.append(layout);
  root.append(wrapper);

  /** 渲染一个格子 */
  function renderCell(
    state: GameState,
    coord: Coord,
    highlights: Coord[],
    protection: { red: Set<string>; blue: Set<string> },
    fireZone: Coord[],
    gasZone: Coord[],
    supply: Set<string>,
  ): HTMLElement {
    const cell: Cell = getCell(state.board, coord.row, coord.col);
    const node = element("div", "cell");
    node.dataset.row = String(coord.row);
    node.dataset.col = String(coord.col);

    // 毒气预定路径（绿斜线，与炮兵红斜线方向相反）
    if (gasZone.some((item) => sameCoord(item, coord))) node.classList.add("zone-gas");
    // 炮兵火力区（红斜线）
    if (fireZone.some((item) => sameCoord(item, coord))) node.classList.add("zone-fire");
    // 要塞保护范围（红蓝各自显示）
    if (protection.red.has(coordKey(coord))) node.classList.add("shield-red");
    if (protection.blue.has(coordKey(coord))) node.classList.add("shield-blue");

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

    if (cell.gas) {
      // 已经冒出毒气的格子同样用绿色斜线标识
      node.classList.add("zone-gas");
      node.append(element("div", "gas"));
    }

    if (highlights.some((item) => sameCoord(item, coord))) {
      node.classList.add(state.aiming ? "target" : "hint");
    }
    if (state.railPlan.some((item) => sameCoord(item, coord))) node.classList.add("picked");
    if (state.demolish && state.demolish.cells.some((item) => sameCoord(item, coord))) {
      node.classList.add("picked");
    }

    if (cell.piece) {
      const piece = cell.piece;
      const holder = element("span", "piece");
      holder.classList.add(piece.owner === null ? "neutral" : piece.owner);
      if (isParalyzedByGas(cell)) holder.classList.add("paralyzed");
      if (piece.owner === state.currentPlayer && !supply.has(coordKey(coord))) {
        holder.classList.add("cutoff");
      }
      if (piece.type === "fortress" && piece.hp < 2) holder.classList.add("damaged");
      holder.append(createPieceIcon(piece));
      node.append(holder);
    }

    node.addEventListener("click", () => handlers.onCellClick(coord));
    return node;
  }

  /** 候选栏 */
  function renderPalette(state: GameState): HTMLElement {
    const box = element("div", "palette");
    for (const item of PALETTE) {
      const button = element("button", "palette-item");
      button.append(createPaletteIcon(item.choice), element("span", "palette-text", item.label));
      if (state.selectedPiece === item.choice) button.classList.add("active");
      if (state.turnUsed || state.demolitionUsed) button.classList.add("disabled");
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
      button.addEventListener("click", () => handlers.onAction(option));
      row.append(button);
    }
    const cancel = element("button", "action-button ghost", "取消");
    cancel.addEventListener("click", () => handlers.onCancel());
    row.append(cancel);
    box.append(row);
    return box;
  }

  /** 朝向选择 */
  function renderOrientation(state: GameState): HTMLElement | null {
    const placing = state.placingType;
    const turning = state.turning;
    if (!placing && !turning) return null;
    const kind = placing ?? turning!.kind;
    const box = element("div", "panel");
    box.append(
      element(
        "div",
        "panel-title",
        placing
          ? kind === "artillery"
            ? "选择炮口朝向"
            : "选择毒气蔓延方向"
          : kind === "artillery"
            ? "选择新的炮口朝向"
            : "选择新的毒气方向",
      ),
    );
    const row = element("div", "panel-row");
    if (kind === "artillery") {
      const options: { value: Orientation; label: string }[] = [
        { value: "horizontal", label: "横" },
        { value: "vertical", label: "竖" },
      ];
      for (const option of options) {
        const button = element("button", "action-button", option.label);
        button.addEventListener("click", () => handlers.onOrientation(option.value));
        row.append(button);
      }
    } else {
      for (const key of Object.keys(DIRECTION_LABEL) as Direction8[]) {
        const button = element("button", "action-button direction", DIRECTION_LABEL[key]);
        button.addEventListener("click", () => handlers.onOrientation(key));
        row.append(button);
      }
    }
    const cancel = element("button", "action-button ghost", "取消");
    cancel.addEventListener("click", () => handlers.onCancel());
    row.append(cancel);
    box.append(row);
    return box;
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
    confirm.addEventListener("click", () => handlers.onDemolishConfirm());
    const cancel = element("button", "action-button ghost", "取消");
    cancel.addEventListener("click", () => handlers.onCancel());
    row.append(confirm, cancel);
    box.append(row);
    return box;
  }

  /** 回合按钮与胜负 */
  function renderTurnBox(state: GameState): HTMLElement {
    const box = element("div", "panel turn-box");
    const row = element("div", "panel-row");
    const dot = element("span", "turn-dot " + state.currentPlayer);
    const label =
      state.selectedPiece === "railway" && state.railPlan.length > 0
        ? "进入下一回合（铺设铁路）"
        : "进入下一回合";
    const endTurn = element("button", "action-button primary end-turn", label);
    endTurn.addEventListener("click", () => handlers.onEndTurn());
    const undoButton = element("button", "action-button ghost", "悔棋");
    undoButton.addEventListener("click", () => handlers.onUndo());
    row.append(dot, endTurn, undoButton);
    box.append(row);
    if (state.winner) {
      box.append(element("div", "winner", (state.winner === "red" ? "红方" : "蓝方") + "获胜！"));
    }
    return box;
  }

  function render(state: GameState): void {
    const highlights = getHighlightCells(state);
    const supply = supplyView(state);
    const protection = {
      red: fortressProtectionCells(state.board, "red", supply.red),
      blue: fortressProtectionCells(state.board, "blue", supply.blue),
    };
    const fireZone = [...fireZoneCells(state, "red"), ...fireZoneCells(state, "blue")];
    const gasZone = [...gasZoneCells(state, "red"), ...gasZoneCells(state, "blue")];

    boardEl.innerHTML = "";
    // 补给链路铺在棋格底纹之上、棋子之下
    boardEl.append(createSupplyLinks(state));
    for (let row = 1; row <= BOARD_ROWS; row++) {
      for (let col = 1; col <= BOARD_COLS; col++) {
        boardEl.append(
          renderCell(
            state,
            { row, col },
            highlights,
            protection,
            fireZone,
            gasZone,
            supply[state.currentPlayer],
          ),
        );
      }
    }

    side.innerHTML = "";
    side.append(renderPalette(state), renderCounts(state));
    const menu = renderMenu(state);
    if (menu) side.append(menu);
    const orientation = renderOrientation(state);
    if (orientation) side.append(orientation);
    const demolish = renderDemolish(state);
    if (demolish) side.append(demolish);
    side.append(renderTurnBox(state));
    side.append(element("div", "message", state.message));
  }

  return { render };
}
