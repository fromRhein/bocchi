import { chooseBotTurnPlan, searchStats } from "./search";
import type { SearchStats } from "./search";
import { endTurn, fastCloneState } from "../game/game";
import { configureBoard } from "../game/board";
import type { GameState } from "../game/game";
import { positionKey } from "../game/positionKey";
import type { BotMove, Mechanic } from "./moves";

/**
 * 机器人后台搜索线程。
 * 人类还在自己的回合里操作时，主线程就把「假设现在结束回合」的局面送进来，
 * 提前算好机器人下一回合的整回合计划；轮到机器人时直接取用，不再卡住界面。
 */
interface PlanRequest {
  id: number;
  state: GameState;
  used: string[];
  thinkMs: number;
  seed: number;
  /** true = 先在这个副本上结束人类回合，再为机器人规划 */
  preview: boolean;
}

interface PlanResponse {
  id: number;
  key: string;
  moves: BotMove[];
  stats: SearchStats;
  error?: string;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PlanRequest>) => void) | null;
  postMessage: (message: PlanResponse) => void;
};

/** 可复现的伪随机数：主线程传种子，Worker 里自己生成序列 */
function makeRng(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

scope.onmessage = (event) => {
  const { id, state, used, thinkMs, seed, preview } = event.data;
  // Worker 是独立运行环境，棋盘尺寸这类模块级配置不会从主线程同步过来；
  // 必须按收到的局面重新配置，否则小棋盘会被当成默认 10×16，越界访问报错。
  configureBoard(state.board.length);
  let working = fastCloneState(state);
  if (preview) {
    working.message = "";
    working.history = [];
    working.events = [];
    endTurn(working);
  }
  const key = positionKey(working);
  if (working.winner !== null) {
    scope.postMessage({
      id,
      key,
      moves: [],
      stats: { ...searchStats },
    });
    return;
  }
  try {
    const moves = chooseBotTurnPlan(working, new Set(used as Mechanic[]), thinkMs, makeRng(seed));
    scope.postMessage({ id, key, moves, stats: { ...searchStats } });
  } catch (error) {
    scope.postMessage({
      id,
      key,
      moves: [{ kind: "endTurn" }],
      stats: { ...searchStats },
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
