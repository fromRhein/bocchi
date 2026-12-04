import {
  DIRECTION_DELTA,
  baseInfantryCells,
  coordKey,
  getCell,
  inBounds,
  isInfantryLike,
  makePiece,
  neighbors4,
  neighbors8,
} from "./board";
import { MAX_GAS_CELLS, supplyOf } from "./rules";
import { computeSupplyCells } from "./supply";
import type { Board, Cell, Coord, Piece, Player } from "./types";

/** 毒气生成的全局递增序号（只用于判断谁先消散） */
let gasOrderSeed = 0;
/** 毒气重叠次数：主循环消费它来播放提示音 */
let gasOverlapCount = 0;
/** 毒气正常蔓延的格数：主循环消费它来播放提示音 */
let gasSpreadCount = 0;

export function takeGasOverlapCount(): number {
  const value = gasOverlapCount;
  gasOverlapCount = 0;
  return value;
}

/** 取走本回合正常蔓延的格数并清零 */
export function takeGasSpreadCount(): number {
  const value = gasSpreadCount;
  gasSpreadCount = 0;
  return value;
}

export function forEachCell(board: Board, visit: (cell: Cell, coord: Coord) => void): void {
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      visit(getCell(board, row, col), { row, col });
    }
  }
}

export function pieceAt(board: Board, coord: Coord): Piece | null {
  if (!inBounds(coord.row, coord.col)) return null;
  return getCell(board, coord.row, coord.col).piece;
}

/** 立刻清掉这个发生器生成的全部毒气（失去补给时用） */
export function dissolveGasOf(board: Board, piece: Piece): void {
  for (const cell of piece.gasCells ?? []) {
    if (!inBounds(cell.row, cell.col)) continue;
    const target = getCell(board, cell.row, cell.col);
    if (target.gas === piece.owner) {
      target.gas = null;
      target.gasOrder = undefined;
      target.gasSource = undefined;
      target.gasStopped = undefined;
    }
  }
  const removed = new Set((piece.gasCells ?? []).map(coordKey));
  if (removed.size > 0) {
    forEachCell(board, (cell) => {
      const other = cell.piece;
      if (!other || other === piece || other.type !== "poison" || other.owner === null) return;
      for (const gasCell of other.gasCells ?? []) {
        if (!removed.has(coordKey(gasCell))) continue;
        const target = getCell(board, gasCell.row, gasCell.col);
        if (target.gas === null) {
          target.gas = other.owner;
          target.gasOrder = target.gasOrder ?? ++gasOrderSeed;
        }
      }
    });
  }
  piece.gasCells = [];
  piece.gasPath = [];
  piece.gasBlocked = false;
  piece.gasTurnReady = false;
  piece.gasActive = false;
}

/** 发生器转向、瘫痪或被毁：已有毒气标记为「停止」，从下个己方回合起逐格消散 */
export function markGasCloudStopped(board: Board, piece: Piece): void {
  for (const cell of piece.gasCells ?? []) {
    if (!inBounds(cell.row, cell.col)) continue;
    const target = getCell(board, cell.row, cell.col);
    if (target.gas !== piece.owner) continue;
    target.gasStopped = true;
  }
}

/** 移除某格棋子；毒气发生器被毁时它已生成的毒气留在原地并开始逐格消散 */
export function clearPieceAt(board: Board, coord: Coord): void {
  if (!inBounds(coord.row, coord.col)) return;
  const cell = getCell(board, coord.row, coord.col);
  if (!cell.piece) return;
  if (cell.piece.type === "poison") markGasCloudStopped(board, cell.piece);
  cell.piece = null;
}

export function removePieceAt(board: Board, coord: Coord): void {
  clearPieceAt(board, coord);
}

/** 每个己方回合，先消散 1 格「已停止」的最老毒气 */
export function decayGasForPlayer(board: Board, player: Player): string | null {
  let oldestRow = 0;
  let oldestCol = 0;
  let oldestOrder = Number.POSITIVE_INFINITY;
  forEachCell(board, (cell, coord) => {
    if (cell.gas !== player || !cell.gasStopped) return;
    const order = cell.gasOrder ?? 0;
    if (order < oldestOrder) {
      oldestOrder = order;
      oldestRow = coord.row;
      oldestCol = coord.col;
    }
  });
  if (oldestRow === 0) return null;
  const target = getCell(board, oldestRow, oldestCol);
  target.gas = null;
  target.gasOrder = undefined;
  target.gasSource = undefined;
  target.gasStopped = undefined;
  return "旧毒气消散了 1 格";
}

