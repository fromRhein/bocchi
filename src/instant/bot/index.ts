/**
 * 即时制机器人：总调度。
 *
 * 对外只暴露 stepInstantBot(state)，与旧实现同名，接线时不用改 main.ts 的调用点。
 * 决策顺序：反射层（等不起的动作）→ 组合搜索（这一帧该干什么）→ 现查行动点逐个执行。
 *
 * 每次思考有间隔（默认 300ms），期间不做任何计算；所有动作先经合法性枚举挑出，
 * 不会触发引擎的「无效操作」音效，也不会覆盖玩家看到的提示文字。
 */
import type { ActionResult } from "../engine";
import { describeAction, type BotAction } from "./legal";
import { computeFieldPair } from "./influence";
import { makePlan, type Plan } from "./planner";
import { searchAction } from "./portfolio";
import { reflexActions, runActions } from "./reflex";
import { readWorld } from "./world";
import type { InstantState } from "../engine";

export const BOT_THINK_INTERVAL = 300;
/** 组合搜索每帧的硬预算（毫秒） */
/** 搜索预算（毫秒）。整帧上限是 6ms，这里留 1ms 给世界快照、影响力场与动作执行。 */
export const BOT_SEARCH_BUDGET = 6;

interface BotRuntime {
  lastThinkAt: number;
  lastGoal: string;
  /** 战略计划算一次能用几百毫秒，没必要每帧重算（一次约 1.8ms） */
  plan: Plan | null;
  planAt: number;
  /** 上一次思考的分阶段耗时（调参用；每帧只有几次 performance.now） */
  lastThink: ThinkProfile | null;
  /** 连续「存点」次数（F17：推演对手会替双方铺中立铁路，等待分虚高，必须强制推进） */
  holdStreak: number;
}

/** 一次思考的分阶段耗时，单位毫秒 */
export interface ThinkProfile {
  total: number;
  world: number;
  fields: number;
  plan: number;
  reflex: number;
  search: number;
  run: number;
  path: "reflex" | "search" | "idle";
  evaluated: number;
  action: string | null;
}

/** 战略计划的最长复用时间 */
const PLAN_TTL = 700;

const runtimes = new WeakMap<InstantState, BotRuntime>();

function runtimeOf(state: InstantState): BotRuntime {
  let runtime = runtimes.get(state);
  if (!runtime) {
    runtime = {
      lastThinkAt: -Infinity,
      lastGoal: "",
      plan: null,
      planAt: -Infinity,
      lastThink: null,
      holdStreak: 0,
    };
    runtimes.set(state, runtime);
  }
  return runtime;
}

/** 自对弈 / 测试里用：清掉思考间隔记忆，让同一帧里可以连续驱动双方 */
export function resetBotRuntime(state: InstantState): void {
  runtimes.delete(state);
  state.botNext = 0;
}

/** 只在调试脚本里用：看机器人当前在想什么 */
export function botSnapshot(state: InstantState): { goal: string; reason: string } {
  const world = readWorld(state);
  const fields = computeFieldPair(world);
  const plan = makePlan(world, fields);
  return { goal: plan.goal, reason: plan.reason };
}

/** 调参 / 自对弈脚本用：看上一次思考的各阶段耗时 */
export function botStats(state: InstantState): ThinkProfile | null {
  return runtimes.get(state)?.lastThink ?? null;
}

export function stepInstantBot(state: InstantState): ActionResult | null {
  if (state.paused || state.winner !== null) return null;
  if (state.time < state.botNext) return null;
  const runtime = runtimeOf(state);
  if (state.time - runtime.lastThinkAt < BOT_THINK_INTERVAL) return null;

  const t0 = performance.now();
  const world = readWorld(state);
  const tWorld = performance.now();
  const fields = computeFieldPair(world);
  const tFields = performance.now();
  if (runtime.plan === null || state.time - runtime.planAt >= PLAN_TTL) {
    runtime.plan = makePlan(world, fields);
    runtime.planAt = state.time;
  }
  const plan = runtime.plan;
  const tPlan = performance.now();
  runtime.lastThinkAt = state.time;
  runtime.lastGoal = plan.goal;
  state.botNext = state.time + BOT_THINK_INTERVAL;

  const actions: BotAction[] = [];
  const reflex = reflexActions(state, world, { fields: fields.mine });
  const tReflex = performance.now();
  let evaluated = 0;
  let actionLabel: string | null = null;
  let path: ThinkProfile["path"] = "reflex";
  if (reflex.actions.length > 0) {
    actions.push(...reflex.actions);
  } else {
    path = "search";
    const search = searchAction(state, {
      budgetMs: BOT_SEARCH_BUDGET,
      startAt: t0,
      holdStreak: runtime.holdStreak,
      world,
      fields,
      plan,
    });
    evaluated = search.evaluated;
    actionLabel = search.action === null ? null : describeAction(search.action);
    runtime.holdStreak = search.action === null ? runtime.holdStreak + 1 : 0;
    if (search.action) actions.push(search.action);
  }
  const tSearch = performance.now();
  if (actions.length === 0) {
    runtime.lastThink = {
      total: +(performance.now() - t0).toFixed(2),
      world: +(tWorld - t0).toFixed(2),
      fields: +(tFields - tWorld).toFixed(2),
      plan: +(tPlan - tFields).toFixed(2),
      reflex: +(tReflex - tPlan).toFixed(2),
      search: 0,
      run: 0,
      path: "idle",
      evaluated: 0,
      action: null,
    };
    return null;
  }
  // 机器人的动作不该顶掉玩家看到的那句提示（引擎连成功动作也会写 message）
  const playerMessage = state.message;
  const playerMessageOwner = state.messageOwner;
  const done = runActions(state, world, actions);
  state.message = playerMessage;
  state.messageOwner = playerMessageOwner;
  const tEnd = performance.now();
  runtime.lastThink = {
    total: +(tEnd - t0).toFixed(2),
    world: +(tWorld - t0).toFixed(2),
    fields: +(tFields - tWorld).toFixed(2),
    plan: +(tPlan - tFields).toFixed(2),
    reflex: +(tReflex - tPlan).toFixed(2),
    search: +(tSearch - tReflex).toFixed(2),
    run: +(tEnd - tSearch).toFixed(2),
    path,
    evaluated,
    action: actionLabel,
  };
  return done.length > 0 ? { ok: true } : null;
}
