import { BOARD_COLS, BOARD_ROWS, getCell, inBounds } from "../game/board";
import { getHighlightCells } from "../game/game";
import type { GameState } from "../game/game";
import type { Board } from "../game/types";
import type { PieceType, Player } from "../game/types";

/** 棋子在棋盘与候选栏上的字形 */
const PIECE_TEXT: Record<PieceType, string> = {
  infantry: "O",
  barrier: "X",
  fortress: "■",
  artillery: "=",
  poison: "V",
  railway: "—",
};

const PIECE_NAME: Record<PieceType, string> = {
  infantry: "步兵",
  barrier: "屏障",
  fortress: "要塞",
  artillery: "炮兵",
  poison: "毒气",
  railway: "铁路",
};

const PLAYER_NAME: Record<Player, string> = {
  red: "红方（先手）",
  blue: "蓝方（后手）",
};

/** 候选栏顺序 */
const PALETTE_ORDER: PieceType[] = ["infantry", "barrier", "fortress", "artillery", "poison", "railway"];

export interface ViewHandlers {
  onSelectPiece: (type: PieceType) => void;
  onCellClick: (row: number, col: number) => void;
}

export interface GameView {
  render: (state: GameState) => void;
}

/** 在 root 上搭出棋盘与候选栏，返回 render 方法 */
export function mountGame(root: HTMLElement, handlers: ViewHandlers): GameView {
  root.replaceChildren();

  const layout = document.createElement("div");
  layout.className = "layout";

  // ---------- 左侧：状态栏 + 棋盘 ----------
  const boardArea = document.createElement("div");
  boardArea.className = "board-area";

  const statusEl = document.createElement("div");
  statusEl.className = "status";

  const boardEl = document.createElement("div");
  boardEl.className = "board";
  boardEl.style.gridTemplateColumns = `repeat(${BOARD_COLS}, var(--cell-size))`;
  boardEl.style.gridTemplateRows = `repeat(${BOARD_ROWS}, var(--cell-size))`;

  const cellEls: HTMLDivElement[][] = [];
  for (let row = 1; row <= BOARD_ROWS; row++) {
    const line: HTMLDivElement[] = [];
    for (let col = 1; col <= BOARD_COLS; col++) {
      const cellEl = document.createElement("div");
      cellEl.className = "cell";
      cellEl.addEventListener("click", () => handlers.onCellClick(row, col));
      boardEl.appendChild(cellEl);
      line.push(cellEl);
    }
    cellEls.push(line);
  }

  boardArea.append(statusEl, boardEl);

  // ---------- 右侧：候选栏 ----------
  const paletteEl = document.createElement("div");
  paletteEl.className = "palette";

  const paletteButtons = new Map<PieceType, HTMLButtonElement>();
  for (const type of PALETTE_ORDER) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "palette-item";

    const glyph = document.createElement("span");
    glyph.className = "palette-glyph";
    glyph.textContent = PIECE_TEXT[type];

    const name = document.createElement("span");
    name.className = "palette-name";
    name.textContent = PIECE_NAME[type];

    button.append(glyph, name);
    button.addEventListener("click", () => handlers.onSelectPiece(type));
    paletteEl.appendChild(button);
    paletteButtons.set(type, button);
  }

  layout.append(boardArea, paletteEl);
  root.appendChild(layout);

  /** 画铁路：根据上下左右是否有铁路决定线段方向 */
  function createRailElement(board: Board, row: number, col: number): HTMLElement {
    const rail = document.createElement("div");
    rail.className = "rail";

    const directions = [
      { dRow: -1, dCol: 0, className: "up" },
      { dRow: 1, dCol: 0, className: "down" },
      { dRow: 0, dCol: -1, className: "left" },
      { dRow: 0, dCol: 1, className: "right" },
    ];

    const classes = ["center"];
    for (const direction of directions) {
      const neighborRow = row + direction.dRow;
      const neighborCol = col + direction.dCol;
      if (inBounds(neighborRow, neighborCol) && getCell(board, neighborRow, neighborCol).railway) {
        classes.push(direction.className);
      }
    }

    for (const className of classes) {
      const segment = document.createElement("span");
      segment.className = className;
      rail.appendChild(segment);
    }
    return rail;
  }

  function render(state: GameState): void {
    const highlightKeys = new Set(getHighlightCells(state).map((coord) => `${coord.row},${coord.col}`));
    const pickedKeys = new Set(state.selectedRailCells.map((coord) => `${coord.row},${coord.col}`));

    for (let row = 1; row <= BOARD_ROWS; row++) {
      for (let col = 1; col <= BOARD_COLS; col++) {
        const cellEl = cellEls[row - 1][col - 1];
        const cell = getCell(state.board, row, col);
        const key = `${row},${col}`;

        cellEl.className = "cell";
        cellEl.replaceChildren();

        // 铁路地形（在下层）
        if (cell.railway) {
          cellEl.classList.add("cell--rail");
          cellEl.appendChild(createRailElement(state.board, row, col));
        }

        // 棋子（在上层）
        if (cell.piece !== null) {
          const pieceEl = document.createElement("span");
          const colorClass = cell.piece.owner === null
            ? "piece--black"
            : cell.piece.owner === "red"
              ? "piece--red"
              : "piece--blue";
          pieceEl.className = `piece ${colorClass}`;
          pieceEl.textContent = PIECE_TEXT[cell.piece.type];
          cellEl.appendChild(pieceEl);
        }

        // 可放置范围（荧光）与已点选的铁路格
        if (highlightKeys.has(key)) cellEl.classList.add("cell--highlight");
        if (pickedKeys.has(key)) cellEl.classList.add("cell--rail-picked");
      }
    }

    for (const [type, button] of paletteButtons) {
      button.classList.toggle("palette-item--active", state.selectedPiece === type);
    }

    statusEl.textContent = buildStatusText(state);
  }

  return { render };
}

/** 状态栏文案 */
function buildStatusText(state: GameState): string {
  const parts: string[] = [`${PLAYER_NAME[state.currentPlayer]}回合`];

  if (state.selectedPiece === null) {
    parts.push("请在右侧候选栏选择棋子");
  } else {
    parts.push(`已选择：${PIECE_NAME[state.selectedPiece]}`);
    if (state.selectedPiece === "railway") {
      parts.push(`已点选 ${state.selectedRailCells.length}/3 格`);
    }
  }
  return parts.join(" ｜ ");
}
