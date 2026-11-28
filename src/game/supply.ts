import { baseInfantryCells, coordKey, getCell, isInfantryLike, isOwnRailway, neighbors8 } from "./board";
import type { Board, Cell, Player } from "./types";
import type { Coord } from "./types";

/**
 * 补给系统（R7 规则 7）：
 * - 起点是大本营里己方步兵所在的格子；
 * - 补给单位 = 己方步兵 / 工兵 / 要塞 / 己方（含共有）铁路；
 * - 一个补给单位只要落在「已被补给的补给单位」的 8 邻域内，它自己也算被补给，
 *   于是把自己的 8 邻域继续点亮（逐层外扩，直到不再变化）；
 * - 敌方棋子不阻断传导；大本营的屏障不算补给源。
 *
 * 返回值是「该方处于补给范围内的格子集合」，用 "row,col" 字符串做键。
 */
export function computeSupplyCells(board: Board, player: Player): Set<string> {
  const lit = new Set<string>();
  const expanded = new Set<string>();
  const queue: Coord[] = [];

  // 1) 起点：大本营两个步兵格上确实站着己方步兵系单位
  for (const coord of baseInfantryCells(player)) {
    const piece = getCell(board, coord.row, coord.col).piece;
    if (!isInfantryLike(piece) || piece === null || piece.owner !== player) continue;
    const key = coordKey(coord);
    if (expanded.has(key)) continue;
    expanded.add(key);
    queue.push(coord);
  }

  // 2) 逐层外扩：每弹出一个补给单位，就点亮它自己和它的 8 邻域
  while (queue.length > 0) {
    const current = queue.shift()!;
    lit.add(coordKey(current));
    for (const near of neighbors8(current)) {
      lit.add(coordKey(near));
      if (expanded.has(coordKey(near))) continue;
      if (!canConductSupply(getCell(board, near.row, near.col), player)) continue;
      expanded.add(coordKey(near));
      queue.push(near);
    }
  }
  return lit;
}

/** 该格上的东西能不能作为补给单位继续往外传导 */
function canConductSupply(cell: Cell, player: Player): boolean {
  if (cell.railway && isOwnRailway(cell, player)) return true;
  const piece = cell.piece;
  if (!piece || piece.owner !== player) return false;
  return isInfantryLike(piece) || piece.type === "fortress";
}

/** 某格是否在补给范围内 */
export function isSupplied(board: Board, player: Player, coord: Coord): boolean {
  return computeSupplyCells(board, player).has(coordKey(coord));
}
