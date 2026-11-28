import { getCell, neighbors8, sameCoord } from "../game/board";
import { isParalyzedByGas } from "../game/effects";
import { getHighlightCells, remainingCounts } from "../game/game";
import type { ActionKind, GameState } from "../game/game";
import type { BuildChoice, Cell, Coord, Direction8, Orientation, Piece } from "../game/types";

/** 候选栏可建造的项目 */
const PALETTE: { choice: BuildChoice; label: string }[] = [
  { choice: "infantry", label: "O 步兵" },
  { choice: "barrier", label: "X 屏障" },
  { choice: "fortress", label: "■ 要塞" },
  { choice: "artillery", label: "= 炮兵" },
  { choice: "poison", label: "V 毒气" },
  { choice: "railway", label: "— 铁路" },
];

/** 棋子在地图上的字符 */
function pieceGlyph(piece: Piece): string {
  switch (piece.type) {
    case "infantry":
      return "O";
    case "barrier":
      return "X";
    case "fortress":
      return "■";
    case "artillery":
      return piece.orientation === "vertical" ? "‖" : "=";
    case "poison":
      return "V";
    default:
      return "?";
  }
}

/** 行动按钮文字 */
const ACTION_LABEL: Record<ActionKind, string> = {
  bomb: "爆炸",
  expand: "展开",
  fire: "开炮",
  turn: "转向",
  move: "沿铁路移动",
  turnGas: "毒气转向",
};

/** 八方向文字 */
const DIRECTION_LABEL: Record<Direction8, string> = {
  up: "↑ 上",
  down: "↓ 下",
  left: "← 左",
  right: "→ 右",
  upLeft: "↖ 左上",
  upRight: "↗ 右上",
  downLeft: "↙ 左下",
  downRight: "↘ 右下",
};

/** 棋盘格的一个铁路线段方向 */
const RAIL_SIDES: { name: string; dr: number; dc: number }[] = [
  { name: "up", dr: -1, dc: 0 },
  { name: "down", dr: 1, dc: 0 },
  { name: "left", dr: 0, dc: -1 },
  { name: "right", dr: 0, dc: 1 },
];

export interface GameHandlers {
  onSelectPalette: (choice: BuildChoice) => void;
  onCellClick: (coord: Coord) => void;
  onEndTurn: () => void;
  onUndo: () => void;
  onAction: (kind: ActionKind) => void;
  onOrientation: (value: Orientation | Direction8) => void;
  onCancel: () => void;
  onToggleMute: () => void;
}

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

/** 坐标文字 */
function coordText(coord: Coord): string {
  return "(" + coord.row + "," + coord.col + ")";
}

/** 当前玩家要塞的保护范围（浅色荧光） */
function protectionCells(state: GameState): Coord[] {
  const result: Coord[] = [];
  for (let row = 1; row <= 16; row++) {
    for (let col = 1; col <= 10; col++) {
      const piece = getCell(state.board, row, col).piece;
      if (!piece || piece.type !== "fortress" || piece.owner !== state.currentPlayer) continue;
      for (const near of neighbors8({ row, col })) {
        if (result.some((cell) => sameCoord(cell, near))) continue;
        result.push(near);
      }
    }
  }
  return result;
}

/** 视图对象：外部只需持有 render */
export type GameView = { render: (state: GameState) => void };

