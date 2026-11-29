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

/** 遍历棋盘上所有格子 */
export function forEachCell(board: Board, visit: (cell: Cell, coord: Coord) => void): void {
  for (let row = 1; row <= board.length; row++) {
    for (let col = 1; col <= board[0].length; col++) {
      visit(getCell(board, row, col), { row, col });
    }
  }
}

/** 取出棋子 */
export function pieceAt(board: Board, coord: Coord): Piece | null {
  if (!inBounds(coord.row, coord.col)) return null;
  return getCell(board, coord.row, coord.col).piece;
}

/** 毒气发生器被移除/转向后，它先前生成的毒气立即消散 */
export function dissolveGasOf(board: Board, piece: Piece): void {
  for (const cell of piece.gasCells ?? []) {
    if (!inBounds(cell.row, cell.col)) continue;
    const target = getCell(board, cell.row, cell.col);
    if (target.gas === piece.owner) target.gas = null;
  }
  // 别的发生器（己方或敌方）也蔓延到了同一格时，那一格的毒气不能跟着这个发生器一起消失
  const removed = new Set((piece.gasCells ?? []).map(coordKey));
  if (removed.size > 0) {
    forEachCell(board, (cell) => {
      const other = cell.piece;
      if (!other || other === piece || other.type !== "poison" || other.owner === null) return;
      for (const gasCell of other.gasCells ?? []) {
        if (!removed.has(coordKey(gasCell))) continue;
        const target = getCell(board, gasCell.row, gasCell.col);
        if (target.gas === null) target.gas = other.owner;
      }
    });
  }
  // 旧方向的毒气已经全部清掉，当前方向的蔓延进度也一并归零；
  // 之后如果重新接上补给，会从发生器重新开始。
  piece.gasCells = [];
  piece.gasPath = [];
  piece.gasBlocked = false;
  piece.gasTurnReady = false;
  piece.gasActive = false;
}

/** 移除某格棋子（若是毒气发生器，先让它的毒气消散） */
export function clearPieceAt(board: Board, coord: Coord): void {
  if (!inBounds(coord.row, coord.col)) return;
  const cell = getCell(board, coord.row, coord.col);
  if (!cell.piece) return;
  if (cell.piece.type === "poison") dissolveGasOf(board, cell.piece);
  cell.piece = null;
}

/** 兼容旧名字：移走某格棋子 */
export function removePieceAt(board: Board, coord: Coord): void {
  clearPieceAt(board, coord);
}

/**
 * 炮兵两个 3x3 火力区：沿两个开口方向、从紧邻那格起算的 3 宽 x 3 深。
 * 某个开口方向的正前方一格被屏障堵住时，这个方向整块火力区关闭（R13）。
 */
