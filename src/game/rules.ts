import {
  coordKey,
  getCell,
  inBounds,
  isInfantryLike,
  isOwnRailway,
  neighbors4,
  neighbors8,
} from "./board";
import { computeSupplyCells } from "./supply";
import type { Board, Cell, Coord, Direction8, PieceType, Player } from "./types";

/** 每方同时存在的炮兵上限 */
export const MAX_ARTILLERY = 3;
/** 每方同时存在的毒气发生器上限 */
export const MAX_POISON = 3;
/** 毒气每个方向最大蔓延格数 */
export const MAX_GAS_CELLS = 5;
/** 工兵一次拆除的格数上限（铁路与屏障合计，可混搭） */
export const MAX_DEMOLISH = 2;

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

/** 取补给集合（没传就现算，供单测与渲染调用） */
export function supplyOf(board: Board, player: Player): Set<string> {
  return computeSupplyCells(board, player);
}

export interface RuleCache {
  supply: Set<string>;
  counts: Record<PieceType, number>;
  railReach: Set<string> | null;
  infantryAdjacent: Set<string> | null;
}

function countByType(board: Board, player: Player): Record<PieceType, number> {
  const counts: Record<PieceType, number> = {
    infantry: 0,
    sapper: 0,
    barrier: 0,
    fortress: 0,
    artillery: 0,
    poison: 0,
  };
  for (const row of board) {
    for (const cell of row) {
      const piece = cell.piece;
      if (!piece || piece.owner !== player) continue;
      counts[piece.type] += 1;
    }
  }
  return counts;
}

export function makeRuleCache(board: Board, player: Player): RuleCache {
  return {
    supply: supplyOf(board, player),
    counts: countByType(board, player),
    railReach: null,
    infantryAdjacent: null,
  };
}

/** 有己方补给、且 8 邻域内有己方步兵系单位的格集合 */
function infantryAdjacentSet(board: Board, player: Player, cache: RuleCache): Set<string> {
  if (cache.infantryAdjacent !== null) return cache.infantryAdjacent;
  const result = new Set<string>();
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      const near = neighbors8({ row, col });
      const has = near.some((cell) => {
        const piece = getCell(board, cell.row, cell.col).piece;
        return (
          piece !== null &&
          isInfantryLike(piece) &&
          piece.owner === player &&
          cache.supply.has(coordKey(cell))
        );
      });
      if (has) result.add(coordKey({ row, col }));
    }
  }
  cache.infantryAdjacent = result;
  return result;
}

function parseKey(key: string): Coord {
  const [row, col] = key.split(",");
  return { row: Number(row), col: Number(col) };
}

export function isCellSupplied(supply: Set<string>, coord: Coord): boolean {
  return supply.has(coordKey(coord));
}

/** 该格周围 8 格内「仍在补给中」的己方步兵系单位（断补给的步兵不能建造） */
function ownInfantryAround(board: Board, player: Player, coord: Coord, supply?: Set<string>): Coord[] {
  return neighbors8(coord).filter((near) => {
    const piece = getCell(board, near.row, near.col).piece;
    if (!isInfantryLike(piece) || piece === null || piece.owner !== player) return false;
    if (supply && !supply.has(coordKey(near))) return false;
    return true;
  });
}

export function hasOwnInfantryAround(board: Board, player: Player, coord: Coord): boolean {
  return ownInfantryAround(board, player, coord).length > 0;
}

const ORTHO_DIRECTIONS: { name: Direction8; dr: number; dc: number }[] = [
  { name: "up", dr: -1, dc: 0 },
  { name: "right", dr: 0, dc: 1 },
  { name: "down", dr: 1, dc: 0 },
  { name: "left", dr: 0, dc: -1 },
];

const DIAGONAL_BETWEEN: Record<string, { dr: number; dc: number }> = {
  "up|right": { dr: -1, dc: 1 },
  "right|down": { dr: 1, dc: 1 },
  "down|left": { dr: 1, dc: -1 },
  "left|up": { dr: -1, dc: -1 },
};

function hasBarrier(board: Board, coord: Coord): boolean {
  if (!inBounds(coord.row, coord.col)) return false;
  const piece = getCell(board, coord.row, coord.col).piece;
  return piece !== null && piece.type === "barrier";
}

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

/**
 * 从某格出发，沿己方（含共有）铁路 4 连通能走到的所有格子。
 * blockGas 为真时毒气格不能穿越（炮兵运输用）。
 */
