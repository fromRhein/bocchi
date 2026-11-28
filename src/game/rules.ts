import { getCell, inBounds, neighbors4, neighbors8, sameCoord } from "./board";
import type { Board, Cell, Coord, Direction8, PieceType, Player } from "./types";

/** 每方同时存在的炮兵上限 */
export const MAX_ARTILLERY = 3;
/** 每方同时存在的毒气发生器上限 */
export const MAX_POISON = 3;
/** 毒气最大蔓延格数 */
export const MAX_GAS_CELLS = 5;

/** 铁路归谁：有棋子则归棋子方，空铁路双方共有（返回 null） */
export function railwayOwner(cell: Cell): Player | null {
  return cell.piece ? cell.piece.owner : null;
}

/** 该格是不是「己方铁路」（空铁路双方共有，也算己方可用） */
export function isOwnRailway(cell: Cell, player: Player): boolean {
  if (!cell.railway) return false;
  const owner = railwayOwner(cell);
  return owner === null || owner === player;
}

/** 统计某方某种棋子的数量 */
export function countPieces(board: Board, player: Player, type: PieceType): number {
  let count = 0;
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      const piece = getCell(board, row, col).piece;
      if (piece && piece.owner === player && piece.type === type) count++;
    }
  }
  return count;
}

/** 该格周围 8 格内是否有己方步兵 */
export function hasOwnInfantryAround(board: Board, player: Player, coord: Coord): boolean {
  return neighbors8(coord).some((near) => {
    const piece = getCell(board, near.row, near.col).piece;
    return piece !== null && piece.owner === player && piece.type === "infantry";
  });
}

/** 该格周围 8 格内的己方步兵位置 */
function ownInfantryAround(board: Board, player: Player, coord: Coord): Coord[] {
  return neighbors8(coord).filter((near) => {
    const piece = getCell(board, near.row, near.col).piece;
    return piece !== null && piece.owner === player && piece.type === "infantry";
  });
}

/** 四方向名称与偏移 */
const ORTHO_DIRECTIONS: { name: Direction8; dr: number; dc: number }[] = [
  { name: "up", dr: -1, dc: 0 },
  { name: "right", dr: 0, dc: 1 },
  { name: "down", dr: 1, dc: 0 },
  { name: "left", dr: 0, dc: -1 },
];

/** 两个相邻正交方向夹住的斜角 */
const DIAGONAL_BETWEEN: Record<string, { dr: number; dc: number }> = {
  "up|right": { dr: -1, dc: 1 },
  "right|down": { dr: 1, dc: 1 },
  "down|left": { dr: 1, dc: -1 },
  "left|up": { dr: -1, dc: -1 },
};

/** 某格是否有屏障（屏障是共用棋子） */
function hasBarrier(board: Board, coord: Coord): boolean {
  if (!inBounds(coord.row, coord.col)) return false;
  const piece = getCell(board, coord.row, coord.col).piece;
  return piece !== null && piece.type === "barrier";
}

/**
 * 屏障封角：该步兵的四个正交方向中，若有两个「相邻方向」都有屏障，
 * 则这两个方向夹住的斜角格被封锁（任何棋子都不能放在那里）。
 */
export function isDiagonalBlocked(board: Board, infantry: Coord, target: Coord): boolean {
  for (let index = 0; index < 4; index++) {
    const first = ORTHO_DIRECTIONS[index];
    const second = ORTHO_DIRECTIONS[(index + 1) % 4];
    const firstCoord = { row: infantry.row + first.dr, col: infantry.col + first.dc };
    const secondCoord = { row: infantry.row + second.dr, col: infantry.col + second.dc };
    if (!hasBarrier(board, firstCoord) || !hasBarrier(board, secondCoord)) continue;
    const delta = DIAGONAL_BETWEEN[first.name + "|" + second.name];
    if (!delta) continue;
    if (infantry.row + delta.dr === target.row && infantry.col + delta.dc === target.col) return true;
  }
  return false;
}

/** 从某格出发，沿己方（含共有）铁路 4 连通能走到的所有格子 */
export function collectRailNetwork(board: Board, player: Player, start: Coord): Coord[] {
  if (!isOwnRailway(getCell(board, start.row, start.col), player)) return [];
  const visited: Coord[] = [start];
  const queue: Coord[] = [start];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const near of neighbors4(current)) {
      if (!isOwnRailway(getCell(board, near.row, near.col), player)) continue;
      if (visited.some((cell) => sameCoord(cell, near))) continue;
      visited.push(near);
      queue.push(near);
    }
  }
  return visited;
}

/** 棋盘上所有站在己方铁路上的己方步兵 */
function infantryOnOwnRailway(board: Board, player: Player): Coord[] {
  const result: Coord[] = [];
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      const cell = getCell(board, row, col);
      if (!cell.piece || cell.piece.owner !== player || cell.piece.type !== "infantry") continue;
      if (isOwnRailway(cell, player)) result.push({ row, col });
    }
  }
  return result;
}

/** 目标格是否在「铁路步兵沿铁路延伸建造」的范围内 */
function isRailwayBuildCell(board: Board, player: Player, target: Coord): boolean {
  for (const source of infantryOnOwnRailway(board, player)) {
    const network = collectRailNetwork(board, player, source);
    if (network.some((cell) => sameCoord(cell, target))) return true;
  }
  return false;
}

