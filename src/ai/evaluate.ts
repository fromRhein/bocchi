import { BOARD_COLS, BOARD_ROWS, baseCells, coordKey, getCell } from "../game/board";
import { artilleryZoneCells, isParalyzedByGas } from "../game/effects";
import type { GameState } from "../game/game";
import { computeSupplyCells } from "../game/supply";
import type { Player, PieceType } from "../game/types";
import { attackPlanScore } from "./plan";

/** 子力价值：越核心的单位越不能随便送 */
const PIECE_VALUE: Record<PieceType, number> = {
  infantry: 3,
  sapper: 5,
  barrier: 2,
  fortress: 9,
  artillery: 10,
  poison: 9,
};

/** 到对方大本营的最短曼哈顿距离（用来给「往前压」加分） */
function distanceToEnemyBase(player: Player, row: number, col: number): number {
  const enemy: Player = player === "red" ? "blue" : "red";
  let best = Infinity;
  for (const base of baseCells(enemy)) {
    const distance = Math.abs(base.row - row) + Math.abs(base.col - col);
    if (distance < best) best = distance;
  }
  return best;
}

/** 给某个局面打分（永远是「站在 player 的立场」看） */
export function scoreState(state: GameState, player: Player): number {
  if (state.winner) return state.winner === player ? 100000 : -100000;
  const enemy: Player = player === "red" ? "blue" : "red";
  const supply = {
    red: computeSupplyCells(state.board, "red"),
    blue: computeSupplyCells(state.board, "blue"),
  };
  let score = 0;

  // 1) 子力、补给、推进、毒气对单位的压制
  for (let row = 1; row <= BOARD_ROWS; row += 1) {
    for (let col = 1; col <= BOARD_COLS; col += 1) {
      const cell = getCell(state.board, row, col);
      const piece = cell.piece;
      if (!piece || piece.owner === null) continue;
      const sign = piece.owner === player ? 1 : -1;
      const key = coordKey({ row, col });
      let value = PIECE_VALUE[piece.type];
      if (piece.type === "fortress" && piece.hp < 2) value *= 0.6;
      if (isParalyzedByGas(cell)) value *= 0.55;
      score += sign * value;
      if (supply[piece.owner].has(key)) score += sign * 1.2;
      score += sign * (26 - distanceToEnemyBase(piece.owner, row, col)) * 0.15;
      if (cell.gas) score += piece.owner === player ? -2 : 2;
    }
  }

  // 2) 敌方大本营剩下的步兵：每少一个都是重大进展（两个都没了就赢了，胜负已单独处理）
  for (const coord of baseCells(enemy)) {
    const piece = getCell(state.board, coord.row, coord.col).piece;
    const alive =
      piece !== null && piece.owner === enemy && (piece.type === "infantry" || piece.type === "sapper");
    score += alive ? -30 : 30;
  }

  // 3) 炮兵火力区里的敌我单位：能打到敌人加分，误伤自己扣分
  for (let row = 1; row <= BOARD_ROWS; row += 1) {
    for (let col = 1; col <= BOARD_COLS; col += 1) {
      const cell = getCell(state.board, row, col);
      const piece = cell.piece;
      if (!piece || piece.type !== "artillery" || piece.owner === null) continue;
      if (isParalyzedByGas(cell)) continue;
      if (!supply[piece.owner].has(coordKey({ row, col }))) continue;
      const sign = piece.owner === player ? 1 : -1;
      for (const zone of artilleryZoneCells(state.board, { row, col }, piece.orientation)) {
        const target = getCell(state.board, zone.row, zone.col).piece;
        if (!target || target.owner === null) continue;
        if (target.owner === piece.owner) score -= sign * 1.5;
        else score += sign * 2.5;
      }
    }
  }

  // 4) 进攻计划：双方都在朝对方大本营施压，取差值避免只顾进攻忘了防守
  score += attackPlanScore(state, player, supply[player]);
  score -= attackPlanScore(state, enemy, supply[enemy]);

  return score;
}
