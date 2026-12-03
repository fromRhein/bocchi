import { describe, expect, it } from "vitest";
import { getCell } from "../../game/board";
import type { Player } from "../../game/types";
import {
  bomb,
  createInstantState,
  placeAt,
  placeableCells,
  tick,
  type InstantState,
} from "../engine";
import type { BotAction } from "./legal";
import { applySimAction, cloneSim, createSim, tickSim, type SimState } from "./simulate";
import { readWorld } from "./world";

const ME: Player = "blue";

function start(): InstantState {
  const state = createInstantState(10, "red", 1);
  state.ap = 20;
  state.botAp = 20;
  return state;
}

/** 棋盘指纹：铁路、毒气、棋子归属与种类 */
function fingerprint(board: InstantState["board"], rows: number, cols: number): string {
  const parts: string[] = [];
  for (let row = 1; row <= rows; row++) {
    for (let col = 1; col <= cols; col++) {
      const cell = getCell(board, row, col);
      const owner = cell.piece ? cell.piece.owner ?? "?" : "";
      const type = cell.piece ? cell.piece.type : "";
      parts.push((cell.railway ? "R" : "-") + (cell.gas ?? "") + owner + type);
    }
  }
  return parts.join("|");
}

function compare(state: InstantState, sim: SimState): void {
  expect(fingerprint(sim.board, sim.rows, sim.cols)).toBe(
    fingerprint(state.board, state.rows, state.board[0].length),
  );
  expect(sim.ap[ME]).toBeCloseTo(state.botAp, 5);
}

function advance(state: InstantState, sim: SimState, ms: number): void {
  tick(state, ms);
  tickSim(sim, ms);
  compare(state, sim);
}

type BuildAction = Extract<BotAction, { kind: "build" }>;

function buildAction(state: InstantState, choice: "infantry" | "poison"): BuildAction | null {
  const coord = placeableCells(state, ME, choice)[0];
  if (!coord) return null;
  return { kind: "build", choice, coord, orientation: "horizontal", facing: "left" };
}

function bothBuild(state: InstantState, sim: SimState, action: BuildAction, facing: "left" | "up"): void {
  const engineResult = placeAt(state, ME, action.choice, action.coord, action.orientation, facing);
  const simResult = applySimAction(sim, ME, action);
  expect({ ok: simResult }).toEqual({ ok: engineResult.ok });
  compare(state, sim);
}

describe("机器人：前向模型与引擎一致", () => {
  it("造步兵：建造过程、完成时间与扣点一致", () => {
    const state = start();
    const sim = createSim(readWorld(state));
    const action = buildAction(state, "infantry");
    expect(action).not.toBeNull();
    if (!action) return;
    bothBuild(state, sim, action, "up");
    advance(state, sim, 1100);
    // 确认真的建出来了
    const world = readWorld(state);
    expect(world.cells.filter((cell) => cell.type === "infantry" && cell.owner === ME).length).toBe(3);
  });

  it("毒气发生器：蔓延与消散的时序一致", () => {
    const state = start();
    const sim = createSim(readWorld(state));
    const action = buildAction(state, "poison");
    expect(action).not.toBeNull();
    if (!action) return;
    bothBuild(state, sim, action, "left");
    for (const ms of [1100, 3000, 3000, 3000]) advance(state, sim, ms);
    const gasCells = readWorld(state).cells.filter((cell) => cell.gas !== null).length;
    expect(gasCells).toBeGreaterThan(0);
  });

  it("步兵爆炸：清格与清理铁路的效果一致", () => {
    const state = start();
    const sim = createSim(readWorld(state));
    const action = buildAction(state, "infantry");
    expect(action).not.toBeNull();
    if (!action) return;
    bothBuild(state, sim, action, "up");
    advance(state, sim, 1100);

    // 在它脚下铺一格铁路，再引爆：铁路应该一起没
    const railOk = placeAt(state, ME, "railway", action.coord, "horizontal", "up").ok;
    const railAction: BuildAction = { kind: "build", choice: "railway", coord: action.coord, orientation: "horizontal", facing: "up" };
    expect({ ok: applySimAction(sim, ME, railAction) }).toEqual({ ok: railOk });
    compare(state, sim);
    expect(getCell(state.board, action.coord.row, action.coord.col).railway).toBe(true);

    const bombAction: Extract<BotAction, { kind: "bomb" }> = { kind: "bomb", coord: action.coord };
    const engineBomb = bomb(state, ME, action.coord).ok;
    expect(engineBomb).toBe(true);
    expect(applySimAction(sim, ME, bombAction)).toBe(true);
    compare(state, sim);
    expect(getCell(state.board, action.coord.row, action.coord.col).piece).toBeNull();
    expect(getCell(state.board, action.coord.row, action.coord.col).railway).toBe(false);
  });

  it("克隆出来的模拟状态互不影响", () => {
    const state = start();
    const sim = createSim(readWorld(state));
    const copy = cloneSim(sim);
    const world = readWorld(state);
    const target = world.cells.find((cell) => cell.type === "infantry" && cell.owner === ME);
    expect(target).toBeDefined();
    if (!target) return;
    const original = getCell(sim.board, target.row, target.col);
    expect(original.piece).not.toBeNull();
    getCell(copy.board, target.row, target.col).piece = null;
    expect(original.piece).not.toBeNull();
    copy.ap.blue = 999;
    expect(sim.ap.blue).toBeCloseTo(20, 5);
  });
});
