import { describe, expect, it } from "vitest";
import { createInstantState, type InstantState } from "../engine";
import { applyAction } from "./legal";
import { searchAction } from "./portfolio";
import { readWorld } from "./world";

function start(): InstantState {
  const state = createInstantState(10, "red", 1);
  state.ap = 20;
  state.botAp = 20;
  return state;
}

describe("机器人：组合搜索", () => {
  it("开局面能给出一个合法的动作", () => {
    const state = start();
    const world = readWorld(state);
    const result = searchAction(state, { budgetMs: 400, candidates: 4, horizonMs: 2000, stepMs: 500 });
    expect(result.action).not.toBeNull();
    if (!result.action) return;
    expect(result.plan.goal).toBeTruthy();
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(result.candidates.length).toBeGreaterThan(0);
    // 选出来的动作必须真的能执行（否则会触发引擎的无效音效）
    const applied = applyAction(state, world, result.action);
    expect(applied.ok).toBe(true);
  });

  it("预算收紧时仍然返回结果", () => {
    const state = start();
    const result = searchAction(state, { budgetMs: 1, candidates: 6, horizonMs: 2000, stepMs: 500 });
    expect(result.action).not.toBeNull();
    expect(result.reason.length).toBeGreaterThan(0);
  });
});
