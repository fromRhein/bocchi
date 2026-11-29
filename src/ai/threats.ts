import {
  baseInfantryCells,
  coordKey,
  getCell,
  inBounds,
  isInfantryLike,
  neighbors4,
  neighbors8,
} from "../game/board";
import { artilleryZoneCells, isParalyzedByGas, isProtectedFromArtillery } from "../game/effects";
import type { Board, Coord, Player } from "../game/types";

/**
 * 某一方「怎么弄掉对面大本营步兵」的手段统计。
 *
 * 胜负规则：大本营两个步兵格上都没有己方步兵时判负。所以真正决定胜负的不是子力，
 * 而是「谁能先把对方大本营那两格清空」。规则上能清格的手段只有四种：
 *   - 步兵爆炸：清掉自身与上下左右四格（要站在大本营格的上下左右）；
 *   - 要塞展开：清空要塞 8 邻（一个要塞同时贴着两个大本营格 → 一步直接赢）；
 *   - 炮兵开炮：不占本回合动作，火力区覆盖大本营格就能免费打掉；
 *   - 毒气蔓延：步兵被毒气覆盖立刻移除。
 * 这里把这四种手段量化，交给 evaluate 做「我方威胁 − 敌方威胁」。
 */
export interface AttackThreat {
  /** 己方步兵站在敌方大本营步兵格的上下左右（下一步爆炸即可清掉那一格） */
  bomb: number;
  /** 己方炮兵火力区盖住敌方大本营步兵格，且该格没有被要塞保护 */
  shell: number;
  /** 己方未展开要塞的 8 邻覆盖敌方全部两个大本营格：一步展开直接获胜 */
  expandWin: number;
  /** 己方未展开要塞的 8 邻覆盖到的敌方大本营格数（只覆盖一个） */
  expandHit: number;
  /** 己方毒气落在敌方大本营 2 格内的强度（按距离递减：同格 3、隔 1 格 2、隔 2 格 1） */
  gas: number;
}

/** 大本营两格上还站着几个自己人（0 = 已经输了，胜负判定会先处理） */
export function baseAlive(board: Board, side: Player): number {
  let alive = 0;
  for (const coord of baseInfantryCells(side)) {
    const piece = getCell(board, coord.row, coord.col).piece;
    if (piece && piece.owner === side && isInfantryLike(piece)) alive += 1;
  }
  return alive;
}

function enemyOf(side: Player): Player {
  return side === "red" ? "blue" : "red";
}

function hasEnemyInfantry(board: Board, coord: Coord, enemy: Player): boolean {
  const piece = getCell(board, coord.row, coord.col).piece;
  return piece !== null && piece.owner === enemy && isInfantryLike(piece);
}

/**
 * side 对敌方大本营的进攻威胁。
 * sideSupply 用来判断「我方这个单位有没有行动能力」，enemySupply 用来判断
 * 「敌方大本营格有没有被己方要塞保护」（要塞必须在补给里才算数）。
 */
export function attackThreats(
  board: Board,
  side: Player,
  sideSupply: Set<string>,
  enemySupply: Set<string>,
): AttackThreat {
  const enemy = enemyOf(side);
  const result: AttackThreat = { bomb: 0, shell: 0, expandWin: 0, expandHit: 0, gas: 0 };
  const bases = baseInfantryCells(enemy);

  // 1) 毒气：敌方大本营 2 格内的己方毒气
  for (const base of bases) {
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const distance = Math.abs(dr) + Math.abs(dc);
        if (distance > 2) continue;
        const row = base.row + dr;
        const col = base.col + dc;
        if (!inBounds(row, col)) continue;
        if (getCell(board, row, col).gas === side) result.gas += 3 - distance;
      }
    }
  }

  for (let row = 1; row <= board.length; row += 1) {
    for (let col = 1; col <= board[0].length; col += 1) {
      const piece = getCell(board, row, col).piece;
      if (!piece || piece.owner !== side) continue;
      const here: Coord = { row, col };
      const supplied = sideSupply.has(coordKey(here));

      // 2) 步兵爆炸威胁：站在敌方大本营格的上下左右
      if (isInfantryLike(piece) && supplied) {
        for (const near of neighbors4(here)) {
          for (const base of bases) {
            if (near.row !== base.row || near.col !== base.col) continue;
            if (hasEnemyInfantry(board, base, enemy)) result.bomb += 1;
          }
        }
      }

      // 3) 要塞展开威胁：8 邻同时覆盖两个大本营格就是一步获胜
      if (piece.type === "fortress" && supplied && !piece.expanded) {
        let covered = 0;
        for (const near of neighbors8(here)) {
          for (const base of bases) {
            if (near.row !== base.row || near.col !== base.col) continue;
            if (hasEnemyInfantry(board, base, enemy)) covered += 1;
          }
        }
        if (covered >= 2) result.expandWin += 1;
        else if (covered === 1) result.expandHit += 1;
      }

      // 4) 炮击威胁：火力区覆盖敌方大本营步兵格，且该格没有被要塞保护
      if (piece.type === "artillery" && supplied && !isParalyzedByGas(getCell(board, row, col))) {
        for (const zone of artilleryZoneCells(board, here, piece.orientation)) {
          for (const base of bases) {
            if (zone.row !== base.row || zone.col !== base.col) continue;
            if (!hasEnemyInfantry(board, base, enemy)) continue;
            if (isProtectedFromArtillery(board, base, enemySupply)) continue;
            result.shell += 1;
          }
        }
      }
    }
  }

  return result;
}
