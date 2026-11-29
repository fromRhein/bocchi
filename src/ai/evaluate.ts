import { BOARD_COLS, BOARD_ROWS, baseCells, coordKey, getCell } from "../game/board";
import { artilleryZoneCells, isParalyzedByGas } from "../game/effects";
import { makeEvalContext, type EvalContext, type GameState } from "../game/game";
import type { PieceType, Player } from "../game/types";
import { attackPlanScore } from "./plan";
import { attackThreats, baseAlive } from "./threats";

/** 子力价值：越核心的单位越不能随便送 */
const PIECE_VALUE: Record<PieceType, number> = {
  infantry: 3,
  sapper: 5,
  barrier: 2,
  fortress: 9,
  artillery: 10,
  poison: 9,
};

/**
 * 胜负机制权重。子力只有 3~10 分，威胁项 40~400 分：
 * 「一步能清掉对面大本营格」必须压过任何子力得失。
 */
const THREAT_WEIGHT = {
  bomb: 90,
  shell: 70,
  expandWin: 400,
  expandHit: 45,
  gas: 12,
  baseAlive: 80,
  /** 该谁走子的小分（tempo）：同样局面下轮到谁谁占便宜 */
  tempo: 1.5,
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
export function scoreState(state: GameState, player: Player, ctx?: EvalContext): number {
  if (state.winner) return state.winner === player ? 100000 : -100000;
  const enemy: Player = player === "red" ? "blue" : "red";
  const evalCtx = ctx ?? makeEvalContext(state);
  const supply = { red: evalCtx.redSupply, blue: evalCtx.blueSupply };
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

  // 2) 大本营攻防：这是整局的核心。我方有多少手段能清掉对面大本营格，
  //    对面就有多少手段能清掉我的——两边相减，进攻与防守一起算进去了。
  const mine = attackThreats(state.board, player, supply[player], supply[enemy]);
  const theirs = attackThreats(state.board, enemy, supply[enemy], supply[player]);
  score += THREAT_WEIGHT.bomb * (mine.bomb - theirs.bomb);
  score += THREAT_WEIGHT.shell * (mine.shell - theirs.shell);
  score += THREAT_WEIGHT.expandWin * (mine.expandWin - theirs.expandWin);
  score += THREAT_WEIGHT.expandHit * (mine.expandHit - theirs.expandHit);
  score += THREAT_WEIGHT.gas * (mine.gas - theirs.gas);
  score += THREAT_WEIGHT.baseAlive * (baseAlive(state.board, player) - baseAlive(state.board, enemy));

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

  // 5) tempo
  score += state.currentPlayer === player ? THREAT_WEIGHT.tempo : -THREAT_WEIGHT.tempo;
  return score;
}
