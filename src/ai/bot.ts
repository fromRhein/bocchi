import { boardFingerprint, makeEvalContext } from "../game/game";
import type { GameState } from "../game/game";
import { scoreState } from "./evaluate";
import { applyBotMove, enumerateCandidates, mechanicOf } from "./moves";
import type { BotMove } from "./moves";

/** 还没用过的机制额外加分：保证机器人主动把每种机制都演示一遍 */
const UNUSED_MECHANIC_BONUS = 60;
/** 空过的轻微惩罚：能行动时不要随便结束回合 */
const PASS_PENALTY = 2;

/** 这个决策有没有真的改变局面（防止点到无效格后机器人原地打转） */
function boardChanged(before: GameState, after: GameState): boolean {
  if (before.currentPlayer !== after.currentPlayer) return true;
  if (before.turnUsed !== after.turnUsed) return true;
  if (before.demolitionUsed !== after.demolitionUsed) return true;
  if (before.railsUsedThisTurn !== after.railsUsedThisTurn) return true;
  return boardFingerprint(before.board) !== boardFingerprint(after.board);
}

/**
 * 机器人选一步：对每个候选在副本上执行后打分，取最高分。
 * usedMechanics 记录本局已经用过的机制，用于「覆盖奖励」——让机器人不至于
 * 整局只造步兵，而是会把炮击、展开、毒气、工兵拆除等机制都实际用出来。
 */
export function chooseBotMove(state: GameState, usedMechanics: Set<string>): BotMove {
  const player = state.currentPlayer;
  const baseline = scoreState(state, player, makeEvalContext(state));
  let best: BotMove = { kind: "endTurn" };
  let bestScore = -Infinity;

  for (const move of enumerateCandidates(state)) {
    if (move.kind === "endTurn") {
      const score = baseline - PASS_PENALTY;
      if (score > bestScore) {
        bestScore = score;
        best = move;
      }
      continue;
    }
    const next = applyBotMove(state, move);
    if (!boardChanged(state, next)) continue;
    let score = scoreState(next, player, makeEvalContext(next));
    const mechanic = mechanicOf(move);
    if (mechanic && !usedMechanics.has(mechanic)) score += UNUSED_MECHANIC_BONUS;
    if (score > bestScore) {
      bestScore = score;
      best = move;
    }
  }
  return best;
}
