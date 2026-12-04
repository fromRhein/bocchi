import { describe, expect, it } from "vitest";
import { baseInfantryCells, coordKey } from "../../game/board";
import type { BuildChoice, Coord } from "../../game/types";
import { BUILD_TIME, createInstantState, placeAt, placeableCells, tick } from "../engine";
import type { InstantState } from "../engine";
import { computeFields } from "./influence";
import { applyAction, enumerateActions } from "./legal";
import { baseInfantryHeld, readWorld, suppliedAt } from "./world";

function start(): InstantState {
  const state = createInstantState(10, "red", 1);
  state.ap = 20;
  state.botAp = 20;
  return state;
}

function buildCoords(state: InstantState, choice: BuildChoice): string[] {
  return enumerateActions(state, readWorld(state)).flatMap((action) =>
    action.kind === "build" && action.choice === choice ? [coordKey(action.coord)] : [],
  );
}

describe("机器人：世界快照", () => {
  it("读出格子、双方补给与大本营步兵", () => {
    const state = start();
    const world = readWorld(state);
    expect(world.rows).toBe(10);
    expect(world.cols).toBe(16);
    expect(world.cells.length).toBe(160);
    expect(world.adj8[0]!.length).toBeGreaterThan(0);
    // 机器人执 botSide（人类执红，所以机器人执蓝）
    expect(world.me).toBe("blue");
    expect(world.foe).toBe("red");
    expect(world.baseInfantry.blue.length).toBe(baseInfantryCells("blue").length);
    expect(baseInfantryHeld(world, "blue")).toBe(baseInfantryCells("blue").length);
    expect(baseInfantryHeld(world, "red")).toBe(baseInfantryCells("red").length);
    expect(suppliedAt(world, "blue", world.baseInfantry.blue[0]!)).toBe(true);
    expect(suppliedAt(world, "blue", world.baseInfantry.red[0]!)).toBe(false);
  });
});

describe("机器人：代价场", () => {
  it("己方补给内补给代价为 0，铺一格铁路只要 1 点，远端代价单调更大", () => {
    const state = start();
    const world = readWorld(state);
    const fields = computeFields(world, world.me);
    const home = world.baseInfantry[world.me][0]!;
    expect(fields.supplyCost[home]).toBe(0);
    // 大本营步兵格自己能承载铁路，且已在补给内：铺一格就够了
    expect(fields.railCost[home]).toBe(1);
    const farSide = world.baseInfantry[world.foe][0]!;
    expect(Number.isFinite(fields.supplyCost[farSide])).toBe(true);
    expect(fields.supplyCost[farSide]!).toBeGreaterThan(fields.supplyCost[home]!);
  });

  it("初始没有炮兵，因此双方火力覆盖都是 0", () => {
    const world = readWorld(start());
    const fields = computeFields(world, world.me);
    for (const value of fields.fireDanger) expect(value).toBe(0);
    for (const value of fields.allyFire) expect(value).toBe(0);
  });
});

describe("机器人：合法动作集", () => {
  it("开局只有建造与大本营步兵的爆炸，且步兵可建格与引擎完全一致", () => {
    const state = start();
    const actions = enumerateActions(state, readWorld(state));
    expect(actions.some((action) => action.kind === "fire")).toBe(false);
    expect(actions.some((action) => action.kind === "move")).toBe(false);
    expect(actions.some((action) => action.kind === "expand")).toBe(false);
    // 开局确实有爆炸可选：大本营里的步兵随时能炸
    expect(actions.some((action) => action.kind === "bomb")).toBe(true);
    expect(actions.some((action) => action.kind === "build" && action.choice === "railway")).toBe(true);
    const mine = buildCoords(state, "infantry").sort();
    const engineSide = placeableCells(state, "blue", "infantry").map(coordKey).sort();
    expect(mine).toEqual(engineSide);
  });

  it("建造扣行动点，建成后步兵可以爆炸", () => {
    const state = start();
    const build = enumerateActions(state, readWorld(state)).find(
      (action) => action.kind === "build" && action.choice === "infantry",
    );
    expect(build).toBeDefined();
    const result = applyAction(state, readWorld(state), build!);
    expect(result.ok).toBe(true);
    expect(state.botAp).toBeCloseTo(18, 5);
    tick(state, BUILD_TIME.infantry + 10);
    const after = enumerateActions(state, readWorld(state));
    expect(after.some((action) => action.kind === "bomb")).toBe(true);
  });

  it("站在己方铁路上的步兵可以沿铁路移动", () => {
    const state = start();
    const railCells = placeableCells(state, "blue", "railway");
    let pair: [Coord, Coord] | null = null;
    for (const first of railCells) {
      const near = railCells.find(
        (cell) => Math.abs(cell.row - first.row) + Math.abs(cell.col - first.col) === 1,
      );
      if (near) {
        pair = [first, near];
        break;
      }
    }
    expect(pair).not.toBeNull();
    expect(placeAt(state, "blue", "railway", pair![0], "horizontal", "up").ok).toBe(true);
    expect(placeAt(state, "blue", "railway", pair![1], "horizontal", "up").ok).toBe(true);
    expect(placeAt(state, "blue", "infantry", pair![0], "horizontal", "up").ok).toBe(true);
    tick(state, BUILD_TIME.infantry + 10);
    const moves = enumerateActions(state, readWorld(state)).filter(
      (action) => action.kind === "move",
    );
    expect(moves.length).toBeGreaterThan(0);
  });

  it("铁路候选可以只给一个目标格，null 时不产生铁路", () => {
    const state = start();
    const world = readWorld(state);
    const rails = placeableCells(state, "blue", "railway");
    expect(rails.length).toBeGreaterThan(0);
    const target = rails[0]!;
    const none = enumerateActions(state, world, null).filter(
      (action) => action.kind === "build" && action.choice === "railway",
    );
    expect(none).toEqual([]);
    const one = enumerateActions(state, world, target).filter(
      (action) => action.kind === "build" && action.choice === "railway",
    );
    expect(one).toHaveLength(1);
    expect(one[0]!.kind === "build" ? one[0]!.coord : null).toEqual(target);
  });

  it("工兵升级只在邻格有可拆目标时出现", () => {
    const state = start();
    const unit = { row: 8, col: 12 };
    const target = { row: 7, col: 12 };
    for (let col = 12; col <= 15; col += 1) state.board[7]![col - 1]!.railway = true;
    state.board[unit.row - 1]![unit.col - 1]!.piece = { type: "infantry", owner: "blue", hp: 1 };
    state.board[target.row - 1]![target.col - 1]!.railway = true;
    state.board[target.row - 1]![target.col - 1]!.piece = { type: "infantry", owner: "red", hp: 1 };
    const withTarget = enumerateActions(state, readWorld(state)).filter(
      (action) => action.kind === "upgrade" && action.coord.row === unit.row && action.coord.col === unit.col,
    );
    expect(withTarget).toHaveLength(1);
    state.board[target.row - 1]![target.col - 1]!.piece = null;
    const without = enumerateActions(state, readWorld(state)).filter(
      (action) => action.kind === "upgrade" && action.coord.row === unit.row && action.coord.col === unit.col,
    );
    expect(without).toEqual([]);
  });

  it("暂停时不产生任何动作", () => {
    const state = start();
    state.paused = true;
    expect(enumerateActions(state, readWorld(state))).toEqual([]);
  });
});
