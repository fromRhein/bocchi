import { getCell, inBounds, neighbors4, neighbors8 } from "./board";
import type { Cell, Coord, PieceType, Player } from "./types";

/** 接壤判定：目标格周围 8 格内是否有该玩家的步兵 */
export function hasOwnInfantryAround(board: Cell[][], target: Coord, player: Player): boolean {
  return neighbors8(target).some((coord) => {
    if (!inBounds(coord.row, coord.col)) return false;
    const piece = getCell(board, coord.row, coord.col).piece;
    return piece !== null && piece.type === "infantry" && piece.owner === player;
  });
}

/** 该格是否为空地（没有棋子、没有铁路） */
function isBlankCell(board: Cell[][], coord: Coord): boolean {
  if (!inBounds(coord.row, coord.col)) return false;
  const cell = getCell(board, coord.row, coord.col);
  return cell.piece === null && !cell.railway;
}

/** 判断某个棋子能否落在指定格 */
export function canPlacePiece(board: Cell[][], type: PieceType, player: Player, target: Coord): boolean {
  if (!inBounds(target.row, target.col)) return false;

  const cell = getCell(board, target.row, target.col);

  // 该格已有棋子占用
  if (cell.piece !== null) return false;

  // 必须落在己方步兵的接壤范围内
  if (!hasOwnInfantryAround(board, target, player)) return false;

  // 被铁路占用的格子只允许建造步兵
  if (cell.railway) return type === "infantry";

  return true;
}

/** 列出某个棋子当前所有可落格 */
export function getPlaceableCells(board: Cell[][], type: PieceType, player: Player): Coord[] {
  const result: Coord[] = [];
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      const coord = { row, col };
      if (canPlacePiece(board, type, player, coord)) result.push(coord);
    }
  }
  return result;
}

/** 铁路可落的单格条件：空地，且与己方步兵接壤 */
export function canPlaceRailCell(board: Cell[][], player: Player, coord: Coord): boolean {
  if (!isBlankCell(board, coord)) return false;
  return hasOwnInfantryAround(board, coord, player);
}

/** 铁路第一格的全部候选 */
export function getRailwayFirstCells(board: Cell[][], player: Player): Coord[] {
  return getPlaceableCells(board, "infantry", player).filter((coord) => isBlankCell(board, coord)).filter((coord) => canPlaceRailCell(board, player, coord));
}

/** 铁路后续格：在已选格的四邻接方向里找仍合法的空格 */
export function getRailwayNextCells(board: Cell[][], player: Player, chosen: Coord[]): Coord[] {
  const result: Coord[] = [];
  for (const picked of chosen) {
    for (const neighbor of neighbors4(picked)) {
      if (!canPlaceRailCell(board, player, neighbor)) continue;
      if (result.some((c) => c.row === neighbor.row && c.col === neighbor.col)) continue;
      result.push(neighbor);
    }
  }
  return result;
}

/** 三格是否四邻接连成一片 */
function isConnectedByFour(cells: Coord[]): boolean {
  const key = (c: Coord) => `${c.row},${c.col}`;
  const remaining = new Set(cells.map(key));
  if (remaining.size !== cells.length) return false; // 有重复格
  const startKey = key(cells[0]);
  const queue: Coord[] = [cells[0]];
  remaining.delete(startKey);

  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const neighbor of neighbors4(current)) {
      const k = key(neighbor);
      if (remaining.has(k)) {
        remaining.delete(k);
        queue.push(neighbor);
      }
    }
  }
  return remaining.size === 0;
}

/** 判断这组格子能否铺成铁路：恰好三格、都是空地、每格接壤己方步兵、四邻接连通 */
export function canPlaceRailway(board: Cell[][], player: Player, cells: Coord[]): boolean {
  if (cells.length !== 3) return false;
  if (!cells.every((coord) => canPlaceRailCell(board, player, coord))) return false;
  return isConnectedByFour(cells);
}
