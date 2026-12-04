/**
 * 即时制机器人：组合搜索（Portfolio Greedy Search 思路的实时版）。
 *
 * 传统博弈树在即时制里没法展开：双方同时行动、动作有持续时间、分支巨大。
 * 可用的做法是把「策略」压成少量脚本候选，用前向模型推演一小段时间再打分：
 *  1. 用合法动作集 × 战略意图做静态筛选，留下最像样的十几个候选；
 *  2. 每个候选在模拟器里执行，然后双方按脚本继续打 4 秒；
 *  3. 用评估函数（击杀时间竞速）打分，取最高分的那个动作；
 *  4. 全程受硬预算限制（默认 6ms），超预算就用已算出的最好结果。
 *
 * 这样每帧的决策代价是可控的，而且不需要预训练。
 */
import { DIRECTION_DELTA } from "../../game/board";
import type { BuildChoice, Coord, Direction8 } from "../../game/types";
import { computeFieldPair, type FieldSet } from "./influence";
import { computeRoute, railDistance, type Route } from "./route";
import { actionCost, actionKey, describeAction, enumerateActions, type BotAction } from "./legal";
import { scriptedAction } from "./opponent";
import { baseInfantryAfterBomb } from "./reflex";
import { buildBias, makePlan, type Plan } from "./planner";
import { applySimAction, createSim, tickSim } from "./simulate";
import { readWorld, type World } from "./world";
import type { InstantState } from "../engine";

export interface SearchOptions {
  /** 每帧最多花多少毫秒（默认 6） */
  budgetMs?: number;
  /** 静态筛选后最多推演多少个候选（默认 8） */
  candidates?: number;
  /** 推演时长（默认 2000ms） */
  horizonMs?: number;
  /** 推演步长（默认 500ms） */
  stepMs?: number;
  /** 本次思考开始的时刻（performance.now()）：预算算的是「整帧」而不只是本函数 */
  startAt?: number;
  /** 已经连续「存点」了几次（F17：连续存点太多就强制推进，避免无限等待） */
  holdStreak?: number;
  /** 复用调用方已算好的世界快照 / 影响力场 / 战略计划，省掉一次重算 */
  world?: World;
  fields?: { mine: FieldSet; theirs: FieldSet };
  plan?: Plan;
}

export interface CandidateReport {
  action: BotAction;
  label: string;
  cost: number;
  staticScore: number;
  /** 推演得分；未轮到就推演时为 null */
  playoutScore: number | null;
}

export interface SearchResult {
  action: BotAction | null;
  reason: string;
  plan: Plan;
  score: number;
  /** 「我方不动」基准推演的得分：候选必须超过它才有出手的意义 */
  waitScore: number;
  evaluated: number;
  elapsedMs: number;
  candidates: CandidateReport[];
}

const DEFAULTS = { budgetMs: 6, candidates: 8, horizonMs: 2000, stepMs: 500 };

/** 候选必须比「存点等待」高出这么多才值得出手（F2） */
const SAVE_MARGIN = 0.8;
/** 连续存点这么多次之后不再等（F17：对手铺的铁路是双方共有，等待分会被自己的推演对手越推越高，形成假象） */
const HOLD_LIMIT = 8;
/** 一次清掉一个敌大本营步兵格的静态分（F7 终结子） */
const SWEEP_CELL = 55;
/** 一次清空敌方全部大本营步兵格 = 赢棋动作的额外分（F7） */
const SWEEP_WIN = 400;
/** 爆炸至少要换到这么多敌方价值才值得（F12：0 AP 不等于免费，自己那颗也一起没了） */
const BOMB_MIN_GAIN = 8;

/** 推演末局打分用的子力权重，与 evaluate.ts 的 MATERIAL 保持一致 */
const MATERIAL: Record<string, number> = {
  infantry: 2,
  sapper: 3.5,
  barrier: 0.25,
  fortress: 3.5,
  artillery: 4.5,
  poison: 3,
};

