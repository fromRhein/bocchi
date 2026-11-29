import { boardFingerprint, makeEvalContext, type EvalContext, type GameState } from "../game/game";
import { chooseBotMove } from "./bot";
import { scoreState } from "./evaluate";
import { applyBotMove, enumerateCandidates, enumerateForSearch, mechanicOf } from "./moves";
import type { BotMove, Mechanic } from "./moves";
import { moveRank } from "./rank";

/** 一次决策最多思考多久（毫秒）：超时就放弃当前层，用上一层的结果 */
export const SEARCH_BUDGET_MS = 1800;
/** 同一方连续免费行动（开炮、拆除等）最多算几次，防止绕圈 */
const MAX_CHAIN = 3;
/** 节点安全上限（防止极端局面在时间上限之前把循环拖死） */
const MAX_NODES = 30000;
/** 未用机制奖励：与 1 层贪心保持一致，保证机器人仍会把所有机制用出来 */
const UNUSED_MECHANIC_BONUS = 18;
/** 什么都不做的轻微惩罚 */
const PASS_PENALTY = 2;

/**
 * 束宽随「超前搜索」滑块值放大：滑块越大，同一层里展开的候选越多，
 * 这样即使时间不够升到更深的层，高滑块也比低滑块搜得宽、下得更准。
 */
interface Beams {
  rootExpand: number;
  rootBeam: number;
  innerExpand: number;
  innerBeam: number;
}

function beamsFor(targetDepth: number): Beams {
  const widen = Math.max(0, Math.min(3, targetDepth - 2));
  return {
    rootExpand: 20 + widen * 4,
    rootBeam: 10 + widen * 2,
    innerExpand: 8 + widen * 2,
    innerBeam: 4 + widen,
  };
}

/** 搜索统计：给测试和调试面板看 */
export interface SearchStats {
  lastDepth: number;
  nodes: number;
  elapsedMs: number;
}

export const searchStats: SearchStats = { lastDepth: 0, nodes: 0, elapsedMs: 0 };

/** 超时用一个唯一对象抛出，避免和真正的异常混淆 */
const TIMEOUT = { timeout: true } as const;

let deadline = 0;
let nodeCount = 0;

function checkDeadline(): void {
  nodeCount += 1;
  if (nodeCount > MAX_NODES || performance.now() > deadline) throw TIMEOUT;
}

/** 该走法执行后是否换手（换手才消耗一层深度） */
function turnChanged(before: GameState, after: GameState): boolean {
  return before.currentPlayer !== after.currentPlayer || after.winner !== null;
}

/** 这一步有没有真的推进局面（无效点击会产生「什么都没变」的候选） */
function progressed(before: GameState, after: GameState): boolean {
  if (before.currentPlayer !== after.currentPlayer) return true;
  if (before.turnUsed !== after.turnUsed) return true;
  if (before.demolitionUsed !== after.demolitionUsed) return true;
  if (before.railPlan.length !== after.railPlan.length) return true;
  return boardFingerprint(before.board) !== boardFingerprint(after.board);
}

/** 稳定的着法排序键：分数相同时保证结果可复现 */
function moveKey(move: BotMove): string {
  return JSON.stringify(move);
}

/** 按昂贵程度递增排序：先粗排（不执行）→ 再精排（执行后静态分） */
function rankSort(state: GameState, moves: BotMove[]): BotMove[] {
  const scored = moves.map((move) => ({ move, rank: moveRank(state, move) }));
  scored.sort((a, b) => {
    if (b.rank !== a.rank) return b.rank - a.rank;
    return moveKey(a.move) < moveKey(b.move) ? -1 : 1;
  });
  return scored.map((item) => item.move);
}

interface Child {
  move: BotMove;
  next: GameState;
  ctx: EvalContext;
  changed: boolean;
  /** 执行后站在「刚行动那一方」的静态分，只用来排序 */
  order: number;
}

function makeChild(state: GameState, move: BotMove): Child | null {
  const next = applyBotMove(state, move);
  if (next.winner === null && !progressed(state, next)) return null;
  const ctx = makeEvalContext(next);
  return {
    move,
    next,
    ctx,
    changed: turnChanged(state, next),
    order: scoreState(next, state.currentPlayer, ctx),
  };
}

/** 生成并排序子节点：粗排取前 expand 个真执行，再按静态分保留前 beam 个 */
function expandChildren(state: GameState, expand: number, beam: number): Child[] {
  checkDeadline();
  const picked = rankSort(state, enumerateForSearch(state)).slice(0, expand);
  const children: Child[] = [];
  for (const move of picked) {
    checkDeadline();
    const child = makeChild(state, move);
    if (child) children.push(child);
  }
  children.sort((a, b) => {
    if (b.order !== a.order) return b.order - a.order;
    return moveKey(a.move) < moveKey(b.move) ? -1 : 1;
  });
  return children.slice(0, beam);
}

