import { describe, expect, it } from "vitest";
import { baseInfantryCells, getCell } from "../../game/board";
import { createInstantState, tick } from "../engine";
import type { InstantState } from "../engine";
import { computeFields } from "./influence";
import { bestKillPlan, defenderCells } from "./killTime";
import { evaluate } from "./evaluate";
import { readWorld } from "./world";

function start(): InstantState {
  const state = createInstantState(10, "red", 1);
  state.ap = 20;
  state.botAp = 20;
  return state;
}

describe("机器人：击杀时间", () => {
  it("开局双方都能找到可行方案，而且都还很慢", () => {
    const state = start();
    const world = readWorld(state);
    const mine = bestKillPlan(world, computeFields(world, "blue"), "blue");
    const theirs = bestKillPlan(world, computeFields(world, "red"), "red");
    expect(Number.isFinite(mine.seconds)).toBe(true);
    expect(Number.isFinite(theirs.seconds)).toBe(true);
    expect(mine.seconds).toBeGreaterThan(20);
    expect(theirs.seconds).toBeGreaterThan(20);
    expect(mine.defenders).toBe(defenderCells(world, "red").length);
    expect(mine.defenders).toBe(baseInfantryCells("red").length);
    expect(mine.strikes).toBeGreaterThan(0);
  });

  it("铁路已经铺到敌方大本营门口时，击杀时间掉到十几秒以内", () => {
    const state = start();
    const world = readWorld(state);
    const fields = computeFields(world, "blue");
    // 模拟铁路网已经铺通：把铺路代价清零
    fields.railCost.fill(0);
    const plan = bestKillPlan(world, fields, "blue");
    expect(plan.seconds).toBeLessThan(12);
    expect(plan.ap).toBeGreaterThan(0);
  });

  it("守军被清掉以后，击杀时间归零", () => {
    const state = start();
    for (const coord of baseInfantryCells("red")) {
      getCell(state.board, coord.row, coord.col).piece = null;
    }
    const world = readWorld(state);
    const plan = bestKillPlan(world, computeFields(world, "blue"), "blue");
    expect(plan.seconds).toBe(0);
    expect(plan.defenders).toBe(0);
  });
});

describe("机器人：评估", () => {
  it("开局局面接近均势，击杀时间双方都在几十秒量级", () => {
    const state = start();
    tick(state, 3000);
    const world = readWorld(state);
    const score = evaluate(world);
    expect(Math.abs(score.total)).toBeLessThan(25);
    expect(score.killTimeMine).toBeGreaterThan(15);
    expect(score.killTimeFoe).toBeGreaterThan(15);
    expect(Math.abs(score.material)).toBeLessThan(0.001);
  });

  it("打掉红方一个大本营步兵后，机器人的分数明显上升", () => {
    const state = start();
    tick(state, 3000);
    const before = evaluate(readWorld(state));
    getCell(state.board, baseInfantryCells("red")[0].row, 1).piece = null;
    const after = evaluate(readWorld(state));
    expect(after.total).toBeGreaterThan(before.total);
    expect(after.killTimeMine).toBeLessThan(before.killTimeMine);
  });
});