/** 毒气还能往前推几格（沿开口方向，最多 MAX_GAS_CELLS 格，撞要塞或出界就停） */
export function gasPathCells(board: Board, coord: Coord, piece: Piece): Coord[] {
  const result: Coord[] = [];
  if (piece.gasBlocked) return result;
  const delta = DIRECTION_DELTA[piece.facing ?? "up"];
  // 只预览当前方向还没冒出来的格子；旧方向的毒气由 cell.gas 正常显示
  const gasPath = piece.gasPath ?? [];
  const used = gasPath.length;
  // 从「当前方向最后一格」继续往外推，而不是从发生器本身重算
  const start = used > 0 ? gasPath[used - 1] : coord;
  let row = start.row;
  let col = start.col;
  for (let step = used; step < MAX_GAS_CELLS; step++) {
    row += delta.dr;
    col += delta.dc;
    if (!inBounds(row, col)) break;
    const cell = getCell(board, row, col);
    if (cell.piece && cell.piece.type === "fortress") break;
    result.push({ row, col });
  }
  return result;
}

export function artilleryZoneCells(board: Board, coord: Coord, orientation: Piece["orientation"]): Coord[] {
  const result: Coord[] = [];
  const blockedByBarrier = (dr: number, dc: number): boolean =>
    pieceAt(board, { row: coord.row + dr, col: coord.col + dc })?.type === "barrier";
  const pushZone = (startRow: number, startCol: number, dr: number, dc: number) => {
    for (let depth = 0; depth < 3; depth++) {
      for (let width = -1; width <= 1; width++) {
        const row = dr === 0 ? startRow + width : startRow + depth * dr;
        const col = dc === 0 ? startCol + width : startCol + depth * dc;
        if (!inBounds(row, col)) continue;
        result.push({ row, col });
      }
    }
  };
  if (orientation === "horizontal") {
    if (!blockedByBarrier(0, 1)) pushZone(coord.row, coord.col + 1, 0, 1);
    if (!blockedByBarrier(0, -1)) pushZone(coord.row, coord.col - 1, 0, -1);
  } else {
    if (!blockedByBarrier(1, 0)) pushZone(coord.row + 1, coord.col, 1, 0);
    if (!blockedByBarrier(-1, 0)) pushZone(coord.row - 1, coord.col, -1, 0);
  }
  return result;
}

/**
 * 要塞保护：只保护同阵营单位。attackerOwner 与 target.owner 相同时不保护，
 * 因此己方炮兵可以轰击己方要塞保护圈里的目标。
 */
export function isProtectedFromArtillery(
  board: Board,
  coord: Coord,
  supply?: Set<string>,
  attackerOwner?: Player | null,
): boolean {
  const target = pieceAt(board, coord);
  if (!target || target.owner === null) return false;
  if (attackerOwner && attackerOwner === target.owner) return false;
  const lit = supply ?? computeSupplyCells(board, target.owner);
  for (const near of neighbors8(coord)) {
    const shield = pieceAt(board, near);
    if (!shield || shield.owner !== target.owner || shield.type !== "fortress") continue;
    if (!lit.has(coordKey(near))) continue;
    if (target.type === "fortress") {
      const shieldSerial = shield.serial ?? 0;
      const targetSerial = target.serial ?? 0;
      if (shieldSerial > targetSerial) return true;
      continue;
    }
    return true;
  }
  return false;
}

export function artilleryTargets(
  board: Board,
  coord: Coord,
  orientation: Piece["orientation"],
  supplyByOwner?: Partial<Record<Player, Set<string>>>,
  attackerOwner?: Player | null,
): Coord[] {
  const cells = artilleryZoneCells(board, coord, orientation);
  const known: Partial<Record<Player, Set<string>>> = { ...supplyByOwner };
  const litOf = (owner: Player): Set<string> => (known[owner] ??= supplyOf(board, owner));
  const seen = new Set<string>();
  const result: Coord[] = [];
  for (const cell of cells) {
    const key = coordKey(cell);
    if (seen.has(key)) continue;
    seen.add(key);
    const target = pieceAt(board, cell);
    if (!target) continue;
    if (
      target.owner !== null &&
      isProtectedFromArtillery(board, cell, litOf(target.owner), attackerOwner)
    ) {
      continue;
    }
    result.push(cell);
  }
  return result;
}

export function fireAt(board: Board, target: Coord): boolean {
  const piece = pieceAt(board, target);
  if (!piece) return false;
  piece.hp -= 1;
  if (piece.hp <= 0) clearPieceAt(board, target);
  return true;
}

/** 爆炸：移除自身与上下左右的所有单位（含铁路）；毒气按停止后逐格消散处理 */
export function bombAt(board: Board, coord: Coord): void {
  for (const cell of [coord, ...neighbors4(coord)]) {
    if (!inBounds(cell.row, cell.col)) continue;
    clearPieceAt(board, cell);
    getCell(board, cell.row, cell.col).railway = false;
  }
}

