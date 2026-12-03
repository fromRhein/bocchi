import { boardFingerprint, makeEvalContext, type EvalContext, type GameState } from "../game/game";
import type { Player } from "../game/types";
import { chooseBotMove } from "./bot";
import { scoreState } from "./evaluate";
import { applyBotMove, enumerateForSearch, mechanicOf } from "./moves";
import type { BotMove, Mechanic } from "./moves";
import { moveRank } from "./rank";

/**
 * 整回合搜索（R19）。
 *
 * 一个回合 = 若干免费行动（开炮、工兵拆除）+ 至多一个主行动 + 结束回合。
 * 搜索树的每个节点是「一整个回合的计划」，深度按回合计；叶子之后再用快速策略
 * 双方对推若干回合（长程推演），让机器人看得到毒气蔓延、包抄大本营这类慢棋。
 */

/** 兼容旧导出：最小思考时间的预算 */
export const SEARCH_BUDGET_MS = 1000;

/** 随机数源（0~1）；不传则完全确定 */
export type Rng = () => number;

const WIN = 100000;
/** 搜索中未用机制的倾向分（只在势均力敌时起作用） */
const UNUSED_MECHANIC_BONUS = 6;
/** 有随机源时，在「最佳 − RANDOM_MARGIN」以内的候选里随机挑 */
const RANDOM_MARGIN = 10;
/** 推演终局分截断，防止弱策略推演出的「假胜负」压过搜索 */
const ROLLOUT_CLAMP = 600;
const ROLLOUT_WEIGHT = 0.35;
/** 一回合内最多连续几次免费行动 */
const MAX_FREE = 4;
const ROOT_WIDTH = 12;
const ROOT_EXPAND = 24;
const MAX_SEARCH_DEPTH = 12;
const MAX_NODES = 120000;

export interface SearchStats {
  /** 完整搜完的回合深度 */
  lastDepth: number;
  nodes: number;
  elapsedMs: number;
  /** 完成的长程推演次数 */
  rollouts: number;
}

export const searchStats: SearchStats = { lastDepth: 0, nodes: 0, elapsedMs: 0, rollouts: 0 };

const TIMEOUT = { timeout: true } as const;
let deadline = 0;
let nodeCount = 0;

function checkDeadline(): void {
  nodeCount += 1;
  if (nodeCount > MAX_NODES || performance.now() > deadline) throw TIMEOUT;
}

/** 思考时间限制在 1 / 3 / 5 秒（对局前选的档位） */
function clampThink(value: number): number {
  const rounded = Math.round(value);
  if (!Number.isFinite(rounded)) return 1000;
  return Math.max(1000, Math.min(5000, rounded));
}

/** 思考预算 = 玩家选的思考时间（毫秒） */
export function budgetFor(thinkMs: number): number {
  return clampThink(thinkMs);
}

/** 推演回合数：时间越长推演越远，不再由滑块直接决定 */
function horizonFor(budget: number): number {
  return Math.max(4, Math.min(20, Math.round(budget / 220)));
}

function isFree(move: BotMove): boolean {
  return (
    move.kind === "action" &&
    (move.option === "fire" || move.option === "demolishRail" || move.option === "demolishBarrier")
  );
}

/** 这一步有没有真的推进局面（无效点击会产生「什么都没变」的候选） */
function progressed(before: GameState, after: GameState): boolean {
  if (after.winner !== null) return true;
  if (before.currentPlayer !== after.currentPlayer) return true;
  if (before.turnUsed !== after.turnUsed) return true;
  if (before.demolitionUsed !== after.demolitionUsed) return true;
  if (before.railsUsedThisTurn !== after.railsUsedThisTurn) return true;
  return boardFingerprint(before.board) !== boardFingerprint(after.board);
}

interface TurnPlan {
  moves: BotMove[];
  /** 执行完整回合后的局面（已换手或已分胜负） */
  next: GameState;
  ctx: EvalContext;
  /** 站在行动方立场的静态分，用于排序 */
  order: number;
  key: string;
}

