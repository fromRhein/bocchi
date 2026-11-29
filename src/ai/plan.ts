import {
  BOARD_COLS,
  BOARD_ROWS,
  DIRECTION_DELTA,
  baseInfantryCells,
  coordKey,
  getCell,
  inBounds,
  isOwnRailway,
} from "../game/board";
import { artilleryZoneCells } from "../game/effects";
import type { GameState } from "../game/game";
import { computeSupplyCells } from "../game/supply";
import type { Player } from "../game/types";

/** 进攻计划里的各项权重，集中放这里方便调参 */
const WEIGHTS = {
  infantryNear: 0.5,
  infantryContact: 8,
  fortressNear: 0.2, // 0.5 的基础距离分 * 0.4
  fortressContact: 5,
  artilleryCover: 6,
  poisonPath: 4,
  gasNearBase: 3,
  railwayPush: 0.1,
};

/** 到敌方大本营两个步兵格的最近曼哈顿距离 */
function distanceToBase(player: Player, row: number, col: number): number {
  const enemy: Player = player === "red" ? "blue" : "red";
  let best = Infinity;
  for (const base of baseInfantryCells(enemy)) {
    const distance = Math.abs(base.row - row) + Math.abs(base.col - col);
    if (distance < best) best = distance;
  }
  return best;
}

/** 某个格子是不是敌方大本营的胜负格 */
function isEnemyBaseCell(player: Player, row: number, col: number): boolean {
  const enemy: Player = player === "red" ? "blue" : "red";
  return baseInfantryCells(enemy).some((base) => base.row === row && base.col === col);
}

/**
 * 进攻计划分：衡量「朝敌方大本营施压」的进度。
 * 所有搜索深度都会经过 scoreState，因此这个计划在所有难度下都生效。
 */
export function attackPlanScore(
  state: GameState,
  player: Player,
  knownSupply?: Set<string>,
): number {
  const supply = knownSupply ?? computeSupplyCells(state.board, player);
  let score = 0;

  // 己方毒气：先统计大本营附近的毒气，再按发生器推演未来路径
  const enemy: Player = player === "red" ? "blue" : "red";
  for (const base of baseInfantryCells(enemy)) {
    for (let dr = -2; dr <= 2; dr += 1) {
      for (let dc = -2; dc <= 2; dc += 1) {
        const row = base.row + dr;
        const col = base.col + dc;
        if (!inBounds(row, col)) continue;
        if (getCell(state.board, row, col).gas === player) score += WEIGHTS.gasNearBase;
      }
    }
  }

  for (let row = 1; row <= BOARD_ROWS; row += 1) {
    for (let col = 1; col <= BOARD_COLS; col += 1) {
      const cell = getCell(state.board, row, col);
      const piece = cell.piece;
      if (!piece || piece.owner !== player) continue;
      const key = coordKey({ row, col });
      const supplied = supply.has(key);

      // 铁路是补给线，鼓励向敌方半场铺
      if (cell.railway && isOwnRailway(cell, player)) {
        const distance = distanceToBase(player, row, col);
        if (distance <= 10) score += (10 - distance) * WEIGHTS.railwayPush;
      }

      if (!supplied) continue;
      const distance = distanceToBase(player, row, col);

      if (piece.type === "infantry" || piece.type === "sapper") {
        // 步兵越靠近大本营越有威胁（能接壤建造、能直接爆炸）
        score += Math.max(0, 12 - distance) * WEIGHTS.infantryNear;
        if (distance <= 1) score += WEIGHTS.infantryContact;
      } else if (piece.type === "fortress") {
        // 要塞负责把补给线顶到前线，展开还能清场
        score += Math.max(0, 12 - distance) * WEIGHTS.fortressNear;
        if (distance <= 1 && !piece.expanded) score += WEIGHTS.fortressContact;
      } else if (piece.type === "artillery") {
        // 火力区覆盖大本营胜负格
        for (const zone of artilleryZoneCells(state.board, { row, col }, piece.orientation)) {
          if (isEnemyBaseCell(player, zone.row, zone.col)) {
            score += WEIGHTS.artilleryCover;
          }
        }
      } else if (piece.type === "poison") {
        // 毒气按开口推演最多 5 格，能熏到大本营就加分
        const delta = DIRECTION_DELTA[piece.facing ?? "up"];
        for (let step = 1; step <= 5; step += 1) {
          const targetRow = row + delta.dr * step;
          const targetCol = col + delta.dc * step;
          if (!inBounds(targetRow, targetCol)) break;
          if (getCell(state.board, targetRow, targetCol).piece?.type === "fortress") break;
          if (isEnemyBaseCell(player, targetRow, targetCol)) {
            score += WEIGHTS.poisonPath;
            break;
          }
        }
      }
    }
  }

  return score;
}