/** 单个动作的静态分：先按战略意图排序，别让推演机会浪费在明显的烂棋上 */
export function staticScore(
  action: BotAction,
  world: World,
  fields: FieldSet,
  plan: Plan,
  route: Route | null = null,
): number {
  // F7：能清掉敌大本营步兵格的动作单独付钱，清空即赢棋
  const sweep = sweepScore(action, world);
  switch (action.kind) {
    case "build": {
      const bias = buildBias(plan, action.choice);
      const cost = actionCost(action);
      const pressure = focusPressure(world, fields, action.coord);
      // 离主攻方向越近越好；铁路是手段，权重低一点
      const weight = action.choice === "railway" ? 0.5 : 1;
      // F9：铁路高速路算出来的「这一帧该铺哪一格」直接给大额分，
      // 否则铺路在 2 秒推演里永远看不出收益（铺一格不会立刻改变末局）
      const onRoute = route === null ? 0 : routeBonus(action.coord, route);
      return bias - cost * 0.4 + pressure * weight + sweep + onRoute;
    }
    case "fire": {
      const target = world.cells.find(
        (cell) => cell.row === action.target.row && cell.col === action.target.col,
      );
      if (!target || target.owner === null || target.type === null) return 0;
      const base = target.type === "infantry" && isBaseCell(world, action.target) ? 100 : pieceValue(target.type);
      return 8 + base * 0.5 + sweep;
    }
    case "bomb": {
      // 炸完自己大本营就空了 —— 这不是候选，是自杀
      const index = cellIndexOf(world, action.coord);
      if (index >= 0 && baseInfantryAfterBomb(world, index) === 0) return Number.NEGATIVE_INFINITY;
      // F12：爆炸的真正代价是「自己这一颗也没了」，只有换到足够敌方价值才算候选
      const gain = bombGain(world, index);
      if (gain < BOMB_MIN_GAIN) return Number.NEGATIVE_INFINITY;
      return 6 + gain * 0.4 + focusPressure(world, fields, action.coord) * 0.5 + sweep;
    }
    case "move": {
      const base =
        2 + focusPressure(world, fields, action.to) - focusPressure(world, fields, action.coord);
      // F9：沿高速路朝 anchor 前出，每缩短一格 +6（上限 18）；铁路移动不耗 AP，是唯一的前出手段
      if (route === null) return base;
      const gain =
        railDistance({ row: action.coord.row, col: action.coord.col }, route.anchor) -
        railDistance({ row: action.to.row, col: action.to.col }, route.anchor);
      return base + Math.min(18, Math.max(0, gain) * 6);
    }
    case "expand": {
      return 4 + sweep;
    }
    case "demolish": {
      return 3;
    }
    case "turnGas":
    case "turnArtillery": {
      return 1;
    }
    case "upgrade": {
      return plan.goal === "harass" ? 5 : 1.5;
    }
  }
}

function pieceValue(type: string): number {
  if (type === "artillery") return 40;
  if (type === "poison") return 35;
  if (type === "sapper") return 30;
  if (type === "infantry") return 8;
  if (type === "fortress") return 6;
  return 0.5;
}

function isBaseCell(world: World, coord: { row: number; col: number }): boolean {
  for (const index of [...world.baseInfantry.red, ...world.baseInfantry.blue]) {
    const cell = world.cells[index];
    if (cell.row === coord.row && cell.col === coord.col) return true;
  }
  return false;
}

function cellIndexOf(world: World, coord: { row: number; col: number }): number {
  return world.cells.findIndex((cell) => cell.row === coord.row && cell.col === coord.col);
}

/**
 * 该格离敌方大本营有多近（F4）：按切比雪夫距离衰减。
 * 旧实现用 railCost 的倒数，全盘几乎同分，于是「铺在自家角落」与「铺在对方门口」等价。
 */
function bombGain(world: World, index: number): number {
  if (index < 0) return 0;
  let gain = 0;
  for (const near of world.adj4[index]) {
    const cell = world.cells[near];
    if (cell.owner === null || cell.type === null) continue;
    if (cell.owner === world.me) {
      gain -= MATERIAL[cell.type] ?? 0;
      continue;
    }
    const base =
      world.baseInfantry[world.foe].includes(near) &&
      (cell.type === "infantry" || cell.type === "sapper")
        ? 100
        : 0;
    gain += (MATERIAL[cell.type] ?? 0) + base;
  }
  return gain;
}

function focusPressure(world: World, fields: FieldSet, coord: { row: number; col: number }): number {
  const index = cellIndexOf(world, coord);
  if (index < 0) return 0;
  // 已有铁路网络之外的可建格给一点折扣，但不至于让远端彻底出局
  const reachable = Number.isFinite(fields.railCost[index]) ? 1 : 0.4;
  const center = baseCenterOf(world, world.foe);
  const distance = Math.max(Math.abs(center.row - coord.row), Math.abs(center.col - coord.col));
  return (reachable * 4) / (1 + 0.35 * distance);
}

