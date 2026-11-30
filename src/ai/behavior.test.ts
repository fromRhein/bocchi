import { describe, expect, it } from "vitest";
import { getCell, makePiece } from "../game/board";
import { createGame, type GameState } from "../game/game";
import type { PieceType, Player } from "../game/types";
import { moveRank } from "./rank";
import { ALL_MECHANICS, enumerateCandidates, type Mechanic } from "./moves";
import { chooseBotTurnPlan } from "./search";

function put(state: GameState, row: number, col: number, type: PieceType, owner: Player | null, extra: Record<string, unknown> = {}): void {
  const piece = makePiece(type, owner);
  Object.assign(piece, extra);
  getCell(state.board, row, col).piece = piece;
}

function redLine(state: GameState, row: number, from: number, to: number): void {
  const step = from <= to ? 1 : -1;
  for (let col = from; col !== to + step; col += step) put(state, row, col, "infantry", "red");
}

const allUsed = () => new Set<Mechanic>(ALL_MECHANICS);

describe("R20 机器人行为回归", () => {
  it("根候选会按离敌方大本营的距离排序，前线落点不会被行优先截掉", () => {
    const state = createGame();
    state.currentPlayer = "red";
    redLine(state, 2, 2, 11);
    put(state, 3, 11, "infantry", "red");
    put(state, 4, 10, "infantry", "red");
    const cells = enumerateCandidates(state)
      .filter((move) => move.kind === "build" && move.choice === "infantry")
      .flatMap((move) => (move.kind === "build" ? [move.coord.row + "," + move.coord.col] : []));
    expect(cells).toContain("4,11");
    expect(cells).toContain("5,11");
  });

  it("毒气转向：所有方向都会糊到己方单位时不转向", () => {
    const state = createGame();
    state.currentPlayer = "red";
    for (let row = 1; row <= 9; row += 1) {
      for (let col = 1; col <= 10; col += 1) {
        if (row !== 5 || col !== 5) put(state, row, col, "infantry", "red");
      }
    }
    put(state, 5, 5, "poison", "red", { facing: "right", gasTurnReady: true });
    const turns = enumerateCandidates(state).filter(
      (move) => move.kind === "action" && move.option === "turnGas",
    );
    expect(turns.length).toBeGreaterThan(0);
    for (const turn of turns) expect(moveRank(state, turn)).toBe(-5);
  });

  it("毒气转向：新方向能压到敌方大本营时会给出很高的排序分", () => {
    const state = createGame();
    state.currentPlayer = "red";
    redLine(state, 2, 2, 13);
    for (let row = 3; row <= 8; row += 1) put(state, row, 13, "infantry", "red");
    put(state, 8, 13, "poison", "red", { facing: "up", gasTurnReady: true });
    put(state, 8, 14, "infantry", "red");
    put(state, 8, 15, "infantry", "red");
    const turns = enumerateCandidates(state).filter(
      (move) => move.kind === "action" && move.option === "turnGas",
    );
    expect(turns.some((turn) => moveRank(state, turn) > 50)).toBe(true);
  });

  it("炮口下有敌人时，整回合计划会优先开炮", () => {
    const state = createGame();
    state.currentPlayer = "red";
    redLine(state, 2, 2, 8);
    put(state, 3, 8, "infantry", "red");
    put(state, 4, 8, "artillery", "red", { orientation: "horizontal", hp: 2 });
    put(state, 4, 10, "infantry", "blue");
    const plan = chooseBotTurnPlan(state, allUsed(), 1000);
    expect(plan.some((move) => move.kind === "action" && move.option === "fire" && move.target?.row === 4 && move.target?.col === 10)).toBe(true);
  }, 30000);
});
