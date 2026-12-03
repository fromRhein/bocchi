/**
 * 即时制机器人：击杀时间（kill time）估计。
 *
 * 这局的胜负只看一件事：对手大本营步兵格上还有没有对手的步兵。所以「我还要多久能清空那几个格子」
 * 比子力更接近胜率。这里枚举四种终结手段，用「铺路 AP ÷ 每秒回点 + 固定延迟」估出各自的到达时间，
 * 取最快的那个。所有数字都是估计值，只用于排序与竞速比较，不参与合法性判断。
 *
 * 四种手段（规则依据见 rules.md）：
 *  - bomb      步兵爆炸：0 AP、无冷却、清自身 + 上下左右 4 格，所以能把守军连同邻格一起清掉；
 *  - artillery 炮兵：两侧各 3×3 火力区，命中掉 1 血，步兵 1 血必死；建成等 5 秒，之后每 5 秒一发；
 *  - gas       毒气：建成 3 秒后每 3 秒推进 1 格、最多 5 格，覆盖到步兵立刻清除；
 *  - fortress  要塞展开：清 8 邻，但要建成后再等 10 秒，最慢也最难挡。
 *
 * 已知的乐观/悲观偏差（别当成 bug）：
 *  - 假设铺路链条一路畅通：不考虑对手拆铁路、抢铁路、半路截杀；
 *  - 假设铺到目标格就能靠「铁路延伸」直接建步兵（规则允许，但要求有己方步兵站在自己铁路上）；
 *  - 不考虑对手在同一时间里反打（那是 portfolio 推演与 opponent 建模的活）；
 *  - 守军会重建：这里算的是「一次打穿」的时间下界。
 */
import { DIRECTION_DELTA } from "../../game/board";
import { artilleryZoneCells } from "../../game/effects";
import { MAX_GAS_CELLS } from "../../game/rules";
import type { Coord, Direction8, Orientation, Player } from "../../game/types";
import { GAS_INTERVAL } from "../engine";
import type { FieldSet } from "./influence";
import { cellCoord, cellIndex, insideWorld, type World } from "./world";

const BOMB_BUILD_AP = 2;
const ARTILLERY_BUILD_AP = 2;
const GAS_BUILD_AP = 2;
const FORTRESS_BUILD_AP = 3;
const FORTRESS_EXPAND_AP = 2;
const BOMB_BUILD_SEC = 1;
const ARTILLERY_BUILD_SEC = 1;
const GAS_BUILD_SEC = 1;
const FORTRESS_BUILD_SEC = 3;
const FORTRESS_EXPAND_SEC = 2;
const ARTILLERY_READY_SEC = 5;
const ARTILLERY_SHOT_SEC = 5;
const GAS_FIRST_SPREAD_SEC = GAS_INTERVAL / 1000;
const GAS_STEP_SEC = GAS_INTERVAL / 1000;
const FORTRESS_READY_SEC = 10;
/** 从「决定动手」到「第一枚棋子落地」的反应延迟 */
const REACTION_SEC = 0.5;
/** 炮兵/毒气的搜索半径：再远就没有意义了（铺路代价已经比别的手段慢） */
const STRIKE_RADIUS = 5;

const DIRECTIONS8: Direction8[] = [
  "up",
  "down",
  "left",
  "right",
  "upLeft",
  "upRight",
  "downLeft",
  "downRight",
];

/** 一套终结方案 */
export interface KillPlan {
  kind: "bomb" | "artillery" | "gas" | "fortress";
  /** 清空对手大本营步兵格预计还要多少秒；Infinity = 本局完全做不到 */
  seconds: number;
  /** 这套方案要花多少行动点（含铺路） */
  ap: number;
  /** 首个关键落点（炮兵/发生器/要塞的建造点，或步兵炸弹的落点） */
  anchor: Coord;
  /** 一次打击清掉几个守军格 */
  killsPerStrike: number;
  /** 需要几次打击 */
  strikes: number;
  /** 守军格总数 */
  defenders: number;
}