/** 某方大本营中心点（小数坐标，只用于距离比较） */
function baseCenterOf(world: World, player: World["me"]): { row: number; col: number } {
  const cells = baseCells(world.rows, world.cols, player);
  let row = 0;
  let col = 0;
  for (const coord of cells) {
    row += coord.row;
    col += coord.col;
  }
  return { row: row / cells.length, col: col / cells.length };
}

/** 棋盘上的格子（越界或未快照时返回 null） */
function cellAt(world: World, coord: Coord) {
  if (coord.row < 1 || coord.row > world.rows) return null;
  if (coord.col < 1 || coord.col > world.cols) return null;
  const index = (coord.row - 1) * world.cols + (coord.col - 1);
  return world.cells[index] ?? null;
}

/** 敌方大本营里还有己方步兵系的格子（这些格全空就分胜负） */
function enemyBaseHeld(world: World): Coord[] {
  const result: Coord[] = [];
  for (const coord of baseCells(world.rows, world.cols, world.foe)) {
    const cell = cellAt(world, coord);
    if (cell === null) continue;
    if (cell.owner !== world.foe) continue;
    if (cell.type !== "infantry" && cell.type !== "sapper") continue;
    result.push(coord);
  }
  return result;
}

/** 相邻四格（步兵爆炸的杀伤范围 = 自身 + 这四格） */
function neighbors4(coord: Coord): Coord[] {
  return [
    { row: coord.row - 1, col: coord.col },
    { row: coord.row + 1, col: coord.col },
    { row: coord.row, col: coord.col - 1 },
    { row: coord.row, col: coord.col + 1 },
  ];
}

/** 相邻八格（要塞展开的清场范围） */
function neighbors8(coord: Coord): Coord[] {
  const result: Coord[] = [];
  for (const delta of Object.values(DIRECTION_DELTA)) {
    result.push({ row: coord.row + delta.dr, col: coord.col + delta.dc });
  }
  return result;
}

/** 炮兵从 from 朝 target 开火时的 3 宽 x 3 深火力区 */
function fireZoneCells(from: Coord, facing: Direction8): Coord[] {
  const result: Coord[] = [];
  const horizontal = facing === "left" || facing === "right";
  const vertical = facing === "up" || facing === "down";
  if (!horizontal && !vertical) {
    // 斜向不是合法开炮方向，退化成 3x3 区域；宁多算不漏算
    const delta = DIRECTION_DELTA[facing];
    const row = from.row + delta.dr;
    const col = from.col + delta.dc;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) result.push({ row: row + dr, col: col + dc });
    return result;
  }
  const sign = horizontal ? (facing === "right" ? 1 : -1) : facing === "down" ? 1 : -1;
  for (let step = 1; step <= 3; step++) {
    for (let width = -1; width <= 1; width++) {
      result.push(
        horizontal
          ? { row: from.row + width, col: from.col + step * sign }
          : { row: from.row + step * sign, col: from.col + width },
      );
    }
  }
  return result;
}

/** 该动作能覆盖到的格子（用于 F7 终结子判定） */
function coveredCells(action: BotAction): Coord[] {
  switch (action.kind) {
    case "bomb":
      return [action.coord, ...neighbors4(action.coord)];
    case "expand":
      return neighbors8(action.coord);
    case "fire":
      return fireZoneCells(action.coord, firingFacing(action.coord, action.target));
    case "build": {
      if (action.choice === "fortress") return neighbors8(action.coord);
      if (action.choice === "artillery") return fireZoneCells(action.coord, action.facing);
      if (action.choice === "poison") {
        const delta = DIRECTION_DELTA[action.facing];
        const path: Coord[] = [];
        for (let step = 1; step <= 5; step++) path.push({ row: action.coord.row + delta.dr * step, col: action.coord.col + delta.dc * step });
        return path;
      }
      return [];
    }
    default:
      return [];
  }
}

/** 炮兵开火方向（由 from 指向 target 的正交方向） */
function firingFacing(from: Coord, target: Coord): Direction8 {
  if (target.col > from.col) return "right";
  if (target.col < from.col) return "left";
  return target.row >= from.row ? "down" : "up";
}

