/**
 * 即时制机器人：反射层。
 *
 * 反射层不搜索、只认眼前的事实，负责「等不起」的动作：大本营缺口、贴脸敌人、炮口上的肥肉、
 * 正被毒气逼近的炮兵、能一发清场的要塞展开、值得拆的敌铁路、更好的毒气方向。
 *
 * 设计约束：
 *  - 只从 enumerateActions 的结果里挑动作，所以挑出来的动作一定合法，不会触发引擎的 invalid 音效；
 *  - 每帧最多 maxActions（默认 2）个动作，且总耗点不超过当前行动点（可以给战略层留预留点）；
 *  - 绝不炸掉自己最后一个大本营步兵：那等于直接判负（胜负看大本营步兵格是否被清空）。
 */
import { DIRECTION_DELTA } from "../../game/board";
import { MAX_GAS_CELLS } from "../../game/rules";
import type { Coord, Direction8, Piece, PieceType, Player } from "../../game/types";
import { apOf, type InstantState } from "../engine";
import type { FieldSet } from "./influence";
import { gasArrivalIn } from "./killTime";
import { actionCost, actionKey, applyAction, enumerateActions, type BotAction } from "./legal";
import { cellCoord, cellIndex, chebyshev, type World } from "./world";

/** 各兵种的「重要性」：开炮、拆东西、毒气转向都按这个换算收益 */
const VALUE: Record<PieceType, number> = {
  infantry: 8,
  sapper: 30,
  barrier: 0.5,
  fortress: 6,
  artillery: 40,
  poison: 35,
};
/** 大本营步兵格上的一颗步兵，价值远高于普通步兵 */
const BASE_INFANTRY_VALUE = 100;
/** 开炮的最低目标价值（打屏障、打要塞不划算） */
const FIRE_MIN_VALUE = 8;
/** 毒气 3 秒内要盖到自己头上，就该跑了 */
const GAS_EVACUATE_SEC = 3;
/** 要塞展开至少要清掉这么多敌方价值才不亏（展开会连自己人一起清） */
const EXPAND_MIN_ENEMY = 12;

type BuildAction = Extract<BotAction, { kind: "build" }>;
type BombAction = Extract<BotAction, { kind: "bomb" }>;
type FireAction = Extract<BotAction, { kind: "fire" }>;
type MoveAction = Extract<BotAction, { kind: "move" }>;
type ExpandAction = Extract<BotAction, { kind: "expand" }>;
type DemolishAction = Extract<BotAction, { kind: "demolish" }>;
type TurnGasAction = Extract<BotAction, { kind: "turnGas" }>;

/** 找该格上的棋子（World 快照不保存 Piece 引用，这里按 index 反查） */
function pieceAt(world: World, index: number): Piece | null {
  for (const unit of world.pieces) if (unit.index === index) return unit.piece;
  return null;
}

export interface ReflexContext {
  fields: FieldSet;
  /** 给战略层留的行动点 */
  apReserve?: number;
  /** 每帧最多几个动作 */
  maxActions?: number;
}

export interface ReflexDecision {
  actions: BotAction[];
  /** 与 actions 一一对应的中文原因（日志、调试面板用） */
  reasons: string[];
}

function indexOf(world: World, coord: Coord): number {
  return cellIndex(world, coord.row, coord.col);
}

function isInfantryLike(type: PieceType | null): boolean {
  return type === "infantry" || type === "sapper";
}

function isBaseInfantryCell(world: World, player: Player, index: number): boolean {
  return world.baseInfantry[player].includes(index);
}

/** 这颗棋子是不是我方最后的大本营步兵（再炸就没了，炸它等于判负） */
/** 这一炸之后我方大本营还剩几个步兵（爆炸会清掉自身与上下左右四格，所以要按爆炸范围算，不能只看「还剩几个」） */
export function baseInfantryAfterBomb(world: World, index: number): number {
  const blasts = new Set<number>([index, ...world.adj4[index]]);
  return world.baseInfantry[world.me].filter((cellIndex) => {
    const cell = world.cells[cellIndex];
    if (cell.owner !== world.me || !isInfantryLike(cell.type)) return false;
    return !blasts.has(cellIndex);
  }).length;
}

function isLastBaseInfantry(world: World, index: number): boolean {
  if (!isBaseInfantryCell(world, world.me, index)) return false;
  const cell = world.cells[index];
  if (cell.owner !== world.me || !isInfantryLike(cell.type)) return false;
  return baseInfantryAfterBomb(world, index) === 0;
}

/** 以 index 为中心爆炸，能拿到的敌方价值与顺手损失的己方价值 */
function bombNet(world: World, index: number): { enemy: number; own: number } {
  let enemy = 0;
  let own = 0;
  for (const near of world.adj4[index]) {
    const cell = world.cells[near];
    if (cell.owner === null || cell.type === null) continue;
    if (cell.owner === world.me) {
      own += VALUE[cell.type];
    } else {
      enemy += VALUE[cell.type] + (isBaseInfantryCell(world, world.foe, near) ? BASE_INFANTRY_VALUE : 0);
    }
  }
  return { enemy, own };
}

