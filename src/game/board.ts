import type { Cell, Coord, Player } from "./types";

/** 棋盘尺寸：10 列（窄边）× 16 行 */
export const BOARD_COLS = 10;
export const BOARD_ROWS = 16;

/** 坐标是否在棋盘内 */
export function inBounds(row: number, col: number): boolean {
  return row >= 1 && row <= BOARD_ROWS && col >= 1 && col <= BOARD_COLS;
}

/** 取格子（调用前需保证坐标在界内） */
export function getCell(board: Cell[][], row: number, col: number): Cell {
  return board[row - 1][col - 1];
}

/** 生成空棋盘 */
export function createEmptyBoard(): Cell[][] {
  const board: Cell[][] = [];
  for (let row = 1; row <= BOARD_ROWS; row++) {
    const line: Cell[] = [];
    for (let col = 1; col <= BOARD_COLS; col++) {
      line.push({ railway: false, piece: null });
    }
    board.push(line);
  }
  return board;
}

/** 接壤范围：周围 8 格（不含自身） */
export function neighbors8(coord: Coord): Coord[] {
  const result: Coord[] = [];
  for (let dRow = -1; dRow <= 1; dRow++) {
    for (let dCol = -1; dCol <= 1; dCol++) {
      if (dRow === 0 && dCol === 0) continue; // 跳过自身
      result.push({ row: coord.row + dRow, col: coord.col + dCol });
    }
  }
  return result;
}

/** 四邻接：上下左右（铁路连通判定用） */
export function neighbors4(coord: Coord): Coord[] {
  return [
    { row: coord.row - 1, col: coord.col },
    { row: coord.row + 1, col: coord.col },
    { row: coord.row, col: coord.col - 1 },
    { row: coord.row, col: coord.col + 1 },
  ];
}

/** 大本营模板：屏障-步兵-步兵-屏障（1×4 直线） */
const CAMP_TEMPLATE: Array<"barrier" | "infantry"> = ["barrier", "infantry", "infantry", "barrier"];

/** 在某一行的连续四格上摆一个大本营 */
function placeCamp(board: Cell[][], row: number, startCol: number, owner: Player): void {
  CAMP_TEMPLATE.forEach((type, index) => {
    const cell = getCell(board, row, startCol + index);
    // 屏障是共用棋子，不属于任何一方
    cell.piece = { type, owner: type === "barrier" ? null : owner };
  });
}

/** 开局棋盘：红方左上角、蓝方右下角，各占窄边四格 */
export function createInitialBoard(): Cell[][] {
  const board = createEmptyBoard();
  placeCamp(board, 1, 1, "red");   // 第 1 行 第 1..4 列
  placeCamp(board, 16, 7, "blue"); // 第 16 行 第 7..10 列
  return board;
}

/** 坐标比较 */
export function sameCoord(a: Coord, b: Coord): boolean {
  return a.row === b.row && a.col === b.col;
}
