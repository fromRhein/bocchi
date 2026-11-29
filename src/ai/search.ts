import type { GameState } from "../game/game";
import { chooseBotMove } from "./bot";
import { scoreState } from "./evaluate";
import { applyBotMove, enumerateCandidates, mechanicOf } from "./moves";
import type { BotMove, Mechanic } from "./moves";

/** 一次决策最多思考多久（毫秒）：超时就放弃当前层，用上一层的结果 */
export const SEARCH_BUDGET_MS = 1800;
/** 根节点展开几个候选、深层节点展开几个候选（束宽，防止指数爆炸） */
const ROOT_BEAM = 5;
const INNER_BEAM = 2;
/** 同一方连续免费行动（开炮、拆除等）最多算几次，防止绕圈 */
const MAX_CHAIN = 3;
/** 搜索节点安全上限，避免极端局面把时间上限之前的循环拖死 */
const MAX_NODES = 60000;
/** 未用机制奖励：与 1 层贪心保持一致，保证机器人仍会把所有机制用出来 */
const UNUSED_MECHANIC_BONUS = 18;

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

/** 稳定的着法排序键：分数相同时保证结果可复现 */
function moveKey(move: BotMove): string {
  return JSON.stringify(move);
}

interface Child {
  move: BotMove;
  next: GameState;
  changed: boolean;
  order: number;
}

/**
 * 深层节点的候选裁剪：开局有 100 多个建造候选，全部展开会让搜索超时。
 * 根节点仍然枚举全部候选（保证首步质量），这里按「建造种类」均摊保留一部分，
 * 棋子行动全部保留，确保开炮、爆炸、拆除等关键着法不会被裁掉。
 */
function searchCandidates(state: GameState): BotMove[] {
  const moves = enumerateCandidates(state);
  if (moves.length <= 40) return moves;

  const actions = moves.filter((move) => move.kind === "action").slice(0, 16);
  const endTurn = moves.filter((move) => move.kind === "endTurn");
  const buildGroups = new Map<string, BotMove[]>();
  for (const move of moves) {
    if (move.kind !== "build" && move.kind !== "rail") continue;
    const label = move.kind === "rail" ? "railway" : (move as { choice: string }).choice;
    const group = buildGroups.get(label) ?? [];
    group.push(move);
    buildGroups.set(label, group);
  }

  const builds: BotMove[] = [];
  for (const group of buildGroups.values()) {
    // 每个种类最多保留 3 个落点（朝向各算一个），避免开局被单一兵种淹没
    builds.push(...group.slice(0, 2));
  }
  return [...builds, ...actions, ...endTurn];
}

/**
 * 生成并排序子节点。
 * 先用「站在当前行动方立场」静态打分排序，只保留束宽内的前几个真正递归。
 */
function orderedChildren(state: GameState, beam: number): Child[] {
  const side = state.currentPlayer;
  const children: Child[] = [];
  for (const move of searchCandidates(state)) {
    const next = applyBotMove(state, move);
    children.push({ move, next, changed: turnChanged(state, next), order: scoreState(next, side) });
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
): number {
  checkDeadline();
  if (state.winner !== null) return scoreState(state, root);
  if (depth <= 0) return scoreState(state, root);

  const maximizing = state.currentPlayer === root;
  const children = orderedChildren(state, INNER_BEAM);
  let best = maximizing ? -Infinity : Infinity;

  for (const child of children) {
    const nextChain = child.changed ? 0 : chain + 1;
    // 换手才掉一层；同方连续免费行动不掉深度，但超过 MAX_CHAIN 也强行掉一层
    const nextDepth = child.changed || nextChain > MAX_CHAIN ? depth - 1 : depth;
    const value = searchNode(child.next, nextDepth, nextChain, root, alpha, beta);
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

/** 根节点单独处理：需要返回具体着法，并在这里加「未用机制」奖励 */
function searchRoot(
  state: GameState,
  depth: number,
  usedMechanics: Set<Mechanic>,
  rootBeam: number,
): RootResult {
  const root = state.currentPlayer;
  const entries: { child: Child; bonus: number }[] = [];
  for (const move of enumerateCandidates(state)) {
    const next = applyBotMove(state, move);
    const mechanic = mechanicOf(move);
    const bonus = mechanic !== null && !usedMechanics.has(mechanic) ? UNUSED_MECHANIC_BONUS : 0;
    entries.push({
      child: {
        move,
        next,
        changed: turnChanged(state, next),
        order: scoreState(next, root) + bonus,
      },
      bonus,
    });
  }
  entries.sort((a, b) => {
    if (b.child.order !== a.child.order) return b.child.order - a.child.order;
    return moveKey(a.child.move) < moveKey(b.child.move) ? -1 : 1;
  });
  entries.splice(rootBeam);

  let bestMove: BotMove = { kind: "endTurn" };
  let bestValue = -Infinity;
  for (const entry of entries) {
    const child = entry.child;
    const nextDepth = child.changed ? depth - 1 : depth;
    const value = searchNode(child.next, nextDepth, 0, root, -Infinity, Infinity) + entry.bonus;
    if (value > bestValue) {
      bestValue = value;
      bestMove = child.move;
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

  deadline = started + SEARCH_BUDGET_MS;
  nodeCount = 0;

  for (let current = 2; current <= targetDepth; current += 1) {
    // 先跑一层拿兜底结果，之后直接搜目标层：中间层对本搜索没有排序收益，
    // 只会白白吃掉时间预算。
    if (current > 2 && current < targetDepth) continue;
    try {
      // 层数越深越吃时间，5 层时把根束宽再收窄一点
      const rootBeam = current >= 5 ? 4 : ROOT_BEAM;
      const result = searchRoot(state, current, usedMechanics, rootBeam);
      bestMove = result.move;
      searchStats.lastDepth = current;
      if (result.value >= 100000) break;
    } catch (error) {
      if (error !== TIMEOUT) throw error;
      break;
    }
    if (performance.now() > deadline) break;
  }

  searchStats.nodes = nodeCount;
  searchStats.elapsedMs = Math.round(performance.now() - started);
  return bestMove;
}
