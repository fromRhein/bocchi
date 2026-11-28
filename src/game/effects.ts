import { baseInfantryCells, getCell, inBounds, neighbors4, neighbors8 } from "./board";
import { MAX_GAS_CELLS } from "./rules";
import { DIRECTION_DELTA, makePiece } from "./board";
import type { Board, Cell, Coord, Piece, Player } from "./types";

/** 棋盘尺寸（供遍历用） */
function boardSize(board: Board) {
  return { rows: board.length, cols: board[0].length };
}

/** 遍历棋盘上所有格子 */
export function forEachCell(board: Board, visit: (cell: Cell, coord: Coord) => void): void {
  const { rows, cols } = boardSize(board);
  for (let row = 1; row <= rows; row++) {
    for (let col = 1; col <= cols; col++) {
      visit(getCell(board, row, col), { row, col });
    }
  }
}

/** 取出棋子（带格子） */
export function pieceAt(board: Board, coord: Coord): Piece | null {
  if (!inBounds(coord.row, coord.col)) return null;
  return getCell(board, coord.row, coord.col).piece;
}

/** 移走某格棋子 */
export function removePieceAt(board: Board, coord: Coord): void {
  if (!inBounds(coord.row, coord.col)) return;
  getCell(board, coord.row, coord.col).piece = null;
}

/** 炮兵两个 3x3 火力区：沿两个开口方向、从紧邻那格起算的 3 宽 x 3 深 */
export function artilleryZoneCells(_board: Board, coord: Coord, orientation: Piece["orientation"]): Coord[] {
  const result: Coord[] = [];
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
    // 开口朝左右：纵深沿列方向，宽度沿行方向
    pushZone(coord.row, coord.col + 1, 0, 1);
    pushZone(coord.row, coord.col - 1, 0, -1);
  } else {
    // 开口朝上下
    pushZone(coord.row + 1, coord.col, 1, 0);
    pushZone(coord.row - 1, coord.col, -1, 0);
  }
  return result;
}

/**
 * 要塞保护：己方要塞保护接壤范围内的己方单位不受炮击。
 * 要塞之间互相保护时，只有「后建的要塞」才能替「先建的要塞」挡炮。
 */
export function isProtectedFromArtillery(board: Board, coord: Coord): boolean {
  const target = pieceAt(board, coord);
  if (!target || target.owner === null) return false;
  for (const near of neighbors8(coord)) {
    const shield = pieceAt(board, near);
    if (!shield || shield.owner !== target.owner || shield.type !== "fortress") continue;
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

/** 炮兵可以炮击的目标：火力区内、有棋子、且没有被要塞保护 */
export function artilleryTargets(board: Board, coord: Coord, orientation: Piece["orientation"]): Coord[] {
  const cells = artilleryZoneCells(board, coord, orientation);
  const seen: Coord[] = [];
  const result: Coord[] = [];
  for (const cell of cells) {
    if (seen.some((item) => item.row === cell.row && item.col === cell.col)) continue;
    seen.push(cell);
    if (!pieceAt(board, cell)) continue;
    if (isProtectedFromArtillery(board, cell)) continue;
    result.push(cell);
  }
  return result;
}

/** 炮击：命中单位掉 1 血，血量归零则移除；返回是否命中 */
export function fireAt(board: Board, target: Coord): boolean {
  const piece = pieceAt(board, target);
  if (!piece) return false;
  piece.hp -= 1;
  if (piece.hp <= 0) removePieceAt(board, target);
  return true;
}

/** 爆炸：移除自身与上下左右的所有单位（含铁路、要塞） */
export function bombAt(board: Board, coord: Coord): void {
  const cells = [coord, ...neighbors4(coord)];
  for (const cell of cells) {
    if (!inBounds(cell.row, cell.col)) continue;
    const target = getCell(board, cell.row, cell.col);
    target.piece = null;
    target.railway = false;
  }
}

/** 要塞展开：清空接壤 8 格的棋子，再在上下左右生成屏障（有铁路的方向不生成） */
export function expandFortressAt(board: Board, coord: Coord): void {
  const fortress = pieceAt(board, coord);
  if (!fortress) return;
  for (const near of neighbors8(coord)) {
    getCell(board, near.row, near.col).piece = null;
  }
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

/** 毒气落在一格上时的即时效果：步兵立即被移除 */
function applyGasOnCell(cell: Cell): void {
  if (!cell.gas) return;
  if (cell.piece && cell.piece.type === "infantry") cell.piece = null;
}

/**
 * 回合开始时的毒气蔓延：当前玩家每个还能动的发生器沿开口方向前进 1 格，
 * 遇要塞、出界或已满 5 格则停下并标记 gasBlocked。
 */
export function spreadGasForPlayer(board: Board, player: Player): string[] {
  const logs: string[] = [];
  forEachCell(board, (cell, coord) => {
    const piece = cell.piece;
    if (!piece || piece.owner !== player || piece.type !== "poison") return;
    // 发生器自己泡在毒气里 → 丧失行动力，不再蔓延
    if (cell.gas) {
      logs.push("毒气发生器被毒气笼罩，本回合无法蔓延");
      return;
    }
    const gasCells = piece.gasCells ?? [];
    if (piece.gasBlocked) return;
    if (gasCells.length >= MAX_GAS_CELLS) {
      piece.gasBlocked = true;
      return;
    }
    const delta = DIRECTION_DELTA[piece.facing ?? "up"];
    const last = gasCells.length > 0 ? gasCells[gasCells.length - 1] : coord;
    const next = { row: last.row + delta.dr, col: last.col + delta.dc };
    if (!inBounds(next.row, next.col)) {
      piece.gasBlocked = true;
      logs.push("毒气蔓延到棋盘外，停止蔓延");
      return;
    }
    const nextCell = getCell(board, next.row, next.col);
    if (nextCell.piece && nextCell.piece.type === "fortress") {
      piece.gasBlocked = true;
      logs.push("毒气撞上要塞，停止蔓延");
      return;
    }
    nextCell.gas = player;
    gasCells.push(next);
    piece.gasCells = gasCells;
    applyGasOnCell(nextCell);
    if (gasCells.length >= MAX_GAS_CELLS) {
      piece.gasBlocked = true;
      logs.push("毒气已达 5 格上限");
    }
  });
  return logs;
}

/** 全盘毒气即时效果（步兵进入毒气格立即被移除） */
export function applyAllGasEffects(board: Board): void {
  forEachCell(board, (cell) => applyGasOnCell(cell));
}

/** 胜负判定：大本营两个步兵格上都没有己方步兵即失败 */
export function checkVictory(board: Board): Player | null {
  for (const player of ["red", "blue"] as Player[]) {
    const cells = baseInfantryCells(player);
    const alive = cells.some((coord) => {
      const piece = pieceAt(board, coord);
      return piece !== null && piece.owner === player && piece.type === "infantry";
    });
    if (!alive) return player === "red" ? "blue" : "red";
  }
  return null;
}