/** 要塞展开：清空接壤 8 格，四邻没有铁路、毒气、棋子的位置生成屏障 */
export function expandFortressAt(board: Board, coord: Coord): void {
  const fortress = pieceAt(board, coord);
  if (!fortress) return;
  for (const near of neighbors8(coord)) clearPieceAt(board, near);
  fortress.expanded = true;
  for (const side of neighbors4(coord)) {
    const cell = getCell(board, side.row, side.col);
    if (cell.railway) continue;
    if (cell.piece || cell.gas) continue;
    cell.piece = makePiece("barrier", null);
  }
}

export function isParalyzedByGas(cell: Cell): boolean {
  if (!cell.gas) return false;
  const piece = cell.piece;
  if (!piece) return false;
  return piece.type === "artillery" || piece.type === "poison";
}

function applyGasOnCell(board: Board, coord: Coord): void {
  const cell = getCell(board, coord.row, coord.col);
  if (!cell.gas || !cell.piece) return;
  if (isInfantryLike(cell.piece)) clearPieceAt(board, coord);
}

export function applyAllGasEffects(board: Board): void {
  forEachCell(board, (cell, coord) => {
    if (cell.gas) applyGasOnCell(board, coord);
  });
}

export function spreadGasOnce(board: Board, coord: Coord, piece: Piece, player: Player): string | null {
  const gasCells = piece.gasCells ?? [];
  const gasPath = piece.gasPath ?? [];
  if (piece.gasBlocked) return null;
  if (gasPath.length >= MAX_GAS_CELLS) {
    piece.gasBlocked = true;
    return null;
  }
  const delta = DIRECTION_DELTA[piece.facing ?? "up"];
  const last = gasPath.length > 0 ? gasPath[gasPath.length - 1] : coord;
  const next = { row: last.row + delta.dr, col: last.col + delta.dc };
  if (!inBounds(next.row, next.col)) {
    piece.gasBlocked = true;
    return "毒气蔓延到棋盘外，停止蔓延";
  }
  const nextCell = getCell(board, next.row, next.col);
  if (nextCell.piece && nextCell.piece.type === "fortress") {
    piece.gasBlocked = true;
    return "毒气撞上要塞，停止蔓延";
  }
  if (nextCell.gas) gasOverlapCount += 1;
  nextCell.gas = player;
  nextCell.gasSource = coordKey(coord);
  nextCell.gasOrder = ++gasOrderSeed;
  nextCell.gasStopped = false;
  gasCells.push(next);
  gasPath.push(next);
  piece.gasCells = gasCells;
  piece.gasPath = gasPath;
  gasSpreadCount += 1;
  applyGasOnCell(board, next);
  if (gasPath.length >= MAX_GAS_CELLS) piece.gasBlocked = true;
  return null;
}

export function spreadGasForPlayer(board: Board, player: Player): string[] {
  const logs: string[] = [];
  const supply = computeSupplyCells(board, player);
  forEachCell(board, (cell, coord) => {
    const piece = cell.piece;
    if (!piece || piece.owner !== player || piece.type !== "poison") return;
    if (!supply.has(coordKey(coord))) return;
    if (cell.gas) {
      logs.push("毒气发生器被毒气笼罩，本回合无法蔓延");
      return;
    }
    const log = spreadGasOnce(board, coord, piece, player);
    if (log) logs.push(log);
  });
  return logs;
}

/**
 * 毒气与补给同步：
 * - 失去补给 → 立刻全部消散；
 * - 被毒气瘫痪 → 已有毒气停止蔓延并逐格消散；
 * - 重新接上补给 → 只标记恢复，真正蔓延要等下一个己方回合。
 */
export function syncGasSupply(board: Board, player: Player): boolean {
  let changed = false;
  const supply = computeSupplyCells(board, player);
  forEachCell(board, (cell, coord) => {
    const piece = cell.piece;
    if (!piece || piece.owner !== player || piece.type !== "poison") return;
    const supplied = supply.has(coordKey(coord));
    if (!supplied) {
      if ((piece.gasCells ?? []).length > 0) {
        dissolveGasOf(board, piece);
        changed = true;
      }
      piece.gasActive = false;
      return;
    }
    if (isParalyzedByGas(cell)) {
      if ((piece.gasCells ?? []).length > 0) {
        markGasCloudStopped(board, piece);
        changed = true;
      }
      piece.gasActive = false;
      return;
    }
    if (!piece.gasActive) {
      piece.gasActive = true;
      changed = true;
    }
  });
  return changed;
}

export function checkVictory(board: Board): Player | null {
  for (const player of ["red", "blue"] as Player[]) {
    const alive = baseInfantryCells(player).some((coord) => {
      const piece = pieceAt(board, coord);
      return isInfantryLike(piece) && piece !== null && piece.owner === player;
    });
    if (!alive) return player === "red" ? "blue" : "red";
  }
  return null;
}