/** F7：该动作会清掉几个敌大本营步兵格；清空即赢棋，给大额奖励 */
function sweepScore(action: BotAction, world: World): number {
  const held = enemyBaseHeld(world);
  if (held.length === 0) return 0;
  const keys = new Set(coveredCells(action).map((coord) => coord.row + "," + coord.col));
  let hits = 0;
  for (const coord of held) if (keys.has(coord.row + "," + coord.col)) hits++;
  if (hits === 0) return 0;
  return hits * SWEEP_CELL + (hits === held.length ? SWEEP_WIN : 0);
}

/** F18：铁路双方共有，只铺路线末端、攒够 3 点、快到终点且附近有己方单位时才值得铺 */
function railAllowed(action: BotAction, world: World, route: Route | null): boolean {
  if (action.kind !== "build" || action.choice !== "railway") return false;
  if (route === null || route.nextRail === null) return false;
  const next = route.nextRail;
  if (action.coord.row !== next.row || action.coord.col !== next.col) return false;
  if (world.ap + 1e-9 < 3) return false;
  if (route.remaining > 6) return false;
  return world.pieces.some(
    (unit) =>
      unit.owner === world.me &&
      (unit.piece.type === "infantry" ||
        unit.piece.type === "sapper" ||
        unit.piece.type === "artillery") &&
      railDistance(unit.coord, next) <= 3,
  );
}

/** 按种类截断候选，避免「一百格铁路」把推演预算吃光 */
function prune(
  actions: BotAction[],
  world: World,
  fields: FieldSet,
  plan: Plan,
  route: Route | null,
): BotAction[] {
  const builds: BotAction[] = [];
  const rest: BotAction[] = [];
  for (const action of actions) {
    if (action.kind !== "build") {
      rest.push(action);
      continue;
    }
    // F18：铁路必须先通过路线/点数/附近单位门槛，否则机器人会把点数都铺成给对手用的路
    if (action.choice === "railway" && !railAllowed(action, world, route)) continue;
    builds.push(action);
  }
  const seen = new Set<string>();
  const keptBuilds: BotAction[] = [];
  const perChoice = new Map<BuildChoice, number>();
  const sorted = builds
    .map((action) => ({ action, score: staticScore(action, world, fields, plan, route) }))
    .sort((a, b) => b.score - a.score);
  for (const item of sorted) {
    if (item.action.kind !== "build") continue;
    const used = perChoice.get(item.action.choice) ?? 0;
    if (used >= 3) continue;
    const key = actionKey(item.action);
    if (seen.has(key)) continue;
    seen.add(key);
    perChoice.set(item.action.choice, used + 1);
    keptBuilds.push(item.action);
  }
  const moves = rest.filter((action) => action.kind === "move").slice(0, 4);
  const others = rest.filter((action) => action.kind !== "move");
  return [...others, ...moves, ...keptBuilds];
}

/** F9：该格在铁路高速路上的价值（树梢 30 分，链上其它格子 8 分） */
function routeBonus(coord: { row: number; col: number }, route: Route): number {
  if (route.nextRail !== null && route.nextRail.row === coord.row && route.nextRail.col === coord.col) {
    return 12;
  }
  for (const cell of route.path) {
    if (cell.row === coord.row && cell.col === coord.col) return 3;
  }
  return 0;
}

/** 某方大本营的步兵格坐标（与大本营 4 格里的两端屏障同源） */
export function baseCells(rows: number, cols: number, player: World["me"]): { row: number; col: number }[] {
  const span = Math.min(4, Math.max(3, Math.floor(rows / 2)));
  const col = player === "red" ? 1 : cols;
  const start = player === "red" ? 2 : rows - span + 2;
  const cells: { row: number; col: number }[] = [];
  for (let index = 0; index < span - 2; index++) cells.push({ row: start + index, col });
  return cells;
}

function holdsBase(
  sim: ReturnType<typeof createSim>,
  cells: { row: number; col: number }[],
  owner: World["me"],
): number {
  let held = 0;
  for (const coord of cells) {
    const piece = sim.board[coord.row - 1]?.[coord.col - 1]?.piece ?? null;
    if (piece !== null && piece.owner === owner && (piece.type === "infantry" || piece.type === "sapper")) {
      held++;
    }
  }
  return held;
}

/**
 * 推演末局的快速打分。
 * 完整 evaluate 要重算影响力场与双方击杀计划（约 1ms），放在每个候选里太贵；
 * 这里只扫一遍棋盘：子力差 + 双方大本营的地面控制 + 我贴到对方大本营的程度。
 */
