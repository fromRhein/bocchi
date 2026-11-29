import {
  baseInfantryCells,
  getCell,
  neighbors4,
  neighbors8,
} from "../game/board";
import { artilleryZoneCells } from "../game/effects";
import { otherPlayer } from "../game/game";
import type { GameState } from "../game/game";
import type { Coord, Piece, PieceType, Player } from "../game/types";
import type { BotMove } from "./moves";

/**
 * 着法排序（cheap move ordering）。
 *
 * 搜索的最大开销是「把所有候选都真执行一遍再排序」——117 个候选 × 0.3ms 就把一层预算吃光了。
 * 这里只按局面几何给每个候选一个粗略分，用来决定「先执行哪些」，不修改任何状态。
 */
const RANK_VALUE: Record<PieceType, number> = {
  infantry: 3,
  sapper: 5,
  barrier: 2,
  fortress: 9,
  artillery: 10,
  poison: 9,
};

/** 某格上棋子的「对 mover 的收益」：敌方为正、己方为负、中立（屏障）为 0 */
function gainOf(piece: Piece | null, mover: Player): number {
  if (!piece) return 0;
  if (piece.owner === null) return 0.5;
  return piece.owner === mover ? -RANK_VALUE[piece.type] : RANK_VALUE[piece.type];
}

/** 到敌方大本营步兵格的最近曼哈顿距离 */
function distanceToEnemyBase(mover: Player, coord: Coord): number {
  let best = Infinity;
  for (const base of baseInfantryCells(otherPlayer(mover))) {
    const value = Math.abs(base.row - coord.row) + Math.abs(base.col - coord.col);
    if (value < best) best = value;
  }
  return best;
}

/** 该格是不是敌方大本营的胜负格 */
function isEnemyBaseCell(_state: GameState, mover: Player, coord: Coord): boolean {
  return baseInfantryCells(otherPlayer(mover)).some(
    (base) => base.row === coord.row && base.col === coord.col,
  );
}

/** 8 邻 / 4 邻里覆盖到的敌方大本营胜负格数量 */
function baseCellsAround(_state: GameState, mover: Player, coord: Coord, ring: "4" | "8"): number {
  const near = ring === "4" ? neighbors4(coord) : neighbors8(coord);
  let count = 0;
  for (const cell of near) {
    if (isEnemyBaseCell(_state, mover, cell)) count += 1;
  }
  return count;
}

/** 给一个候选着法打粗略排序分（越高越先执行） */
export function moveRank(_state: GameState, move: BotMove): number {
  const mover = _state.currentPlayer;
  if (move.kind === "endTurn") return 0;

  if (move.kind === "rail") return 2 + move.cells.length;

  if (move.kind === "build") {
    const coord = move.coord;
    if (move.choice === "infantry") {
      // 站到敌方大本营旁边能直接爆炸，这是最直接的杀法
      return 4 + baseCellsAround(_state, mover, coord, "4") * 70 + Math.max(0, 16 - distanceToEnemyBase(mover, coord)) * 0.8;
    }
    if (move.choice === "fortress") {
      const covered = baseCellsAround(_state, mover, coord, "8");
      return 5 + (covered >= 2 ? 150 : covered * 30) + Math.max(0, 16 - distanceToEnemyBase(mover, coord)) * 0.4;
    }
    if (move.choice === "artillery") {
      let score = 6;
      if (move.orientation === "horizontal" || move.orientation === "vertical") {
        for (const zone of artilleryZoneCells(_state.board, coord, move.orientation)) {
          if (isEnemyBaseCell(_state, mover, zone)) score += 50;
          else score += gainOf(getCell(_state.board, zone.row, zone.col).piece, mover) * 0.15;
        }
      }
      return score;
    }
    if (move.choice === "poison") {
      return 3 + Math.max(0, 14 - distanceToEnemyBase(mover, coord)) * 0.5;
    }
    return 1.5;
  }

  // 棋子行动
  if (move.option === "bomb") {
    if (baseCellsAround(_state, mover, move.coord, "4") > 0) return 90;
    let score = 1;
    for (const near of [move.coord, ...neighbors4(move.coord)]) {
      score += gainOf(getCell(_state.board, near.row, near.col).piece, mover);
    }
    return score;
  }
  if (move.option === "expand") {
    const covered = baseCellsAround(_state, mover, move.coord, "8");
    if (covered > 0) return covered >= 2 ? 220 : 70;
    let score = 2;
    for (const near of neighbors8(move.coord)) {
      score += gainOf(getCell(_state.board, near.row, near.col).piece, mover);
    }
    return score;
  }
  if (move.option === "fire") {
    if (!move.target) return 0;
    if (isEnemyBaseCell(_state, mover, move.target)) return 80;
    const target = getCell(_state.board, move.target.row, move.target.col).piece;
    if (!target) return 0;
    const value = gainOf(target, mover);
    return value > 0 ? value + (target.type === "fortress" && target.hp <= 1 ? 6 : 0) : -2;
  }
  if (move.option === "move") return 1.5;
  if (move.option === "upgrade") return 1;
  if (move.option === "turn" || move.option === "turnGas") return 0.5;
  if (move.option === "demolishRail") return 1;
  return 0.5;
}