/** 免费阶段：贪心地执行能提分的开炮 / 拆除，直到没有更好的 */
function freePhase(state: GameState, mover: Player, moves: BotMove[]): GameState {
  let current = state;
  let base = scoreState(current, mover);
  for (let step = 0; step < MAX_FREE && current.winner === null; step += 1) {
    const frees = enumerateForSearch(current).filter(isFree);
    if (frees.length === 0) break;
    let bestMove: BotMove | null = null;
    let bestState: GameState | null = null;
    let bestValue = base + 0.5;
    for (const move of frees) {
      checkDeadline();
      const next = applyBotMove(current, move);
      if (!progressed(current, next)) continue;
      const value = scoreState(next, mover);
      if (value > bestValue) {
        bestValue = value;
        bestMove = move;
        bestState = next;
      }
    }
    if (!bestMove || !bestState) break;
    moves.push(bestMove);
    current = bestState;
    base = bestValue;
  }
  return current;
}

function rankSorted(state: GameState, moves: BotMove[]): BotMove[] {
  return moves
    .map((move) => ({ move, rank: moveRank(state, move), key: JSON.stringify(move) }))
    .sort((a, b) => (b.rank !== a.rank ? b.rank - a.rank : a.key < b.key ? -1 : 1))
    .map((item) => item.move);
}

/** 生成当前行动方的若干个整回合计划（按静态分从高到低） */
function generateTurnPlans(state: GameState, width: number, expand: number): TurnPlan[] {
  const mover = state.currentPlayer;
  const plans: TurnPlan[] = [];

  const finish = (moves: BotMove[], reached: GameState): void => {
    let end = reached;
    const all = [...moves];
    if (end.winner === null && end.currentPlayer === mover) {
      end = applyBotMove(end, { kind: "endTurn" });
      all.push({ kind: "endTurn" });
    }
    const ctx = makeEvalContext(end);
    plans.push({ moves: all, next: end, ctx, order: scoreState(end, mover, ctx), key: JSON.stringify(all) });
  };

  const prefix: BotMove[] = [];
  const start = freePhase(state, mover, prefix);
  finish(prefix, start);

  if (start.winner === null && !start.turnUsed) {
    const actions = rankSorted(
      start,
      enumerateForSearch(start).filter((move) => move.kind !== "endTurn" && !isFree(move)),
    ).slice(0, expand);
    for (const move of actions) {
      checkDeadline();
      let next = applyBotMove(start, move);
      if (!progressed(start, next)) continue;
      const moves = [...prefix, move];
      // 沿铁路移动后可以免费调一次炮口：挑最好的朝向（或不转）
      if (next.winner === null && move.kind === "action" && move.option === "move") {
        let bestValue = scoreState(next, mover);
        let bestTurn: BotMove | null = null;
        let bestState = next;
        for (const turn of enumerateForSearch(next)) {
          if (turn.kind !== "action" || turn.option !== "turn") continue;
          const turned = applyBotMove(next, turn);
          if (!progressed(next, turned)) continue;
          const value = scoreState(turned, mover);
          if (value > bestValue) {
            bestValue = value;
            bestTurn = turn;
            bestState = turned;
          }
        }
        if (bestTurn) {
          moves.push(bestTurn);
          next = bestState;
        }
      }
      // 主行动可能打开新的炮击/拆除机会（转向炮口、炸掉保护要塞……）；
      // 建造之后同样要检查，否则机器人会白白放过本回合已有的免费行动
      if (next.winner === null && next.currentPlayer === mover) {
        next = freePhase(next, mover, moves);
      }
      finish(moves, next);
    }
  }

  plans.sort((a, b) => (b.order !== a.order ? b.order - a.order : a.key < b.key ? -1 : 1));
  return plans.slice(0, width);
}

function widthAt(ply: number): number {
  return ply <= 1 ? 6 : ply === 2 ? 4 : 3;
}