function quickScore(
  sim: ReturnType<typeof createSim>,
  me: World["me"],
  foe: World["foe"],
  myBase: { row: number; col: number }[],
  foeBase: { row: number; col: number }[],
): number {
  if (sim.winner === me) return 1e6;
  if (sim.winner !== null) return -1e6;
  let score = 0;
  let siege = 0;
  let reach = Number.POSITIVE_INFINITY;
  let minRailDist = Number.POSITIVE_INFINITY;
  for (let row = 1; row <= sim.rows; row++) {
    const line = sim.board[row - 1];
    if (!line) continue;
    for (let col = 1; col <= sim.cols; col++) {
      const cell = line[col - 1];
      if (!cell) continue;
      // F9 铁路推进：己方（或双方共有的空）铁路里离敌大本营最近的一格，是整条进攻链的进度条
      if (cell.railway && (cell.piece === null || cell.piece.owner === me)) {
        for (const base of foeBase) {
          const distance = Math.max(Math.abs(base.row - row), Math.abs(base.col - col));
          if (distance < minRailDist) minRailDist = distance;
        }
      }
      const piece = cell.piece ?? null;
      if (piece === null || piece.owner === null) continue;
      score += piece.owner === me ? MATERIAL[piece.type] ?? 0 : -(MATERIAL[piece.type] ?? 0);
      if (piece.owner === me && (piece.type === "infantry" || piece.type === "sapper")) {
        for (const base of foeBase) {
          const distance = Math.max(Math.abs(base.row - row), Math.abs(base.col - col));
          siege += 1 / (1 + distance);
          if (distance < reach) reach = distance;
        }
      }
    }
  }
  score += (foeBase.length - holdsBase(sim, foeBase, foe)) * 8;
  score -= (myBase.length - holdsBase(sim, myBase, me)) * 8;
  // F3 推进项：把前沿压向对方大本营是唯一胜利路径，按推进格数直接付钱
  const anchorMe = myBase[0];
  const anchorFoe = foeBase[0];
  const startDistance = Math.max(Math.abs(anchorMe.row - anchorFoe.row), Math.abs(anchorMe.col - anchorFoe.col));
  const advance = Number.isFinite(reach) ? Math.max(0, startDistance - reach) : 0;
  score += 2.0 * Math.min(advance, 8);
  // F9 铁路推进项：铁路链每向对方推近一格，末局分 +2.5，足以压过 SAVE_MARGIN(0.8)
  if (Number.isFinite(minRailDist)) {
    score += 2.5 * Math.min(12, Math.max(0, startDistance - minRailDist));
  }
  // F1 行动点：攒点本身有价值，否则「存着」与「随手花掉」同分
  score += 0.6 * (Math.min(sim.ap[me], 6) - Math.min(sim.ap[foe], 6));
  return score + Math.min(siege, 12) * 0.8;
}

/** 推演：从当前模拟状态出发，双方按脚本打完 horizon，再评估末局 */
function playout(
  sim: ReturnType<typeof createSim>,
  me: World["me"],
  foe: World["foe"],
  plan: Plan,
  horizonMs: number,
  stepMs: number,
  deadline: () => boolean,
  myBase: { row: number; col: number }[],
  foeBase: { row: number; col: number }[],
  /** false = 我方什么都不做（F2 的「存点」基准线） */
  meActs = true,
): number {
  let elapsed = 0;
  while (sim.winner === null && elapsed < horizonMs) {
    const step = Math.min(stepMs, horizonMs - elapsed);
    tickSim(sim, step);
    elapsed += step;
    if (sim.winner !== null) break;
    if (meActs) {
      const mine = scriptedAction(sim, me, plan.focus);
      if (mine) applySimAction(sim, me, mine);
    }
    const theirs = scriptedAction(sim, foe, baseOf(sim, me));
    if (theirs) applySimAction(sim, foe, theirs);
    // 硬预算：一步一查，超时就把已经走到的局面拿去打分
    if (deadline()) break;
  }
  return quickScore(sim, me, foe, myBase, foeBase);
}

/** 对方大本营附近的落点：对手会往这里推 */
function baseOf(sim: ReturnType<typeof createSim>, me: World["me"]) {
  const foe = me === "red" ? "blue" : "red";
  const span = Math.min(4, Math.max(3, Math.floor(sim.rows / 2)));
  const col = foe === "red" ? 1 : sim.cols;
  const startRow = foe === "red" ? 1 : sim.rows - span + 1;
  return { row: startRow + 1, col };
}

