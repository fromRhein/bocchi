import { describe, expect, it } from "vitest";
import { baseInfantryCells, getCell } from "../../game/board";
import type { PieceType, Player } from "../../game/types";
import { clockOf, createInstantState, type InstantState } from "../engine";
import { computeFields } from "./influence";
import { enumerateActions } from "./legal";
import { reflexActions } from "./reflex";
import { readWorld } from "./world";

function start(): InstantState {
  const state = createInstantState(10, "red", 1);
  state.ap = 20;
  state.botAp = 20;
  state.time = 20000;
  return state;
}

function place(state: InstantState, type: PieceType, owner: Player, row: number, col: number) {
  const cell = getCell(state.board, row, col);
  cell.piece = { type, owner, hp: type === "fortress" ? 2 : 1 };
  const clock = clockOf(state, cell.piece);
  clock.readyAt = 0;
  clock.builtAt = 0;
  clock.supplied = true;
  return cell.piece;
}

function decide(state: InstantState) {
  const world = readWorld(state);
  return reflexActions(state, world, { fields: computeFields(world, world.me) });
}

describe("机器人：反射层", () => {
  it("开局没有紧急事项，不瞎动", () => {
    const state = start();
    const decision = decide(state);
    expect(decision.actions).toEqual([]);
    // 但合法性枚举本身是有动作的（大本营步兵随时能炸）
    expect(enumerateActions(state, readWorld(state)).some((a) => a.kind === "bomb")).toBe(true);
  });

  it("大本营被清掉一格后立刻补建", () => {
    const state = start();
    const slot = baseInfantryCells("blue")[0];
    getCell(state.board, slot.row, slot.col).piece = null;
    const decision = decide(state);
    expect(decision.actions.length).toBe(1);
    const action = decision.actions[0];
    expect(action.kind).toBe("build");
    if (action.kind === "build") {
      expect(action.choice).toBe("infantry");
      expect(action.coord).toEqual(slot);
    }
  });

  it("敌方步兵贴身就炸掉它", () => {
    const state = start();
    // 我方步兵要站在补给内（大本营 8 邻），敌步兵再贴到它旁边；
    // 落点旁边不能有自己人，否则“炸敌人 + 顺手炸自己”不划算，反射层会拒绝
    place(state, "infantry", "blue", 7, 15);
    place(state, "infantry", "red", 6, 15);
    const decision = decide(state);
    expect(
      decision.actions.some((a) => a.kind === "bomb" && a.coord.row === 7 && a.coord.col === 15),
    ).toBe(true);
  });

  it("绝不炸掉最后一个大本营步兵", () => {
    const state = start();
    const slots = baseInfantryCells("blue");
    getCell(state.board, slots[0].row, slots[0].col).piece = null;
    // 只剩 slots[1] 上的大本营步兵，敌人贴上来
    place(state, "infantry", "red", slots[1].row, slots[1].col - 1);
    const decision = decide(state);
    const suicide = decision.actions.some(
      (a) => a.kind === "bomb" && a.coord.row === slots[1].row && a.coord.col === slots[1].col,
    );
    expect(suicide).toBe(false);
  });

  it("炮兵优先打大本营步兵", () => {
    const state = start();
    // 炮兵建在自己补给内（大本营斜上方），敌步兵走进它的纵向火力区
    const artillery = place(state, "artillery", "blue", 7, 15);
    artillery.orientation = "vertical";
    place(state, "infantry", "red", 5, 15);
    const decision = decide(state);
    expect(decision.actions.some((a) => a.kind === "fire")).toBe(true);
  });
});
