import type { Board, Coord, Piece, PieceType, Player } from "./types";

/** 棋盘：横向 16 列 × 10 行（窄边 10 格，大本营贴在左右两条窄边上） */
export const BOARD_ROWS = 10;
export const BOARD_COLS = 16;

/** 坐标是否在棋盘内 */
export function inBounds(row: number, col: number): boolean {
  return row >= 1 && row <= BOARD_ROWS && col >= 1 && col <= BOARD_COLS;
}

/** 构造一个空格子 */
function emptyCell() {
  return { railway: false, piece: null, gas: null };
}

/** 建立空棋盘 */
export function createEmptyBoard(): Board {
  const board: Board = [];
  for (let row = 0; row < BOARD_ROWS; row++) {
    const line = [];
    for (let col = 0; col < BOARD_COLS; col++) line.push(emptyCell());
    board.push(line);
  }
  return board;
}

/** 取某格（调用前需保证在界内） */
export function getCell(board: Board, row: number, col: number) {
  return board[row - 1][col - 1];
}

/** 两个坐标是否相同 */
export function sameCoord(a: Coord, b: Coord): boolean {
  return a.row === b.row && a.col === b.col;
}

/** 坐标是否在列表里 */
export function listContains(list: Coord[], target: Coord): boolean {
  return list.some((coord) => sameCoord(coord, target));
}

/** 坐标的字符串键（用于 Set / Map） */
export function coordKey(coord: Coord): string {
  return coord.row + "," + coord.col;
}

/** 周围 8 格（不含自身） */
export function neighbors8(coord: Coord): Coord[] {
  const result: Coord[] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const row = coord.row + dr;
      const col = coord.col + dc;
      if (inBounds(row, col)) result.push({ row, col });
    }
  }
  return result;
}

/** 上下左右 4 格 */
export function neighbors4(coord: Coord): Coord[] {
  const candidates: Coord[] = [
    { row: coord.row - 1, col: coord.col },
    { row: coord.row + 1, col: coord.col },
    { row: coord.row, col: coord.col - 1 },
    { row: coord.row, col: coord.col + 1 },
  ];
  return candidates.filter((c) => inBounds(c.row, c.col));
}

/** 八个蔓延方向的单位向量 */
export const DIRECTION_DELTA: Record<string, { dr: number; dc: number }> = {
  up: { dr: -1, dc: 0 },
  down: { dr: 1, dc: 0 },
  left: { dr: 0, dc: -1 },
  right: { dr: 0, dc: 1 },
  upLeft: { dr: -1, dc: -1 },
  upRight: { dr: -1, dc: 1 },
  downLeft: { dr: 1, dc: -1 },
  downRight: { dr: 1, dc: 1 },
};

/** 大本营位置：横向棋盘上改为竖排 1×4，红方贴左窄边、蓝方贴右窄边（由旧布局转置而来） */
export const BASE_LAYOUT: Record<Player, { col: number; startRow: number }> = {
  red: { col: 1, startRow: 1 },
  blue: { col: 16, startRow: 7 },
};

/** 大本营的四个格子（顺序：屏障、步兵、步兵、屏障） */
export function baseCells(player: Player): Coord[] {
  const { col, startRow } = BASE_LAYOUT[player];
  return [0, 1, 2, 3].map((offset) => ({ row: startRow + offset, col }));
}

/** 大本营里两个步兵所在的格子（胜负判定的基准） */
export function baseInfantryCells(player: Player): Coord[] {
  const { col, startRow } = BASE_LAYOUT[player];
  return [
    { row: startRow + 1, col },
    { row: startRow + 2, col },
  ];
}

/** 造一个棋子 */
export function makePiece(type: PieceType, owner: Player | null): Piece {
  const hp = type === "fortress" ? 2 : 1;
  return { type, owner, hp };
}

/** 初始棋盘：双方大本营 */
export function createInitialBoard(): Board {
  const board = createEmptyBoard();
  for (const player of ["red", "blue"] as Player[]) {
    const types: PieceType[] = ["barrier", "infantry", "infantry", "barrier"];
    baseCells(player).forEach((coord, index) => {
      const type = types[index];
      // 大本营的屏障同样按共用屏障处理（owner 为 null）
      const owner = type === "barrier" ? null : player;
      getCell(board, coord.row, coord.col).piece = makePiece(type, owner);
    });
  }
  return board;
}

/** 铁路归谁：有棋子则归棋子方，空铁路双方共有（返回 null） */
export function railwayOwner(cell: { piece: Piece | null }): Player | null {
  return cell.piece ? cell.piece.owner : null;
}

/** 该格是不是「己方铁路」（空铁路双方共有，也算己方可用） */
export function isOwnRailway(cell: { railway: boolean; piece: Piece | null }, player: Player): boolean {
  if (!cell.railway) return false;
  const owner = railwayOwner(cell);
  return owner === null || owner === player;
}

/** 是否是「步兵系」单位（步兵与升级后的工兵） */
export function isInfantryLike(piece: Piece | null): boolean {
  return piece !== null && (piece.type === "infantry" || piece.type === "sapper");
}