/** 主入口：选一个动作 */
export function searchAction(
  state: InstantState,
  options: SearchOptions = {},
  now: () => number = () => performance.now(),
): SearchResult {
  const started = now();
  // F16：预算从「整帧思考开始」算起，否则 world/fields/plan 的开销会把总量顶过 6ms
  const budgetStart = options.startAt ?? started;
  const world = options.world ?? readWorld(state);
  const budget = options.budgetMs ?? DEFAULTS.budgetMs;
  const limit = options.candidates ?? DEFAULTS.candidates;
  const horizonMs = options.horizonMs ?? DEFAULTS.horizonMs;
  const stepMs = options.stepMs ?? DEFAULTS.stepMs;

  const fields = options.fields ?? computeFieldPair(world);
  const plan = options.plan ?? makePlan(world, fields);
  // F8：把击杀计划的落点翻译成一条铺路链，静态打分与推演都靠它找「下一格」
  const route = computeRoute(world, fields.mine, plan.mine.anchor);
  const me = world.me;
  const foe = world.foe;
  const deadline = () => now() - budgetStart > budget;
  const myBase = baseCells(world.rows, world.cols, me);
  const foeBase = baseCells(world.rows, world.cols, foe);

  // F2：先算「我方存点、只让对手按脚本走」的基准分。
  // 没有候选能超过它 + SAVE_MARGIN 就不出手 —— 这样「有 1 点就随手铺一格铁路」占不到便宜。
  const waitScore = playout(
    createSim(world), me, foe, plan, horizonMs, stepMs, deadline, myBase, foeBase, false,
  );

  const actions = enumerateActions(state, world, route?.nextRail ?? null);
  const pruned = prune(actions, world, fields.mine, plan, route)
    .map((action) => ({
      action,
      score: staticScore(action, world, fields.mine, plan, route),
      label: describeAction(action),
      cost: actionCost(action),
    }))
    .filter((item) => Number.isFinite(item.score))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  const reports: CandidateReport[] = [];
  let best: CandidateReport | null = null;
  let evaluated = 0;
  for (const item of pruned) {
    if (deadline() && best) break;
    const sim = createSim(world);
    if (!applySimAction(sim, me, item.action)) continue;
    const playoutScore =
      playout(sim, me, foe, plan, horizonMs, stepMs, deadline, myBase, foeBase) + item.score * 0.05;
    evaluated++;
    const report: CandidateReport = {
      action: item.action,
      label: item.label,
      cost: item.cost,
      staticScore: item.score,
      playoutScore,
    };
    reports.push(report);
    if (!best || (best.playoutScore ?? -Infinity) < playoutScore) best = report;
  }

  const elapsed = now() - started;
  if (best && (best.playoutScore ?? 0) <= -1e5) {
    return {
      action: null,
      reason: `没有安全动作（${best.label} 会直接输）`,
      plan,
      score: best.playoutScore ?? 0,
      waitScore,
      evaluated,
      elapsedMs: elapsed,
      candidates: reports,
    };
  }
  // F2：出手必须比「存点等待」明显更好；F17：但连续存点 HOLD_LIMIT 次后必须出手
  const holdStreak = options.holdStreak ?? 0;
  if (best && (best.playoutScore ?? -Infinity) <= waitScore + SAVE_MARGIN && holdStreak < HOLD_LIMIT) {
    return {
      action: null,
      reason: `存点（最佳 ${best.label} 推演 ${(best.playoutScore ?? 0).toFixed(2)} 未超过等待 ${waitScore.toFixed(2)}）`,
      plan,
      score: waitScore,
      waitScore,
      evaluated,
      elapsedMs: elapsed,
      candidates: reports,
    };
  }
  if (!best) {
    return {
      action: null,
      reason: "没有合法动作",
      plan,
      score: 0,
      waitScore,
      evaluated: 0,
      elapsedMs: elapsed,
      candidates: reports,
    };
  }
  return {
    action: best.action,
    reason: `${plan.goal}：${best.label}（推演 ${(best.playoutScore ?? 0).toFixed(2)} > 等待 ${waitScore.toFixed(2)}，${evaluated} 个候选）`,
    plan,
    score: best.playoutScore ?? 0,
    waitScore,
    evaluated,
    elapsedMs: elapsed,
    candidates: reports,
  };
}