/** 对手阵营 */
export function opponentOf(player: Player): Player {
  return player === "red" ? "blue" : "red";
}

/** 某方大本营里还站着该方步兵的格子（就是胜负判定的那几个格子） */
export function defenderCells(world: World, defender: Player): number[] {
  const result: number[] = [];
  for (const index of world.baseInfantry[defender]) {
    const cell = world.cells[index];
    if (cell.owner !== defender) continue;
    if (cell.type === "infantry" || cell.type === "sapper") result.push(index);
  }
  return result;
}

/** 该格现在能不能落一颗进攻棋子：空、无毒气、铺得到 */
function strikeable(world: World, fields: FieldSet, index: number): boolean {
  const cell = world.cells[index];
  if (cell.gas) return false;
  if (cell.type !== null) return false;
  return Number.isFinite(fields.railCost[index]);
}

/** 一格周围半径内的全部格子 */
function aroundCells(world: World, targets: number[], radius: number): number[] {
  const seen = new Set<number>();
  for (const index of targets) {
    const base = cellCoord(world, index);
    for (let dr = -radius; dr <= radius; dr++) {
      for (let dc = -radius; dc <= radius; dc++) {
        const row = base.row + dr;
        const col = base.col + dc;
        if (!insideWorld(world, row, col)) continue;
        seen.add(cellIndex(world, row, col));
      }
    }
  }
  return [...seen];
}

/** 在 anchor 爆炸一次能清掉几个守军格 */
function bombKills(world: World, anchor: number, targets: Set<number>): number {
  let kills = targets.has(anchor) ? 1 : 0;
  for (const near of world.adj4[anchor]) if (targets.has(near)) kills += 1;
  return kills;
}

/**
 * 估出 attacker 打穿 defender 大本营最快还要多少秒。
 * fields 必须是 attacker 视角的场（railCost 用的是 attacker 的铺路代价）。
 */