/** 该格上的棋子值多少（机器人视角：敌人的价值，自己人算 0） */
function targetValue(world: World, index: number): number {
  const cell = world.cells[index];
  if (cell.owner === null || cell.type === null) return 0;
  if (cell.owner === world.me) return 0;
  if (isBaseInfantryCell(world, world.foe, index) && isInfantryLike(cell.type)) {
    return BASE_INFANTRY_VALUE;
  }
  return VALUE[cell.type];
}

/** 规则 R1：大本营缺人就立刻补回来（补在缺口那格最好，其次是它旁边） */
function ruleRefillBase(world: World, builds: BuildAction[]): BotAction | null {
  const me = world.me;
  const missing = world.baseInfantry[me].filter((index) => world.cells[index].owner !== me);
  if (missing.length === 0) return null;
  let best: BotAction | null = null;
  let bestScore = 0;
  for (const build of builds) {
    if (build.choice !== "infantry") continue;
    const index = indexOf(world, build.coord);
    let score = missing.includes(index) ? 10 : 0;
    for (const near of world.adj8[index]) if (missing.includes(near)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = build;
    }
  }
  return best;
}

/** 规则 R2：敌方步兵贴到我方单位身边，就用一颗步兵炸掉它 */
function rulePunishAdjacent(world: World, bombs: BombAction[]): BotAction | null {
  let best: BotAction | null = null;
  let bestNet = 0;
  for (const bomb of bombs) {
    const index = indexOf(world, bomb.coord);
    if (isLastBaseInfantry(world, index)) continue;
    const { enemy, own } = bombNet(world, index);
    if (enemy < FIRE_MIN_VALUE) continue;
    const net = enemy - own;
    if (net > bestNet) {
      bestNet = net;
      best = bomb;
    }
  }
  return best;
}

/** 规则 R3：炮兵按目标价值开炮（大本营步兵最优先） */
function ruleFire(world: World, fires: FireAction[]): BotAction | null {
  let best: BotAction | null = null;
  let bestValue = FIRE_MIN_VALUE - 0.001;
  for (const fire of fires) {
    const value = targetValue(world, indexOf(world, fire.target));
    if (value > bestValue) {
      bestValue = value;
      best = fire;
    }
  }
  return best;
}

/** 规则 R4：炮兵/发生器正被毒气逼近就沿铁路跑掉 */
function ruleEvacuateArtillery(
  world: World,
  moves: MoveAction[],
  fields: FieldSet,
): BotAction | null {
  const inDanger = new Set<number>();
  for (const unit of world.pieces) {
    if (unit.owner !== world.me) continue;
    if (unit.piece.type !== "artillery" && unit.piece.type !== "poison") continue;
    if (!Number.isFinite(fields.gasArrival[unit.index])) continue;
    if (gasArrivalIn(world, fields, unit.index) > GAS_EVACUATE_SEC) continue;
    inDanger.add(unit.index);
  }
  if (inDanger.size === 0) return null;
  let best: BotAction | null = null;
  let bestArrival = Number.NEGATIVE_INFINITY;
  for (const move of moves) {
    if (!inDanger.has(indexOf(world, move.coord))) continue;
    const arrival = fields.gasArrival[indexOf(world, move.to)];
    if (arrival > bestArrival) {
      bestArrival = arrival;
      best = move;
    }
  }
  return best;
}

/** 规则 R5：要塞展开能清掉一片敌人就展开（但不能顺手清掉最后的大本营步兵） */
function ruleExpandFortress(world: World, expands: ExpandAction[]): BotAction | null {
  let best: BotAction | null = null;
  let bestEnemy = EXPAND_MIN_ENEMY - 0.001;
  for (const expand of expands) {
    const index = indexOf(world, expand.coord);
    let enemy = 0;
    let own = 0;
    let fatal = false;
    for (const near of world.adj8[index]) {
      const cell = world.cells[near];
      if (cell.owner === null || cell.type === null) continue;
      if (cell.owner === world.me) {
        if (isLastBaseInfantry(world, near)) fatal = true;
        own += VALUE[cell.type];
      } else {
        enemy += VALUE[cell.type] + (isBaseInfantryCell(world, cell.owner, near) ? BASE_INFANTRY_VALUE : 0);
      }
    }
    if (fatal) continue;
    if (enemy > bestEnemy && enemy > own) {
      bestEnemy = enemy;
      best = expand;
    }
  }
  return best;
}

/** 拆这一格值多少：敌铁路贴着我方大本营最值钱，其次是挡在我推进路线上的屏障 */
function railCutScore(world: World, target: number): number {
  const cell = world.cells[target];
  const coord = cellCoord(world, target);
  let score = 0;
  if (cell.railway && cell.owner === world.foe) {
    for (const base of world.baseInfantry[world.me]) {
      const distance = chebyshev(cellCoord(world, base), coord);
      if (distance <= 2) score = Math.max(score, 40);
      else if (distance <= 4) score = Math.max(score, 15);
    }
  }
  if (cell.type === "barrier") {
    for (const base of world.baseInfantry[world.foe]) {
      if (chebyshev(cellCoord(world, base), coord) <= 3) score = Math.max(score, 18);
    }
  }
  return score;
}