export function artilleryZoneCells(board: Board, coord: Coord, orientation: Piece["orientation"]): Coord[] {
  const result: Coord[] = [];
  // 正前方一格有没有屏障（屏障恒为中立，不分敌我）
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
 * 要塞保护：只有「接了补给」的己方要塞才能保护自己 8 邻域里的己方单位。
 * 要塞之间互相保护时，只有「后建的要塞」才能替「先建的要塞」挡炮。
 */
export function isProtectedFromArtillery(
  board: Board,
  coord: Coord,
  supply?: Set<string>,
): boolean {
  const target = pieceAt(board, coord);
  if (!target || target.owner === null) return false;
  const lit = supply ?? computeSupplyCells(board, target.owner);
  for (const near of neighbors8(coord)) {
    const shield = pieceAt(board, near);
    if (!shield || shield.owner !== target.owner || shield.type !== "fortress") continue;
    // 要塞本身必须还在补给里，保护才生效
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

/**
 * 炮兵可以炮击的目标：火力区内、有棋子、且没有被要塞保护。
 * 要塞保护看的是「被打的一方」的补给（要塞自身要在其阵营补给内），
 * 所以可选的 supplyByOwner 按阵营传入已算好的补给；缺失的阵营现场计算。
 */
export function artilleryTargets(
  board: Board,
  coord: Coord,
  orientation: Piece["orientation"],
  supplyByOwner?: Partial<Record<Player, Set<string>>>,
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
    if (target.owner !== null && isProtectedFromArtillery(board, cell, litOf(target.owner))) continue;
    result.push(cell);
  }
  return result;
}

/** 炮击：命中单位掉 1 血，血量归零则移除；返回是否命中 */
export function fireAt(board: Board, target: Coord): boolean {
  const piece = pieceAt(board, target);
  if (!piece) return false;
  piece.hp -= 1;
  if (piece.hp <= 0) clearPieceAt(board, target);
  return true;
}

/** 爆炸：移除自身与上下左右的所有单位（含铁路、要塞），发生器爆炸时其毒气一并消散 */
export function bombAt(board: Board, coord: Coord): void {
  for (const cell of [coord, ...neighbors4(coord)]) {
    if (!inBounds(cell.row, cell.col)) continue;
    clearPieceAt(board, cell);
    getCell(board, cell.row, cell.col).railway = false;
  }
}

/** 要塞展开：清空接壤 8 格的棋子，再在上下左右生成屏障（有铁路的方向不生成） */
export function expandFortressAt(board: Board, coord: Coord): void {
  const fortress = pieceAt(board, coord);
  if (!fortress) return;
  for (const near of neighbors8(coord)) clearPieceAt(board, near);
  fortress.expanded = true;
  for (const side of neighbors4(coord)) {
    const cell = getCell(board, side.row, side.col);
    if (cell.railway) continue;
    if (cell.piece) continue;
    cell.piece = makePiece("barrier", null);
  }
}

/** 毒气是否让该单位丧失行动力（炮兵、毒气发生器遇毒气就无法行动） */
export function isParalyzedByGas(cell: Cell): boolean {
  if (!cell.gas) return false;
  const piece = cell.piece;
  if (!piece) return false;
  return piece.type === "artillery" || piece.type === "poison";
}

/** 毒气落在一格上时的即时效果：步兵系单位立即被移除 */
function applyGasOnCell(board: Board, coord: Coord): void {
  const cell = getCell(board, coord.row, coord.col);
  if (!cell.gas || !cell.piece) return;
  if (isInfantryLike(cell.piece)) clearPieceAt(board, coord);
}

/** 全盘毒气即时效果（步兵进入毒气格立即被移除） */
export function applyAllGasEffects(board: Board): void {
  forEachCell(board, (cell, coord) => {
    if (cell.gas) applyGasOnCell(board, coord);
  });
}

/** 让某个发生器沿开口方向前进 1 格；返回提示文案（没有则是 null） */
export function spreadGasOnce(board: Board, coord: Coord, piece: Piece, player: Player): string | null {
  const gasCells = piece.gasCells ?? [];
  const gasPath = piece.gasPath ?? [];
  if (piece.gasBlocked) return null;
  // 每个方向独立 5 格预算：只看当前方向的 gasPath，不数旧方向的 gasCells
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
  nextCell.gas = player;
  gasCells.push(next);
  gasPath.push(next);
  piece.gasCells = gasCells;
  piece.gasPath = gasPath;
  applyGasOnCell(board, next);
  // 第 5 格写入后立刻标记停住，这样下一个己方回合的 startTurn 才能放开转向
  if (gasPath.length >= MAX_GAS_CELLS) piece.gasBlocked = true;
  return null;
}

/**
 * 回合开始时的毒气蔓延：只处理「接了补给且没被毒气瘫痪」的发生器。
 * 返回日志文案。
 */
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
 * 让毒气与补给保持一致（规则 8）：
 * - 失去补给或被毒气瘫痪 → 已有的毒气立刻消散；
 * - 重新获得补给 → 立刻（本回合内）开始蔓延 1 格。
 * 返回是否有变化（供界面播声音）。
 */
export function syncGasSupply(board: Board, player: Player): boolean {
  let changed = false;
  const supply = computeSupplyCells(board, player);
  forEachCell(board, (cell, coord) => {
    const piece = cell.piece;
    if (!piece || piece.owner !== player || piece.type !== "poison") return;
    const active = supply.has(coordKey(coord)) && !isParalyzedByGas(cell);
    if (!active) {
      if ((piece.gasCells ?? []).length > 0) {
        dissolveGasOf(board, piece);
        changed = true;
      }
      piece.gasActive = false;
      return;
    }
    if (!piece.gasActive) {
      piece.gasActive = true;
      changed = true;
      const log = spreadGasOnce(board, coord, piece, player);
      if (log) changed = true;
    }
  });
  return changed;
}

/** 胜负判定：大本营两个步兵格上都没有己方步兵（工兵由步兵升级而来，同样算数） */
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