/** 要塞通行：目标格与己方要塞上下左右相邻，且该要塞旁边站着己方步兵（仅限建造步兵） */
function isFortressPassageCell(board: Board, player: Player, target: Coord): boolean {
  for (const near of neighbors4(target)) {
    const cell = getCell(board, near.row, near.col);
    const piece = cell.piece;
    if (!piece || piece.owner !== player || piece.type !== "fortress") continue;
    // 要塞四邻是否有己方步兵
    const guard = neighbors4(near).some((side) => {
      const sidePiece = getCell(board, side.row, side.col).piece;
      return sidePiece !== null && sidePiece.owner === player && sidePiece.type === "infantry";
    });
    if (guard) return true;
  }
  return false;
}

/** 该格能否建造该棋子（不含「本回合是否已行动」这类回合约束） */
export function canPlacePiece(board: Board, player: Player, type: PieceType, coord: Coord): boolean {
  if (!inBounds(coord.row, coord.col)) return false;
  const cell = getCell(board, coord.row, coord.col);
  if (cell.piece) return false;

  // 铁路上只能放步兵和炮兵（炮兵可建在铁路上）
  if (cell.railway && type !== "infantry" && type !== "artillery") return false;

  // 数量上限
  if (type === "artillery" && countPieces(board, player, "artillery") >= MAX_ARTILLERY) return false;
  if (type === "poison" && countPieces(board, player, "poison") >= MAX_POISON) return false;

  // 1) 己方步兵接壤建造（被屏障封角的步兵不能往那个斜角建）
  const adjacentInfantries = ownInfantryAround(board, player, coord);
  const infantryAllowed = adjacentInfantries.some(
    (infantry) => !isDiagonalBlocked(board, infantry, coord),
  );
  if (infantryAllowed) return true;

  // 2) 要塞通行：只能建造步兵
  if (type === "infantry" && isFortressPassageCell(board, player, coord)) return true;

  // 3) 铁路上的步兵沿铁路延伸建造：只能建造步兵或炮兵
  if ((type === "infantry" || type === "artillery") && isRailwayBuildCell(board, player, coord)) {
    return true;
  }

  return false;
}

/** 列出某方当前能建造某种棋子的所有格子 */
export function getPlaceableCells(board: Board, player: Player, type: PieceType): Coord[] {
  const result: Coord[] = [];
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      if (canPlacePiece(board, player, type, { row, col })) result.push({ row, col });
    }
  }
  return result;
}

/** 某个坐标集合是否 4 连通（逐格相邻即可，不要求全长成一条直线） */
export function isConnectedByFour(cells: Coord[]): boolean {
  if (cells.length <= 1) return true;
  const visited: Coord[] = [cells[0]];
  const queue: Coord[] = [cells[0]];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const other of cells) {
      if (visited.some((cell) => sameCoord(cell, other))) continue;
      const isNeighbor =
        Math.abs(other.row - current.row) + Math.abs(other.col - current.col) === 1;
      if (!isNeighbor) continue;
      visited.push(other);
      queue.push(other);
    }
  }
  return visited.length === cells.length;
}

/** 铁路格是否可以点选（还没铺、也没棋子） */
export function canPickRailCell(board: Board, coord: Coord): boolean {
  if (!inBounds(coord.row, coord.col)) return false;
  const cell = getCell(board, coord.row, coord.col);
  return !cell.railway && cell.piece === null;
}

/**
 * 校验一组铁路格能否铺设：
 * 1..3 格、每格必须是空地；三格连通时只要起点接壤己方步兵即可，
 * 不连通时三格每格都必须在己方步兵接壤范围内。
 */
export function canPlaceRailway(board: Board, player: Player, cells: Coord[]): boolean {
  if (cells.length < 1 || cells.length > 3) return false;
  const unique: Coord[] = [];
  for (const cell of cells) {
    if (unique.some((seen) => sameCoord(seen, cell))) return false;
    if (!canPickRailCell(board, cell)) return false;
    unique.push(cell);
  }
  const connected = isConnectedByFour(unique);
  if (connected) {
    return hasOwnInfantryAround(board, player, unique[0]);
  }
  return unique.every((cell) => hasOwnInfantryAround(board, player, cell));
}

/** 铁路起点：己方步兵接壤的空格 */
export function getRailwayFirstCells(board: Board, player: Player): Coord[] {
  const result: Coord[] = [];
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      const coord = { row, col };
      if (!canPickRailCell(board, coord)) continue;
      if (hasOwnInfantryAround(board, player, coord)) result.push(coord);
    }
  }
  return result;
}

/** 已经点了若干格后，下一格可以点哪些 */
export function getRailwayNextCells(board: Board, player: Player, picked: Coord[]): Coord[] {
  if (picked.length >= 3) return [];
  const result: Coord[] = [];
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      const coord = { row, col };
      if (!canPickRailCell(board, coord)) continue;
      if (picked.some((cell) => sameCoord(cell, coord))) continue;
      if (canPlaceRailway(board, player, [...picked, coord])) result.push(coord);
    }
  }
  return result;
}
