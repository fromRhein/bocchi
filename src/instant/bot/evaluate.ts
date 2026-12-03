/**
 * 即时制机器人：局面评估。
 *
 * 主轴是「击杀时间差」：谁能更快清空对手大本营，谁就赢。子力与阵地只是这项竞速的系数修正，
 * 所以它们权重都远小于 race 项。
 *
 *   score = RACE_WEIGHT * (clamp(T_foe) - clamp(T_me))
 *         + (己方子力 - 敌方子力)
 *         + AP_WEIGHT * min(行动点, AP_CAP)
 *         + 大本营存活差 * MISSING_BASE_PENALTY
 *         - 危险惩罚
 *
 * 评分是「机器人视角」：正数 = 机器人更好。
 */
import type { PieceType, Player } from "../../game/types";
import { computeFieldPair, type FieldSet } from "./influence";
import { bestKillPlan, gasArrivalIn, opponentOf, type KillPlan } from "./killTime";
import { baseInfantryHeld, countByType, type World } from "./world";

/** 子力权重：火炮类贵但脆，屏障只是路障 */
const MATERIAL: Record<PieceType, number> = {
  infantry: 2,
  sapper: 3.5,
  barrier: 0.25,
  fortress: 3.5,
  artillery: 4.5,
  poison: 3,
};
const RACE_WEIGHT = 2.2;
const RACE_CAP_SEC = 45;
const AP_WEIGHT = 0.6;
const AP_CAP = 6;
const MISSING_BASE_PENALTY = 8;
/** 被敌方炮兵覆盖的己方棋子，每覆盖一次扣多少分（按子力价值折算） */
const DANGER_RATIO = 0.08;
const GAS_DANGER_SEC = 6;
const GAS_DANGER_PENALTY = 2.5;

export interface Evaluation {
  total: number;
  /** 击杀时间差带来的分数（通常占绝对主导） */
  race: number;
  material: number;
  actionPoints: number;
  base: number;
  danger: number;
  killTimeMine: number;
  killTimeFoe: number;
  planMine: KillPlan;
  planFoe: KillPlan;
}

function clampSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return RACE_CAP_SEC;
  return Math.max(0, Math.min(RACE_CAP_SEC, seconds));
}

function materialOf(world: World, player: Player): number {
  const counts = countByType(world, player);
  let total = 0;
  for (const type of Object.keys(MATERIAL) as PieceType[]) {
    total += MATERIAL[type] * counts[type];
  }
  return total;
}

/** 站在会被打到的位置上要扣分：敌方炮兵火力区、即将到来的毒气 */
function dangerOf(world: World, fields: FieldSet, player: Player): number {
  let penalty = 0;
  for (const unit of world.pieces) {
    if (unit.owner !== player) continue;
    const value = MATERIAL[unit.piece.type];
    if (fields.shielded[unit.index] === 0) {
      const covered = Math.min(fields.fireDanger[unit.index], 3);
      penalty += covered * value * DANGER_RATIO;
    }
    const gasIn = gasArrivalIn(world, fields, unit.index);
    if (gasIn <= GAS_DANGER_SEC && (unit.piece.type === "infantry" || unit.piece.type === "sapper")) {
      penalty += GAS_DANGER_PENALTY;
    }
  }
  return penalty;
}

/** 完整评估（传入已算好的场可以省掉两次 BFS） */
export function evaluate(
  world: World,
  pair?: { mine: FieldSet; theirs: FieldSet },
): Evaluation {
  const fields = pair ?? computeFieldPair(world);
  const me = world.me;
  const foe = opponentOf(me);

  const planMine = bestKillPlan(world, fields.mine, me);
  const planFoe = bestKillPlan(world, fields.theirs, foe);
  const race = RACE_WEIGHT * (clampSeconds(planFoe.seconds) - clampSeconds(planMine.seconds));

  const material = materialOf(world, me) - materialOf(world, foe);
  const actionPoints = AP_WEIGHT * Math.min(world.ap, AP_CAP);

  const missingMine = world.baseInfantry[me].length - baseInfantryHeld(world, me);
  const missingFoe = world.baseInfantry[foe].length - baseInfantryHeld(world, foe);
  const base = (missingFoe - missingMine) * MISSING_BASE_PENALTY;

  const danger = dangerOf(world, fields.mine, me) - dangerOf(world, fields.theirs, foe);

  return {
    total: race + material + actionPoints + base - danger,
    race,
    material,
    actionPoints,
    base,
    danger,
    killTimeMine: planMine.seconds,
    killTimeFoe: planFoe.seconds,
    planMine,
    planFoe,
  };
}

/** 只要分数时的简写 */
export function evaluateScore(world: World, pair?: { mine: FieldSet; theirs: FieldSet }): number {
  return evaluate(world, pair).total;
}
