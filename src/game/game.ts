import { createInitialBoard, getCell, sameCoord } from "./board";
import {
  canPlacePiece,
  canPlaceRailway,
  getPlaceableCells,
  getRailwayFirstCells,
  getRailwayNextCells,
} from "./rules";
import type { Cell, Coord, PieceType, Player } from "./types";

/** 一局游戏的全部状态 */
export interface GameState {
  board: Cell[][];
  currentPlayer: Player;
  /** 候选栏当前选中的棋子，未选中为 null */
  selectedPiece: PieceType | null;
  /** 铁路已经点选的格子（满 3 格才提交） */
  selectedRailCells: Coord[];
}

/** 新开一局 */
export function createGame(): GameState {
  return {
    board: createInitialBoard(),
    currentPlayer: "red", // 红方先手
    selectedPiece: null,
    selectedRailCells: [],
  };
}

/** 结束当前回合：换手并清空选择 */
function finishTurn(state: GameState): void {
  state.currentPlayer = state.currentPlayer === "red" ? "blue" : "red";
  state.selectedPiece = null;
  state.selectedRailCells = [];
}

/** 点击候选栏：选中棋子，并清空铁路临时选择 */
export function selectPiece(state: GameState, type: PieceType): void {
  state.selectedPiece = type;
  state.selectedRailCells = [];
}

/** 点击棋盘格；返回是否改变了状态（需要重绘） */
export function clickCell(state: GameState, row: number, col: number): boolean {
  const type = state.selectedPiece;
  if (type === null) return false; // 没选棋子时点击无效

  const target = { row, col };

  // ---- 铁路：逐格点选，选满三格才提交 ----
  if (type === "railway") {
    const chosen = state.selectedRailCells;

    // 再点一次已选格 → 取消该格
    const existingIndex = chosen.findIndex((coord) => sameCoord(coord, target));
    if (existingIndex >= 0) {
      chosen.splice(existingIndex, 1);
      return true;
    }

    const allowed = chosen.length === 0
      ? getRailwayFirstCells(state.board, state.currentPlayer)
      : getRailwayNextCells(state.board, state.currentPlayer, chosen);
    if (!allowed.some((coord) => sameCoord(coord, target))) return false;

    chosen.push(target);

    // 选满三格：校验并铺轨，然后换手
    if (chosen.length === 3) {
      if (canPlaceRailway(state.board, state.currentPlayer, chosen)) {
        for (const coord of chosen) {
          getCell(state.board, coord.row, coord.col).railway = true;
        }
        finishTurn(state);
      } else {
        chosen.pop();
      }
    }
    return true;
  }

  // ---- 普通棋子：直接落子 ----
  if (!canPlacePiece(state.board, type, state.currentPlayer, target)) return false;

  getCell(state.board, row, col).piece = {
    type,
    owner: type === "barrier" ? null : state.currentPlayer, // 屏障是共用棋子
  };
  finishTurn(state);
  return true;
}

/** 当前应该用荧光标出的格子 */
export function getHighlightCells(state: GameState): Coord[] {
  if (state.selectedPiece === null) return [];

  if (state.selectedPiece === "railway") {
    return state.selectedRailCells.length === 0
      ? getRailwayFirstCells(state.board, state.currentPlayer)
      : getRailwayNextCells(state.board, state.currentPlayer, state.selectedRailCells);
  }

  return getPlaceableCells(state.board, state.selectedPiece, state.currentPlayer);
}