function expandAt(ply: number): number {
  return ply <= 1 ? 10 : ply === 2 ? 8 : 6;
}

/** 终局分：越快赢越好、越晚输越好 */
function terminalValue(state: GameState, root: Player, depthLeft: number): number {
  return state.winner === root ? WIN + depthLeft : -WIN - depthLeft;
}

/** 回合级 alpha-beta：分数永远站在 root 立场 */
function searchTurn(
  state: GameState,
  depthLeft: number,
  ply: number,
  root: Player,
  alpha: number,
  beta: number,
  ctx: EvalContext,
): number {
  checkDeadline();
  if (state.winner !== null) return terminalValue(state, root, depthLeft);
  if (depthLeft <= 0) return scoreState(state, root, ctx);
  const maximizing = state.currentPlayer === root;
  const plans = generateTurnPlans(state, widthAt(ply), expandAt(ply));
  let best = maximizing ? -Infinity : Infinity;
  for (const plan of plans) {
    const value = searchTurn(plan.next, depthLeft - 1, ply + 1, root, alpha, beta, plan.ctx);
    if (maximizing) {
      if (value > best) best = value;
      if (best > alpha) alpha = best;
    } else {
      if (value < best) best = value;
      if (best < beta) beta = best;
    }
    if (beta <= alpha) break;
  }
  return best;
}

/** 长程推演：双方用快速策略各走若干回合，返回 root 立场的终局静态分 */
function rollout(state: GameState, turns: number, root: Player, rng: Rng | undefined): number {
  let current = state;
  for (let turn = 0; turn < turns && current.winner === null; turn += 1) {
    const plans = generateTurnPlans(current, 2, 4);
    if (plans.length === 0) break;
    const pick = rng && plans.length > 1 && rng() < 0.3 ? plans[1] : plans[0];
    current = pick.next;
  }
  const value = current.winner !== null ? terminalValue(current, root, 0) : scoreState(current, root);
  return Math.max(-ROLLOUT_CLAMP, Math.min(ROLLOUT_CLAMP, value));
}

/**
 * 机器人决定「这一整个回合怎么走」，返回按顺序执行的着法（最后一般是结束回合）。
 * thinkMs = 本步最多想多少毫秒（1 / 3 / 5 秒档位），rng 用于在同样好的着法之间随机挑选。
 * 搜索深度不固定：只要还有时间就继续加深，时间用完就返回当前最好的一层。
 */