/** 规则 R6：工兵拆掉对手贴近我方大本营的铁路，或挡在推进路线上的屏障 */
function ruleDemolish(world: World, demolishes: DemolishAction[]): BotAction | null {
  let best: BotAction | null = null;
  let bestScore = 14.999;
  for (const demolish of demolishes) {
    const score = railCutScore(world, indexOf(world, demolish.target));
    if (score > bestScore) {
      bestScore = score;
      best = demolish;
    }
  }
  return best;
}

/** 一条毒气射线沿线的净价值（敌方正、己方负） */
function gasLineScore(world: World, coord: Coord, facing: Direction8): number {
  const delta = DIRECTION_DELTA[facing];
  if (!delta) return Number.NEGATIVE_INFINITY;
  let score = 0;
  for (let step = 1; step <= MAX_GAS_CELLS; step++) {
    const index = cellIndex(world, coord.row + delta.dr * step, coord.col + delta.dc * step);
    if (index < 0) break;
    const cell = world.cells[index];
    if (cell.owner === null || cell.type === null) continue;
    const base = isBaseInfantryCell(world, cell.owner, index) && isInfantryLike(cell.type);
    if (cell.owner === world.me) {
      score -= VALUE[cell.type] * 1.2 + (base ? BASE_INFANTRY_VALUE : 0);
    } else {
      score += VALUE[cell.type] + (base ? BASE_INFANTRY_VALUE : 0);
    }
    if (cell.type === "fortress") break;
  }
  return score;
}

/** 规则 R7：毒气发生器被挡住时，挑一条更值钱的方向 */
function ruleTurnGas(world: World, turns: TurnGasAction[]): BotAction | null {
  let best: BotAction | null = null;
  let bestGain = 19.999;
  for (const turn of turns) {
    const index = indexOf(world, turn.coord);
    const piece = pieceAt(world, index);
    if (!piece || !piece.facing) continue;
    const current = gasLineScore(world, cellCoord(world, index), piece.facing);
    const gain = gasLineScore(world, turn.coord, turn.facing) - current;
    if (gain > bestGain) {
      bestGain = gain;
      best = turn;
    }
  }
  return best;
}

/** 反射层入口：按优先级挑出本帧要执行的动作 */
export function reflexActions(state: InstantState, world: World, ctx: ReflexContext): ReflexDecision {
  const maxActions = ctx.maxActions ?? 2;
  const decision: ReflexDecision = { actions: [], reasons: [] };
  if (world.paused) return decision;

  const legal = enumerateActions(state, world);
  const builds: BuildAction[] = [];
  const bombs: BombAction[] = [];
  const fires: FireAction[] = [];
  const moves: MoveAction[] = [];
  const expands: ExpandAction[] = [];
  const demolishes: DemolishAction[] = [];
  const turnsGas: TurnGasAction[] = [];
  for (const action of legal) {
    if (action.kind === "build") builds.push(action);
    else if (action.kind === "bomb") bombs.push(action);
    else if (action.kind === "fire") fires.push(action);
    else if (action.kind === "move") moves.push(action);
    else if (action.kind === "expand") expands.push(action);
    else if (action.kind === "demolish") demolishes.push(action);
    else if (action.kind === "turnGas") turnsGas.push(action);
  }

  let budget = Math.max(0, world.ap - (ctx.apReserve ?? 0));
  const seen = new Set<string>();
  const take = (action: BotAction | null, reason: string): void => {
    if (!action || decision.actions.length >= maxActions) return;
    const key = actionKey(action);
    if (seen.has(key)) return;
    const cost = actionCost(action);
    if (cost > budget) return;
    budget -= cost;
    seen.add(key);
    decision.actions.push(action);
    decision.reasons.push(reason);
  };

  take(ruleRefillBase(world, builds), "大本营缺兵，补建步兵");
  take(rulePunishAdjacent(world, bombs), "敌步兵贴身，直接引爆");
  take(ruleExpandFortress(world, expands), "要塞展开能清掉一片敌人");
  take(ruleFire(world, fires), "炮兵轰击高价值目标");
  take(ruleEvacuateArtillery(world, moves, ctx.fields), "炮兵/发生器被毒气逼近，撤离");
  take(ruleTurnGas(world, turnsGas), "毒气转向更值钱的方向");
  take(ruleDemolish(world, demolishes), "工兵拆掉关键铁路或屏障");

  return decision;
}

/**
 * 把动作交给引擎执行。行动点以 state 为准（world 快照可能已经过期），
 * 执行完把提示文字还原，避免机器人的动作覆盖玩家看到的提示。
 */
export function runActions(state: InstantState, world: World, actions: BotAction[]): BotAction[] {
  const me = world.me;
  const applied: BotAction[] = [];
  const previousMessage = state.message;
  const previousMessageOwner = state.messageOwner;
  for (const action of actions) {
    if (actionCost(action) > apOf(state, me)) break;
    if (!applyAction(state, world, action).ok) continue;
    applied.push(action);
  }
  state.message = previousMessage;
  state.messageOwner = previousMessageOwner;
  return applied;
}