export function collectRailNetwork(
  board: Board,
  player: Player,
  start: Coord,
  blockGas = false,
  blockEnemy = false,
): Coord[] {
  if (!isOwnRailway(getCell(board, start.row, start.col), player)) return [];
  const visited: Coord[] = [start];
  const seen = new Set<string>([coordKey(start)]);
  let head = 0;
  const queue: Coord[] = [start];
  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    for (const near of neighbors4(current)) {
      const cell = getCell(board, near.row, near.col);
      if (!isOwnRailway(cell, player)) continue;
      if (blockGas && cell.gas) continue;
      // 炮兵沿铁路运输时，敌方（及中立屏障）挡路，不能跨过去
      if (blockEnemy && cell.piece !== null && cell.piece.owner !== player) continue;
      const key = coordKey(near);
      if (seen.has(key)) continue;
      seen.add(key);
      visited.push(near);
      queue.push(near);
    }
  }
  return visited;
}

/** 棋盘上所有站在己方铁路上的己方步兵系单位 */
function infantryOnOwnRailway(board: Board, player: Player): Coord[] {
  const result: Coord[] = [];
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      const cell = getCell(board, row, col);
      if (!isInfantryLike(cell.piece) || cell.piece === null || cell.piece.owner !== player) continue;
      if (isOwnRailway(cell, player)) result.push({ row, col });
    }
  }
  return result;
}

function railwayReachSet(board: Board, player: Player): Set<string> {
  const reach = new Set<string>();
  const supply = computeSupplyCells(board, player);
  for (const source of infantryOnOwnRailway(board, player)) {
    if (!supply.has(coordKey(source))) continue;
    // 铁路运送步兵同样不能穿过毒气
    for (const cell of collectRailNetwork(board, player, source, true)) reach.add(coordKey(cell));
  }
  return reach;
}

function isRailwayBuildCell(board: Board, player: Player, target: Coord, cache: RuleCache): boolean {
  if (cache.railReach === null) cache.railReach = railwayReachSet(board, player);
  return cache.railReach.has(coordKey(target));
}

/** 要塞通行：守卫步兵也必须在补给中 */
function isFortressPassageCell(
  board: Board,
  player: Player,
  target: Coord,
  supply: Set<string>,
): boolean {
  for (const near of neighbors4(target)) {
    const cell = getCell(board, near.row, near.col);
    const piece = cell.piece;
    if (!piece || piece.owner !== player || piece.type !== "fortress") continue;
    const guard = neighbors4(near).some((side) => {
      const sidePiece = getCell(board, side.row, side.col).piece;
      return (
        isInfantryLike(sidePiece) &&
        sidePiece !== null &&
        sidePiece.owner === player &&
        supply.has(coordKey(side))
      );
    });
    if (guard) return true;
  }
  return false;
}

/** 该格能否建造该棋子（不含本回合行动约束） */
export function canPlacePiece(
  board: Board,
  player: Player,
  type: PieceType,
  coord: Coord,
  cache?: RuleCache,
): boolean {
  if (!inBounds(coord.row, coord.col)) return false;
  const cell = getCell(board, coord.row, coord.col);
  if (cell.piece) return false;
  // 毒气里不能建造任何单位
  if (cell.gas) return false;

  const ctx = cache ?? makeRuleCache(board, player);
  if (!ctx.supply.has(coordKey(coord))) return false;

  if (cell.railway && type !== "infantry" && type !== "artillery") return false;

  if (type === "artillery" && ctx.counts.artillery >= MAX_ARTILLERY) return false;
  if (type === "poison" && ctx.counts.poison >= MAX_POISON) return false;

  const adjacentInfantries = ownInfantryAround(board, player, coord, ctx.supply);
  const infantryAllowed = adjacentInfantries.some(
    (infantry) => !isDiagonalBlocked(board, infantry, coord),
  );
  if (infantryAllowed) return true;

  if (type === "infantry" && isFortressPassageCell(board, player, coord, ctx.supply)) return true;

  if ((type === "infantry" || type === "artillery") && isRailwayBuildCell(board, player, coord, ctx)) {
    return true;
  }

  return false;
}

export function getPlaceableCells(
  board: Board,
  player: Player,
  type: PieceType,
  cache?: RuleCache,
): Coord[] {
  const result: Coord[] = [];
  const ctx = cache ?? makeRuleCache(board, player);
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      if (canPlacePiece(board, player, type, { row, col }, ctx)) result.push({ row, col });
    }
  }
  return result;
}