export function bestKillPlan(world: World, fields: FieldSet, attacker: Player): KillPlan {
  const defender = opponentOf(attacker);
  const targets = defenderCells(world, defender);
  const apRate = Math.max(0.05, world.apRate);
  if (targets.length === 0) {
    return {
      kind: "bomb",
      seconds: 0,
      ap: 0,
      anchor: cellCoord(world, 0),
      killsPerStrike: 0,
      strikes: 0,
      defenders: 0,
    };
  }
  const targetSet = new Set(targets);
  let best: KillPlan | null = null;
  const offer = (plan: KillPlan): void => {
    if (best === null || plan.seconds < best.seconds) best = plan;
  };

  // 1) 步兵爆炸：站到守军格的正交邻格，一颗炸弹连自己带邻格一起清
  const bombAnchors = new Set<number>(targets);
  for (const index of targets) for (const near of world.adj4[index]) bombAnchors.add(near);
  for (const anchor of bombAnchors) {
    if (!strikeable(world, fields, anchor)) continue;
    const kills = bombKills(world, anchor, targetSet);
    if (kills === 0) continue;
    const strikes = Math.ceil(targets.length / kills);
    const ap = fields.railCost[anchor] + BOMB_BUILD_AP * strikes;
    const seconds = ap / apRate + BOMB_BUILD_SEC * strikes + REACTION_SEC;
    offer({
      kind: "bomb",
      seconds,
      ap,
      anchor: cellCoord(world, anchor),
      killsPerStrike: kills,
      strikes,
      defenders: targets.length,
    });
  }

  // 2) 炮兵 / 3) 毒气：都要先找一块能落脚的空地
  const wideAnchors = aroundCells(world, targets, STRIKE_RADIUS);
  for (const anchor of wideAnchors) {
    if (!strikeable(world, fields, anchor)) continue;
    const coord = cellCoord(world, anchor);

    for (const orientation of ["horizontal", "vertical"] as Orientation[]) {
      let kills = 0;
      for (const hit of artilleryZoneCells(world.board, coord, orientation)) {
        const hitIndex = cellIndex(world, hit.row, hit.col);
        if (hitIndex >= 0 && targetSet.has(hitIndex)) kills += 1;
      }
      if (kills === 0) continue;
      const strikes = Math.ceil(targets.length / kills);
      const ap = fields.railCost[anchor] + ARTILLERY_BUILD_AP;
      const seconds =
        ap / apRate +
        ARTILLERY_BUILD_SEC +
        ARTILLERY_READY_SEC +
        ARTILLERY_SHOT_SEC * (strikes - 1) +
        REACTION_SEC;
      offer({
        kind: "artillery",
        seconds,
        ap,
        anchor: coord,
        killsPerStrike: kills,
        strikes,
        defenders: targets.length,
      });
    }

    for (const facing of DIRECTIONS8) {
      const delta = DIRECTION_DELTA[facing];
      if (!delta) continue;
      let kills = 0;
      let furthest = 0;
      for (let step = 1; step <= MAX_GAS_CELLS; step++) {
        const row = coord.row + delta.dr * step;
        const col = coord.col + delta.dc * step;
        if (!insideWorld(world, row, col)) break;
        const index = cellIndex(world, row, col);
        if (targetSet.has(index)) {
          kills += 1;
          furthest = step;
        }
        if (world.cells[index].type === "fortress") break;
      }
      if (kills === 0) continue;
      const strikes = Math.ceil(targets.length / kills);
      const ap = fields.railCost[anchor] + GAS_BUILD_AP * strikes;
      const seconds =
        ap / apRate +
        GAS_BUILD_SEC * strikes +
        GAS_FIRST_SPREAD_SEC +
        GAS_STEP_SEC * (furthest - 1) +
        (strikes - 1) * GAS_STEP_SEC * 2 +
        REACTION_SEC;
      offer({
        kind: "gas",
        seconds,
        ap,
        anchor: coord,
        killsPerStrike: kills,
        strikes,
        defenders: targets.length,
      });
    }
  }

  // 4) 要塞展开：清 8 邻，最慢但最稳（一发能清掉整排守军）
  const fortAnchors = aroundCells(world, targets, 1);
  for (const anchor of fortAnchors) {
    if (!strikeable(world, fields, anchor)) continue;
    let kills = targetSet.has(anchor) ? 1 : 0;
    for (const near of world.adj8[anchor]) if (targetSet.has(near)) kills += 1;
    if (kills === 0) continue;
    const strikes = Math.ceil(targets.length / kills);
    const ap = fields.railCost[anchor] + FORTRESS_BUILD_AP + FORTRESS_EXPAND_AP;
    const single =
      ap / apRate +
      FORTRESS_BUILD_SEC +
      FORTRESS_READY_SEC +
      FORTRESS_EXPAND_SEC +
      REACTION_SEC;
    offer({
      kind: "fortress",
      // 第二个要塞要重头再来一遍，粗略按 20 秒叠加
      seconds: single + (strikes - 1) * (FORTRESS_BUILD_SEC + FORTRESS_READY_SEC + FORTRESS_EXPAND_SEC + 5),
      ap,
      anchor: cellCoord(world, anchor),
      killsPerStrike: kills,
      strikes,
      defenders: targets.length,
    });
  }

  if (best === null) {
    return {
      kind: "bomb",
      seconds: Number.POSITIVE_INFINITY,
      ap: Number.POSITIVE_INFINITY,
      anchor: cellCoord(world, targets[0]),
      killsPerStrike: 0,
      strikes: 0,
      defenders: targets.length,
    };
  }
  return best;
}

/** 只要秒数时的简写 */
export function killTime(world: World, fields: FieldSet, attacker: Player): number {
  return bestKillPlan(world, fields, attacker).seconds;
}

/** 还要几秒毒气才盖到这一格（相对当前时间；盖不到就是 Infinity） */
export function gasArrivalIn(world: World, fields: FieldSet, index: number): number {
  return (fields.gasArrival[index] - world.time) / 1000;
}