/** alpha-beta：分数永远站在 root 的立场，root 回合取最大、对手回合取最小 */
function searchNode(
  state: GameState,
  depth: number,
  chain: number,
  root: GameState["currentPlayer"],
  alpha: number,
  beta: number,
  ctx: EvalContext,
  beams: Beams,
): number {
  checkDeadline();
  if (state.winner !== null) return scoreState(state, root, ctx);
  if (depth <= 0) return scoreState(state, root, ctx);

  const maximizing = state.currentPlayer === root;
  const children = expandChildren(state, beams.innerExpand, beams.innerBeam);
  let best = maximizing ? -Infinity : Infinity;

  for (const child of children) {
    const nextChain = child.changed ? 0 : chain + 1;
    // 换手才掉一层；同方连续免费行动不掉深度，但超过 MAX_CHAIN 也强行掉一层
    const nextDepth = child.changed || nextChain > MAX_CHAIN ? depth - 1 : depth;
    const value = searchNode(child.next, nextDepth, nextChain, root, alpha, beta, child.ctx, beams);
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

interface RootResult {
  move: BotMove;
  value: number;
}

/**
 * 根节点单独处理：
 * 1) 全量枚举候选（开局一百多个），先用廉价排序取前 rootExpand 个；
 * 2) 真执行并按「静态分 + 未用机制奖励」排序，取前 rootBeam 个递归；
 * 3) 结束回合单独评估一次（它可能真的是最优：无事可做时不该乱动）。
 */
function searchRoot(
  state: GameState,
  depth: number,
  usedMechanics: Set<Mechanic>,
  beams: Beams,
): RootResult {
  const root = state.currentPlayer;
  const all = enumerateCandidates(state);
  const withoutPass = all.filter((move) => move.kind !== "endTurn");
  const picked = rankSort(state, withoutPass).slice(0, beams.rootExpand);

  const entries: Child[] = [];
  const bonuses = new Map<string, number>();
  for (const move of picked) {
    checkDeadline();
    const child = makeChild(state, move);
    if (!child) continue;
    const mechanic = mechanicOf(move);
    const bonus = mechanic !== null && !usedMechanics.has(mechanic) ? UNUSED_MECHANIC_BONUS : 0;
    bonuses.set(moveKey(move), bonus);
    child.order += bonus;
    entries.push(child);
  }

  // 结束回合：直接评估换手后的局面，不递归（否则一层预算全花在「什么都不做」上）
  const passNext = applyBotMove(state, { kind: "endTurn" });
  const passCtx = makeEvalContext(passNext);
  const passEntry: Child = {
    move: { kind: "endTurn" },
    next: passNext,
    ctx: passCtx,
    changed: true,
    order: scoreState(passNext, root, passCtx) - PASS_PENALTY,
  };
  entries.push(passEntry);

  entries.sort((a, b) => {
    if (b.order !== a.order) return b.order - a.order;
    return moveKey(a.move) < moveKey(b.move) ? -1 : 1;
  });

  let bestMove: BotMove = { kind: "endTurn" };
  let bestValue = -Infinity;
  for (const entry of entries.slice(0, beams.rootBeam)) {
    const bonus = bonuses.get(moveKey(entry.move)) ?? 0;
    let value: number;
    if (entry.move.kind === "endTurn") {
      value = entry.order;
    } else {
      const nextDepth = entry.changed ? depth - 1 : depth;
      value =
        searchNode(entry.next, nextDepth, entry.changed ? 0 : 1, root, -Infinity, Infinity, entry.ctx, beams) +
        bonus;
    }
    if (value > bestValue) {
      bestValue = value;
      bestMove = entry.move;
    }
  }
  return { move: bestMove, value: bestValue };
}

function clampDepth(value: number): number {
  const rounded = Math.round(value);
  if (!Number.isFinite(rounded)) return 3;
  return Math.max(2, Math.min(5, rounded));
}

/**
 * 带搜索深度的机器人决策。
 * - depth <= 1：退回 1 层贪心（同样带进攻计划）。
 * - depth >= 2：迭代加深 + alpha-beta + 束宽 + 时间上限。
 *   每完成一层就提交结果，超时（唯一 TIMEOUT 对象）保留上一层的结果；
 *   若估算下一层明显跑不完，就提前收工，把时间留给已算出的好棋。
 */
export function chooseBotMoveWithDepth(
  state: GameState,
  usedMechanics: Set<Mechanic>,
  depth: number,
): BotMove {
  const started = performance.now();
  searchStats.nodes = 0;
  searchStats.elapsedMs = 0;
  searchStats.lastDepth = 1;

  const targetDepth = clampDepth(depth);
  // 兜底：搜索还没完成任何一层时，至少有一个合法着法
  let bestMove = chooseBotMove(state, usedMechanics);

  const beams = beamsFor(targetDepth);
  deadline = started + SEARCH_BUDGET_MS;
  nodeCount = 0;

  let current = 2;
  while (current <= targetDepth) {
    const layerStart = performance.now();
    try {
      const result = searchRoot(state, current, usedMechanics, beams);
      bestMove = result.move;
      searchStats.lastDepth = current;
      if (result.value >= 100000) break;
    } catch (error) {
      if (error !== TIMEOUT) throw error;
      break;
    }
    const layerCost = performance.now() - layerStart;
    const remaining = deadline - performance.now();
    // 下一层的开销大致按「每层多展开一个数量级」估算，跑不完就别硬上
    if (current < targetDepth && layerCost * 5 > remaining) break;
    current += 1;
  }

  searchStats.nodes = nodeCount;
  searchStats.elapsedMs = Math.round(performance.now() - started);
  return bestMove;
}