export function isConnectedByFour(cells: Coord[]): boolean {
  if (cells.length <= 1) return true;
  const seen = new Set<string>([coordKey(cells[0])]);
  const queue: Coord[] = [cells[0]];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    for (const other of cells) {
      const key = coordKey(other);
      if (seen.has(key)) continue;
      const isNeighbor = Math.abs(other.row - current.row) + Math.abs(other.col - current.col) === 1;
      if (!isNeighbor) continue;
      seen.add(key);
      queue.push(other);
    }
  }
  return seen.size === cells.length;
}

export function canPickRailCell(board: Board, player: Player, coord: Coord): boolean {
  if (!inBounds(coord.row, coord.col)) return false;
  const cell = getCell(board, coord.row, coord.col);
  if (cell.railway) return false;
  if (cell.gas) return false;
  if (cell.piece === null) return true;
  return cell.piece.owner === player && isInfantryLike(cell.piece);
}

export function canPlaceRailway(board: Board, player: Player, cells: Coord[]): boolean {
  if (cells.length < 1 || cells.length > 3) return false;
  const unique: Coord[] = [];
  const picked = new Set<string>();
  for (const cell of cells) {
    const key = coordKey(cell);
    if (picked.has(key)) return false;
    if (!canPickRailCell(board, player, cell)) return false;
    picked.add(key);
    unique.push(cell);
  }
  const connected = isConnectedByFour(unique);
  if (connected) {
    return hasOwnInfantryAround(board, player, unique[0]);
  }
  return unique.every((cell) => hasOwnInfantryAround(board, player, cell));
}

export function getRailwayFirstCells(
  board: Board,
  player: Player,
  cache?: RuleCache,
): Coord[] {
  const result: Coord[] = [];
  const ctx = cache ?? makeRuleCache(board, player);
  for (const key of infantryAdjacentSet(board, player, ctx)) {
    if (!ctx.supply.has(key)) continue;
    const coord = parseKey(key);
    if (!canPickRailCell(board, player, coord)) continue;
    result.push(coord);
  }
  result.sort((a, b) => a.row - b.row || a.col - b.col);
  return result;
}

export function getRailwayNextCells(
  board: Board,
  player: Player,
  picked: Coord[],
  cache?: RuleCache,
): Coord[] {
  if (picked.length >= 3) return [];
  const ctx = cache ?? makeRuleCache(board, player);
  const pickedKeys = new Set(picked.map((cell) => coordKey(cell)));
  const candidates: Coord[] = [];
  const seen = new Set<string>();
  const push = (coord: Coord) => {
    if (!inBounds(coord.row, coord.col)) return;
    const key = coordKey(coord);
    if (seen.has(key) || pickedKeys.has(key)) return;
    seen.add(key);
    candidates.push(coord);
  };
  for (const cell of picked) for (const near of neighbors4(cell)) push(near);
  for (const key of infantryAdjacentSet(board, player, ctx)) push(parseKey(key));

  const result: Coord[] = [];
  for (const coord of candidates) {
    if (!canPickRailCell(board, player, coord)) continue;
    if (canPlaceRailway(board, player, [...picked, coord])) result.push(coord);
  }
  return result;
}

/** 工兵能拆的铁路格：自己所在格 + 8 邻域里已经铺了铁路的格子 */
export function sapperRailTargets(board: Board, coord: Coord): Coord[] {
  const cells = [coord, ...neighbors8(coord)];
  return cells.filter((cell) => getCell(board, cell.row, cell.col).railway);
}

/** 工兵能拆的屏障格：8 邻域里的屏障 */
export function sapperBarrierTargets(board: Board, coord: Coord): Coord[] {
  return neighbors8(coord).filter((cell) => {
    const piece = getCell(board, cell.row, cell.col).piece;
    return piece !== null && piece.type === "barrier";
  });
}

/** 己方要塞的保护范围（只算接了补给的要塞） */
export function fortressProtectionCells(
  board: Board,
  player: Player,
  supply?: Set<string>,
): Set<string> {
  const lit = supply ?? supplyOf(board, player);
  const result = new Set<string>();
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      const piece = getCell(board, row, col).piece;
      if (!piece || piece.owner !== player || piece.type !== "fortress") continue;
      if (!isCellSupplied(lit, { row, col })) continue;
      for (const near of neighbors8({ row, col })) result.add(coordKey(near));
    }
  }
  return result;
}

export type { Cell };