/** 装配界面：只在开始时构建骨架，之后每次 render 重建内容 */
export function mountGame(root: HTMLElement, handlers: GameHandlers) {
  root.innerHTML = "";
  const wrapper = element("div", "app");
  const status = element("div", "status");
  const layout = element("div", "layout");
  const boardEl = element("div", "board");
  const side = element("aside", "side");
  layout.append(boardEl, side);
  wrapper.append(status, layout);
  root.append(wrapper);

  /** 渲染一个格子 */
  function renderCell(
    state: GameState,
    coord: Coord,
    highlights: Coord[],
    protections: Coord[],
  ): HTMLElement {
    const cell: Cell = getCell(state.board, coord.row, coord.col);
    const node = element("div", "cell");
    node.dataset.row = String(coord.row);
    node.dataset.col = String(coord.col);

    if (cell.railway) {
      node.classList.add("railway");
      for (const sideInfo of RAIL_SIDES) {
        const nearRow = coord.row + sideInfo.dr;
        const nearCol = coord.col + sideInfo.dc;
        if (nearRow < 1 || nearRow > 16 || nearCol < 1 || nearCol > 10) continue;
        if (!getCell(state.board, nearRow, nearCol).railway) continue;
        node.append(element("div", "rail-seg rail-" + sideInfo.name));
      }
      node.append(element("div", "rail-dot"));
    }

    if (cell.gas) {
      const gas = element("div", "gas gas-" + cell.gas);
      node.append(gas);
    }

    if (highlights.some((item) => sameCoord(item, coord))) {
      node.classList.add(state.aiming ? "target" : "hint");
    }
    if (state.railPlan.some((item) => sameCoord(item, coord))) {
      node.classList.add("picked");
    }
    if (protections.some((item) => sameCoord(item, coord))) {
      node.classList.add("shield");
    }

    if (cell.piece) {
      const piece = cell.piece;
      const glyph = element("span", "piece", pieceGlyph(piece));
      glyph.classList.add(piece.owner === null ? "neutral" : piece.owner);
      if (isParalyzedByGas(cell)) glyph.classList.add("paralyzed");
      if (piece.type === "fortress" && piece.hp < 2) glyph.classList.add("damaged");
      node.append(glyph);
      if (piece.type === "fortress" && piece.serial) {
        node.append(element("span", "serial", String(piece.serial)));
      }
    }

    node.addEventListener("click", () => handlers.onCellClick(coord));
    return node;
  }

  /** 侧栏：候选栏 */
  function renderPalette(state: GameState): HTMLElement {
    const box = element("div", "palette");
    for (const item of PALETTE) {
      const button = element("button", "palette-item", item.label);
      if (state.selectedPiece === item.choice) button.classList.add("active");
      if (state.turnUsed) button.classList.add("disabled");
      button.addEventListener("click", () => handlers.onSelectPalette(item.choice));
      box.append(button);
    }
    return box;
  }

  /** 侧栏：剩余数量 */
  function renderCounts(state: GameState): HTMLElement {
    const counts = remainingCounts(state);
    return element(
      "div",
      "counts",
      "炮兵剩余 " +
        counts.artillery +
        "/3 ｜ 毒气剩余 " +
        counts.poison +
        "/3 ｜ 本局要塞：红 " +
        state.serials.red +
        " 蓝 " +
        state.serials.blue,
    );
  }

  /** 侧栏：棋子行动菜单 */
  function renderMenu(state: GameState): HTMLElement | null {
    if (!state.menu) return null;
    const box = element("div", "panel");
    box.append(element("div", "panel-title", "行动 " + coordText(state.menu.coord)));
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

  /** 侧栏：朝向选择 */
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
        { value: "horizontal", label: "横（开口朝左右）" },
        { value: "vertical", label: "竖（开口朝上下）" },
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

  /** 侧栏：回合按钮与胜负 */
  function renderTurnBox(state: GameState): HTMLElement {
    const box = element("div", "panel");
    const row = element("div", "panel-row");
    const endTurn = element(
      "button",
      "action-button primary",
      state.selectedPiece === "railway" && state.railPlan.length > 0
        ? "进入下一回合（铺设铁路）"
        : "进入下一回合",
    );
    endTurn.addEventListener("click", () => handlers.onEndTurn());
    const undoButton = element("button", "action-button ghost", "悔棋");
    undoButton.addEventListener("click", () => handlers.onUndo());
    const muteButton = element("button", "action-button ghost", state.muted ? "🔇 静音" : "🔊 声音");
    muteButton.addEventListener("click", () => handlers.onToggleMute());
    row.append(endTurn, undoButton, muteButton);
    box.append(row);
    if (state.winner) {
      box.append(
        element("div", "winner", (state.winner === "red" ? "红方" : "蓝方") + "获胜！"),
      );
    }
    return box;
  }

  function render(state: GameState): void {
    const highlights = getHighlightCells(state);
    const protections = protectionCells(state);

    // 状态栏
    const turnName = state.currentPlayer === "red" ? "红方（先手）" : "蓝方（后手）";
    let text = turnName + "回合 ｜ " + state.message;
    if (state.turnUsed) text += " ｜ 本回合已行动";
    if (state.selectedPiece === "railway") text += " ｜ 铁路 " + state.railPlan.length + "/3";
    status.textContent = text;
    status.className = "status " + state.currentPlayer;

    // 棋盘
    boardEl.innerHTML = "";
    for (let row = 1; row <= 16; row++) {
      for (let col = 1; col <= 10; col++) {
        boardEl.append(renderCell(state, { row, col }, highlights, protections));
      }
    }

    // 侧栏
    side.innerHTML = "";
    side.append(renderPalette(state), renderCounts(state));
    const menu = renderMenu(state);
    if (menu) side.append(menu);
    const orientation = renderOrientation(state);
    if (orientation) side.append(orientation);
    side.append(renderTurnBox(state));
    const help = element(
      "div",
      "help",
      "点候选栏选棋子→点荧光格落子；点己方棋子可爆炸/展开/开炮/转向/沿铁路移动；铺设铁路点 1~3 格后按「进入下一回合」。",
    );
    side.append(help);
  }

  return { render };
}
