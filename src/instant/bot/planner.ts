/**
 * 即时制机器人：战略层。
 *
 * 输入世界快照与影响力场，输出一个「目标」——不是具体动作，而是这一段时间该干什么：
 * 该保命、该守、该推、该骚扰，还是该先把铁路与炮兵铺起来。具体动作由组合搜索（portfolio）挑。
 *
 * 判断依据仍是击杀时间竞速：我能多快清掉对方大本营步兵（T_me）对比对方多快清掉我的（T_foe）。
 * 规则层只给了「谁先被清空大本营谁输」，所以其它一切（子力、铁路、炮兵）都只是缩短 T 的手段。
 */
import type { BuildChoice, Coord } from "../../game/types";
import { evaluate, type Evaluation } from "./evaluate";
import { bestKillPlan, type KillPlan } from "./killTime";
import type { FieldSet } from "./influence";
import { baseInfantryHeld, countByType, type World } from "./world";

export type Goal = "survive" | "defend" | "push" | "harass" | "consolidate";

export interface Plan {
  goal: Goal;
  /** 中文理由，写进调试输出 */
  reason: string;
  /** 主攻/主守的落点（大本营步兵格附近），null 表示没有具体落点 */
  focus: Coord | null;
  /** 需要留着的行动点，留给防守与反打 */
  reserve: number;
  /** 威胁已经很急，反射层应该先说话 */
  urgent: boolean;
  /** 这一阶段优先建造什么 */
  preferredBuilds: BuildChoice[];
  mine: KillPlan;
  theirs: KillPlan;
}

const DEFEND_SECONDS = 12;
/** 敌方棋子离我方大本营多近才算「真的贴上门」（切比雪夫距离） */
const DEFEND_CONTACT = 10;
const PUSH_SECONDS = 26;

/** 敌方棋子离我方大本营步兵格最近的距离（无敌人时返回 Infinity） */
function contactDistance(world: World): number {
  let best = Number.POSITIVE_INFINITY;
  for (const unit of world.pieces) {
    if (unit.owner !== world.foe) continue;
    for (const index of world.baseInfantry[world.me]) {
      const base = world.cells[index];
      const distance = Math.max(
        Math.abs(base.row - unit.coord.row),
        Math.abs(base.col - unit.coord.col),
      );
      if (distance < best) best = distance;
    }
  }
  return best;
}

export function makePlan(
  world: World,
  fields: { mine: FieldSet; theirs: FieldSet },
  evaluation?: Evaluation,
): Plan {
  // 两边的击杀计划必须各自用自己的影响力场：拿我的场去估对手会让他看起来打得比我快
  const mine = bestKillPlan(world, fields.mine, world.me);
  const theirs = bestKillPlan(world, fields.theirs, world.foe);
  const score = evaluation ?? evaluate(world, fields);
  const baseHeld = baseInfantryHeld(world, world.me);
  const baseSlots = world.baseInfantry[world.me].length;
  const ownCounts = countByType(world, world.me);

  const plan = (goal: Goal, reason: string, focus: Coord | null, reserve: number, urgent: boolean, preferredBuilds: BuildChoice[]): Plan => ({
    goal,
    reason,
    focus,
    reserve,
    urgent,
    preferredBuilds,
    mine,
    theirs,
  });

  // G1 保命：大本营步兵格空着就第一时间补，补不上就只能先苟住
  if (baseHeld < baseSlots) {
    const missing = baseSlots - baseHeld;
    if (world.ap >= 2 && missing > 0) {
      return plan("survive", `大本营空 ${missing} 格，立刻充兵`, null, 0, true, ["infantry"]);
    }
    return plan("survive", "大本营空着且行动点不够，先攒点", null, 2, true, ["infantry"]);
  }

  // G2 防守：对方已经能在 12 秒内清掉我的大本营，而且真的已经压到附近（F14）。
  // 只按秒数判会误伤：空铁路是双方共有的，自己铺的进攻链也会让对手的估计时间一起变快。
  if (theirs.seconds < DEFEND_SECONDS && contactDistance(world) <= DEFEND_CONTACT) {
    const preferred: BuildChoice[] = ["barrier", "infantry", "fortress"];
    if (ownCounts.artillery < 2) preferred.push("artillery");
    return plan(
      "defend",
      `对方 ${theirs.seconds.toFixed(1)}s 就能打穿（${theirs.kind}），先挡`,
      theirs.anchor,
      4,
      theirs.seconds < 8,
      preferred,
    );
  }

  // G3 推进：我比对方快，或者已经压到门口
  if (mine.seconds <= PUSH_SECONDS || mine.seconds + 6 < theirs.seconds) {
    const preferred: BuildChoice[] = ["infantry", "railway"];
    if (ownCounts.artillery === 0) preferred.push("artillery");
    if (ownCounts.poison < 2) preferred.push("poison");
    return plan(
      "push",
      `我 ${mine.seconds.toFixed(1)}s 能打穿（${mine.kind}），对方要 ${Number.isFinite(theirs.seconds) ? theirs.seconds.toFixed(1) : "∞"}s`,
      mine.anchor,
      2,
      false,
      preferred,
    );
  }

  // G4 骚扰：正面太贵，但对方大本营还没封死，用工兵/步兵去换补给线
  const enemyRailNearMe = mine.strikes > 1 && mine.kind !== "bomb";
  if (enemyRailNearMe || score.material < -4) {
    return plan(
      "harass",
      "正面强攻太贵，先断对方补给、逼他回防",
      mine.anchor ?? theirs.anchor,
      1,
      false,
      ["infantry", "railway", "barrier"],
    );
  }

  // G5 巩固：先把步兵链铺出去（F5：铁路只是手段，步兵链才是本体），再补炮兵与发生器
  const preferred: BuildChoice[] = ["infantry", "railway"];
  if (ownCounts.artillery < 2) preferred.push("artillery");
  if (ownCounts.poison < 2) preferred.push("poison");
  if (ownCounts.fortress === 0) preferred.push("fortress");
  return plan(
    "consolidate",
    "双方都还打不穿，先把铁路与炮兵铺起来",
    mine.anchor,
    1,
    false,
    preferred,
  );
}

/** 这个建造选择在当前目标下的额外分（供组合搜索做静态排序） */
export function buildBias(plan: Plan, choice: BuildChoice): number {
  const index = plan.preferredBuilds.indexOf(choice);
  if (index < 0) return -6 - choice.length * 0.1;
  return 6 - index * 1.5;
}
