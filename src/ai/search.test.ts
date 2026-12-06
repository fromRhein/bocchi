import { describe, expect, it } from "vitest";
import { getCell, makePiece } from "../game/board";
import { createGame } from "../game/game";
import type { GameState } from "../game/game";
import type { Piece, PieceType, Player } from "../game/types";
import { chooseBotMove } from "./bot";
import { applyBotMove } from "./moves";
import { attackPlanScore } from "./plan";
import { budgetFor, chooseBotMoveWithDepth, chooseBotTurnPlan, searchStats } from "./search";

function stateWith(
  pieces: { row: number; col: number; type: PieceType; owner: Player; extra?: Partial<Piece> }[],
): GameState {
  const state = createGame();
  for (const item of pieces) {
    const piece = makePiece(item.type, item.owner);
    if (item.extra) Object.assign(piece, item.extra);
    getCell(state.board, item.row, item.col).piece = piece;
  }
  return state;
}

function supplyOf(...coords: { row: number; col: number }[]): Set<string> {
  return new Set(coords.map((coord) => coord.row + "," + coord.col));
}

describe("进攻计划", () => {
  it("步兵离敌方大本营越近，计划分越高", () => {
    const near = stateWith([{ row: 8, col: 15, type: "infantry", owner: "red" }]);
    const far = stateWith([{ row: 2, col: 2, type: "infantry", owner: "red" }]);
    const nearScore = attackPlanScore(near, "red", supplyOf({ row: 8, col: 15 }));
    const farScore = attackPlanScore(far, "red", supplyOf({ row: 2, col: 2 }));
    expect(nearScore).toBeGreaterThan(farScore);
  });

  it("炮口对着敌方大本营时计划分更高", () => {
    const aimed = stateWith([
      { row: 8, col: 14, type: "artillery", owner: "red", extra: { orientation: "horizontal" } },
    ]);
    const away = stateWith([
      { row: 8, col: 14, type: "artillery", owner: "red", extra: { orientation: "vertical" } },
    ]);
    const supply = supplyOf({ row: 8, col: 14 });
    expect(attackPlanScore(aimed, "red", supply)).toBeGreaterThan(attackPlanScore(away, "red", supply));
  });

  it("毒气朝敌方大本营蔓延时计划分更高", () => {
    const toward = stateWith([
      {
        row: 8,
        col: 12,
        type: "poison",
        owner: "red",
        extra: { facing: "right", gasCells: [], gasBlocked: false },
      },
    ]);
    const away = stateWith([
      {
        row: 8,
        col: 12,
        type: "poison",
        owner: "red",
        extra: { facing: "up", gasCells: [], gasBlocked: false },
      },
    ]);
    const supply = supplyOf({ row: 8, col: 12 });
    expect(attackPlanScore(toward, "red", supply)).toBeGreaterThan(attackPlanScore(away, "red", supply));
  });
});

describe("搜索深度", () => {
  it("depth=1 与一层贪心完全一致", () => {
    const state = createGame();
    const used = new Set<string>();
    const greedy = chooseBotMove(state, used as Set<never>);
    const search = chooseBotMoveWithDepth(state, used as Set<never>, 1);
    expect(JSON.stringify(search)).toBe(JSON.stringify(greedy));
  });

  it("思考时间 1/3/5 秒都能给出合法整回合计划，并且不超过时间预算", () => {
    const state = createGame();
    for (const thinkMs of [1000, 3000, 5000]) {
      const plan = chooseBotTurnPlan(state, new Set(), thinkMs, Math.random);
      expect(plan.length).toBeGreaterThan(0);
      let next = state;
      for (const move of plan) next = applyBotMove(next, move);
      expect(next.currentPlayer).toBe("blue");
      expect(JSON.stringify(next.board)).not.toBe(JSON.stringify(state.board));
      expect(searchStats.lastDepth).toBeGreaterThanOrEqual(1);
      expect(searchStats.elapsedMs).toBeGreaterThanOrEqual(thinkMs * 0.8);
      expect(searchStats.elapsedMs).toBeLessThan(budgetFor(thinkMs) + 1200);
    }
  }, 60000);

  it("带随机源时开局不总是同一步", () => {
    const state = createGame();
    const seen = new Set<string>();
    // 6 次在 CI 上偶发全部撞到同一候选（近似最佳集合较小时概率不低）；多采几轮降低假阴性
    for (let index = 0; index < 12; index += 1) {
      seen.add(JSON.stringify(chooseBotTurnPlan(state, new Set(), 1000, Math.random)));
    }
    expect(seen.size).toBeGreaterThan(1);
  }, 30000);

  it("同一局面、同样深度下结果确定", () => {
    const state = createGame();
    const first = chooseBotTurnPlan(state, new Set(), 1000);
    const second = chooseBotTurnPlan(state, new Set(), 1000);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  }, 15000);

  it("小棋盘也要在 1 秒内完成至少一层搜索", () => {
    const state = createGame(8);
    const plan = chooseBotTurnPlan(state, new Set(), 1000);
    expect(plan.length).toBeGreaterThan(0);
    expect(searchStats.lastDepth).toBeGreaterThanOrEqual(1);
  }, 15000);
});