export function chooseBotTurnPlan(
  state: GameState,
  usedMechanics: Set<Mechanic>,
  thinkMs = 1000,
  rng?: Rng,
): BotMove[] {
  const started = performance.now();
  const budget = budgetFor(thinkMs);
  const horizon = horizonFor(budget);
  const root = state.currentPlayer;
  searchStats.lastDepth = 0;
  searchStats.rollouts = 0;
  nodeCount = 0;
  deadline = started + budget;

  let roots: TurnPlan[];
  try {
    roots = generateTurnPlans(state, ROOT_WIDTH, ROOT_EXPAND);
  } catch (error) {
    if (error !== TIMEOUT) throw error;
    roots = [];
  }
  if (roots.length === 0) return [chooseBotMove(state, usedMechanics)];

  // 未用机制倾向分
  const bonus = roots.map((plan) =>
    plan.moves.some((move) => {
      const mechanic = mechanicOf(move);
      return move.kind !== "endTurn" && mechanic !== null && !usedMechanics.has(mechanic);
    })
      ? UNUSED_MECHANIC_BONUS
      : 0,
  );
  let values = roots.map((plan, index) => plan.order + bonus[index]);
  searchStats.lastDepth = 1;

  // 1) 迭代加深：给推演预留一小段时间，其余时间都用来加深
  // 不能只留 70%：否则层数一停，固定轮数的推演很快跑完，总耗时就会明显缩水。
  // 一轮推演要同时采完前 4 个候选；预留太少会出现只采到 1~2 个就超时，
  // 选择阶段反而只能在残缺样本里挑。
  const reserve = Math.max(250, Math.round(budget * 0.3));
  deadline = started + budget - reserve;
  const maxDepth = MAX_SEARCH_DEPTH;
  for (let current = 2; current <= maxDepth; current += 1) {
    const order = values
      .map((value, index) => ({ value, index }))
      .sort((a, b) => b.value - a.value || a.index - b.index)
      .map((item) => item.index);
    const next = [...values];
    try {
      let alpha = -Infinity;
      for (const index of order) {
        const plan = roots[index];
        const margin = rng ? RANDOM_MARGIN : 0;
        const value =
          searchTurn(plan.next, current - 1, 1, root, alpha - margin - bonus[index], Infinity, plan.ctx) + bonus[index];
        next[index] = value;
        if (value > alpha) alpha = value;
      }
    } catch (error) {
      if (error !== TIMEOUT) throw error;
      break;
    }
    values = next;
    searchStats.lastDepth = current;
    if (Math.max(...values) >= WIN / 2) break;
    // 不再按「上一层耗时 × 4」提前收手：没算完的下一层会在 checkDeadline 抛超时，
    // 已经完成的最深层仍然保留，剩余时间则留给后面的推演。
  }

  // 2) 长程推演：剩余预算给前 4 个候选，推演回合数由思考时间换算
  deadline = started + budget;
  const top = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => b.value - a.value || a.index - b.index)
    .slice(0, 4)
    .map((item) => item.index);
  const samples = new Map<number, number[]>();
  // 有随机源时多采样几轮，把搜索阶段预留的时间用掉；没有随机源时保持确定性。
  const rounds = rng ? 6 : 1;
  try {
    for (let round = 0; round < rounds; round += 1) {
      if (performance.now() > deadline) break;
      for (const index of top) {
        if (Math.abs(values[index]) >= WIN / 2) continue;
        const value = rollout(roots[index].next, horizon, root, rng);
        const list = samples.get(index) ?? [];
        list.push(value);
        samples.set(index, list);
        searchStats.rollouts += 1;
      }
    }
  } catch (error) {
    if (error !== TIMEOUT) throw error;
  }

  const finalValue = values.map((value, index) => {
    const list = samples.get(index);
    if (!list || list.length === 0 || Math.abs(value) >= WIN / 2) return value;
    const mean = list.reduce((sum, item) => sum + item, 0) / list.length;
    return (1 - ROLLOUT_WEIGHT) * value + ROLLOUT_WEIGHT * mean;
  });

  // 3) 选择：推演可能因超时只采到一部分候选，未采到的仍用搜索分参与比较，
  // 否则会在残缺样本里挑，反而漏掉搜索更高的着法。有随机源时在近似最佳里随机。
  const candidates = top;
  let bestIndex = candidates[0];
  for (const index of candidates) if (finalValue[index] > finalValue[bestIndex]) bestIndex = index;
  if (rng) {
    const near = candidates.filter((index) => finalValue[index] >= finalValue[bestIndex] - RANDOM_MARGIN);
    bestIndex = near[Math.min(near.length - 1, Math.floor(rng() * near.length))];
  }

  searchStats.nodes = nodeCount;
  searchStats.elapsedMs = Math.round(performance.now() - started);
  return roots[bestIndex].moves;
}

/**
 * 兼容接口：返回本回合计划的第一步。
 * depth <= 1 退回 1 层贪心；其余按回合级搜索。
 */
export function chooseBotMoveWithDepth(
  state: GameState,
  usedMechanics: Set<Mechanic>,
  depth: number,
  rng?: Rng,
): BotMove {
  if (Math.round(depth) <= 1) {
    searchStats.lastDepth = 1;
    return chooseBotMove(state, usedMechanics);
  }
  const plan = chooseBotTurnPlan(state, usedMechanics, depth, rng);
  return plan[0] ?? { kind: "endTurn" };
}
