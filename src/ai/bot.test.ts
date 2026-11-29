import { describe, expect, it } from "vitest";
import { getCell, makePiece } from "../game/board";
import {
  chooseAction,
  chooseOrientation,
  confirmDemolition,
  createGame,
  endTurn,
  handleCellClick,
  selectPiece,
} from "../game/game";
import type { GameState } from "../game/game";
import type { Piece, PieceType, Player } from "../game/types";
import { chooseBotMove } from "./bot";
import { ALL_MECHANICS, applyBotMove, clicksForMove, enumerateCandidates, mechanicOf } from "./moves";
import type { BotClick, Mechanic } from "./moves";

/** 往初始棋盘上直接摆棋子（绕过建造规则，用来构造测试局面） */
function stateWith(pieces: { row: number; col: number; type: PieceType; owner: Player; extra?: Partial<Piece> }[]): GameState {
  const state = createGame();
  for (const item of pieces) {
    const cell = getCell(state.board, item.row, item.col);
    const piece = makePiece(item.type, item.owner);
    if (item.extra) Object.assign(piece, item.extra);
    cell.piece = piece;
  }
  return state;
}

function setRail(state: GameState, row: number, col: number): void {
  getCell(state.board, row, col).railway = true;
}

/** 按 UI 点击顺序重放机器人点击序列（与 main.ts 的执行器同构） */
function replayClicks(state: GameState, clicks: BotClick[]): void {
  for (const click of clicks) {
    if (click.kind === "palette") selectPiece(state, click.choice);
    else if (click.kind === "cell") handleCellClick(state, click.coord);
    else if (click.kind === "action") chooseAction(state, click.option);
    else if (click.kind === "orientation") chooseOrientation(state, click.value);
    else if (click.kind === "demolishConfirm") confirmDemolition(state);
    else endTurn(state);
  }
}

/** 只比较局面本体，忽略提示语/历史栈/音效队列 */
function normalize(state: GameState): string {
  return JSON.stringify({
    board: state.board,
    currentPlayer: state.currentPlayer,
    turnUsed: state.turnUsed,
    demolitionUsed: state.demolitionUsed,
    firedArtillery: state.firedArtillery,
    movedArtillery: state.movedArtillery,
    winner: state.winner,
    serials: state.serials,
    hasPlaced: state.hasPlaced,
  });
}

function cloneState(state: GameState): GameState {
  return JSON.parse(JSON.stringify({ ...state, history: [] })) as GameState;
}

/** 在「只剩目标机制没被用过」的情况下，机器人应当主动选它 */
function expectBotPicks(state: GameState, target: Mechanic): void {
  const used = new Set<string>(ALL_MECHANICS.filter((item) => item !== target));
  const move = chooseBotMove(state, used);
  expect(mechanicOf(move)).toBe(target);
  // 该决策必须真的能通过点击序列执行出来
  const replay = cloneState(state);
  replayClicks(replay, clicksForMove(move));
  expect(normalize(replay)).not.toBe(normalize(state));
}

/** 所有机制里的「行动」候选是否被枚举到 */
function mechanicsOf(state: GameState): Set<string> {
  const found = new Set<string>();
  for (const move of enumerateCandidates(state)) {
    const mechanic = mechanicOf(move);
    if (mechanic) found.add(mechanic);
  }
  return found;
}

describe("机器人机制覆盖", () => {
  it("15 种机制清单固定", () => {
    expect(ALL_MECHANICS).toHaveLength(15);
    expect(new Set(ALL_MECHANICS).size).toBe(15);
  });

  it("开局能枚举出全部建造机制，以及步兵的爆炸 / 升级", () => {
    const found = mechanicsOf(createGame());
    for (const mechanic of ALL_MECHANICS.filter((item) => item.startsWith("build:"))) {
      expect(found.has(mechanic)).toBe(true);
    }
    expect(found.has("action:bomb")).toBe(true);
    expect(found.has("action:upgrade")).toBe(true);
  });

  it("会建步兵", () => {
    expectBotPicks(createGame(), "build:infantry");
  });

  it("会建屏障", () => {
    expectBotPicks(createGame(), "build:barrier");
  });

  it("会建要塞", () => {
    expectBotPicks(createGame(), "build:fortress");
  });

  it("会建炮兵", () => {
    expectBotPicks(createGame(), "build:artillery");
  });

  it("会建毒气发生器", () => {
    expectBotPicks(createGame(), "build:poison");
  });

  it("会铺铁路", () => {
    expectBotPicks(createGame(), "build:railway");
  });

  it("会爆炸（连自己人一起炸的那种）", () => {
    const state = stateWith([
      { row: 2, col: 2, type: "infantry", owner: "red" },
      { row: 2, col: 3, type: "infantry", owner: "red" },
      { row: 3, col: 3, type: "infantry", owner: "red" },
      { row: 4, col: 3, type: "infantry", owner: "red" },
      { row: 4, col: 4, type: "artillery", owner: "blue" },
      { row: 5, col: 3, type: "infantry", owner: "blue" },
    ]);
    expectBotPicks(state, "action:bomb");
    const after = applyBotMove(state, { kind: "action", option: "bomb", coord: { row: 4, col: 3 } });
    // 爆炸会清掉自己与上下左右
    expect(getCell(after.board, 4, 3).piece).toBeNull();
    expect(getCell(after.board, 4, 4).piece).toBeNull();
  });

  it("会展开要塞", () => {
    const state = stateWith([
      { row: 3, col: 2, type: "infantry", owner: "red" },
      { row: 3, col: 3, type: "fortress", owner: "red", extra: { serial: 1 } },
      { row: 2, col: 3, type: "infantry", owner: "blue" },
      { row: 4, col: 3, type: "infantry", owner: "blue" },
    ]);
    expectBotPicks(state, "action:expand");
    const after = applyBotMove(state, { kind: "action", option: "expand", coord: { row: 3, col: 3 } });
    // 展开会清空八邻域：己方步兵与两个敌方步兵都被清掉，四方向改长屏障
    expect(getCell(after.board, 2, 3).piece?.type).toBe("barrier");
    expect(getCell(after.board, 4, 3).piece?.type).toBe("barrier");
    expect(getCell(after.board, 3, 2).piece?.type).toBe("barrier");
    expect(getCell(after.board, 3, 3).piece?.type).toBe("fortress");
    expect(getCell(after.board, 3, 3).piece?.expanded).toBe(true);
  });

  it("会开炮", () => {
    const state = stateWith([
      { row: 2, col: 2, type: "artillery", owner: "red", extra: { orientation: "horizontal" } },
      { row: 2, col: 4, type: "infantry", owner: "blue" },
    ]);
    expectBotPicks(state, "action:fire");
    const after = applyBotMove(state, { kind: "action", option: "fire", coord: { row: 2, col: 2 }, target: { row: 2, col: 4 } });
    expect(getCell(after.board, 2, 4).piece).toBeNull();
    expect(after.firedArtillery).toContain("2,2");
  });

  it("会转向炮兵", () => {
    const state = stateWith([
      { row: 2, col: 2, type: "artillery", owner: "red", extra: { orientation: "horizontal" } },
      { row: 2, col: 1, type: "infantry", owner: "red" },
    ]);
    expectBotPicks(state, "action:turn");
    const after = applyBotMove(state, { kind: "action", option: "turn", coord: { row: 2, col: 2 }, orientation: "vertical" });
    expect(getCell(after.board, 2, 2).piece?.orientation).toBe("vertical");
  });

  it("移动后的免费转向只有一次，不会无限转向", () => {
    const state = stateWith([
      { row: 1, col: 1, type: "infantry", owner: "red" },
      { row: 2, col: 2, type: "artillery", owner: "red", extra: { orientation: "horizontal" } },
    ]);
    setRail(state, 2, 2);
    setRail(state, 2, 3);
    let next = applyBotMove(state, { kind: "action", option: "move", coord: { row: 2, col: 2 }, target: { row: 2, col: 3 } });
    expect(enumerateCandidates(next).some((m) => m.kind === "action" && m.option === "turn")).toBe(true);
    next = applyBotMove(next, { kind: "action", option: "turn", coord: { row: 2, col: 3 }, orientation: "vertical" });
    expect(getCell(next.board, 2, 3).piece?.orientation).toBe("vertical");
    expect(enumerateCandidates(next).some((m) => m.kind === "action" && m.option === "turn")).toBe(false);
  });

  it("不会炮击自己的单位", () => {
    const state = stateWith([
      { row: 2, col: 2, type: "artillery", owner: "red", extra: { orientation: "horizontal" } },
      { row: 2, col: 4, type: "fortress", owner: "red" },
    ]);
    const ownTargets = enumerateCandidates(state).filter(
      (m) => m.kind === "action" && m.option === "fire" && m.target && getCell(state.board, m.target.row, m.target.col).piece?.owner === "red",
    );
    expect(ownTargets).toEqual([]);
  });

  it("会沿铁路移动炮兵", () => {
    const state = stateWith([
      { row: 1, col: 1, type: "infantry", owner: "red" },
      { row: 2, col: 2, type: "artillery", owner: "red", extra: { orientation: "horizontal" } },
    ]);
    setRail(state, 2, 2);
    setRail(state, 2, 3);
    expectBotPicks(state, "action:move");
    const after = applyBotMove(state, { kind: "action", option: "move", coord: { row: 2, col: 2 }, target: { row: 2, col: 3 } });
    expect(getCell(after.board, 2, 3).piece?.type).toBe("artillery");
    expect(getCell(after.board, 2, 2).piece).toBeNull();
    expect(after.turnUsed).toBe(true);
  });

  it("会转向毒气发生器", () => {
    const state = stateWith([
      { row: 1, col: 2, type: "poison", owner: "red", extra: { facing: "up", gasBlocked: true, gasTurnReady: true, gasActive: true, gasCells: [] } },
    ]);
    expectBotPicks(state, "action:turnGas");
    const after = applyBotMove(state, { kind: "action", option: "turnGas", coord: { row: 1, col: 2 }, orientation: "right" });
    expect(getCell(after.board, 1, 2).piece?.facing).toBe("right");
  });

  it("会把步兵升级为工兵", () => {
    expectBotPicks(createGame(), "action:upgrade");
    const state = createGame();
    const after = applyBotMove(state, { kind: "action", option: "upgrade", coord: { row: 2, col: 1 } });
    expect(getCell(after.board, 2, 1).piece?.type).toBe("sapper");
    expect(after.turnUsed).toBe(true);
  });

  it("会拆铁路", () => {
    const state = stateWith([{ row: 2, col: 2, type: "sapper", owner: "red" }]);
    setRail(state, 2, 3);
    expectBotPicks(state, "action:demolishRail");
    const after = applyBotMove(state, { kind: "action", option: "demolishRail", coord: { row: 2, col: 2 }, target: { row: 2, col: 3 } });
    expect(getCell(after.board, 2, 3).railway).toBe(false);
    expect(after.demolitionUsed).toBe(true);
    expect(after.turnUsed).toBe(false);
  });

  it("会拆屏障", () => {
    const state = stateWith([{ row: 2, col: 2, type: "sapper", owner: "red" }]);
    expectBotPicks(state, "action:demolishBarrier");
    const after = applyBotMove(state, { kind: "action", option: "demolishBarrier", coord: { row: 2, col: 2 }, target: { row: 1, col: 1 } });
    expect(getCell(after.board, 1, 1).piece).toBeNull();
    expect(after.demolitionUsed).toBe(true);
  });
});

describe("机器人点击序列与引擎推演等价", () => {
  it("所有候选的 clicksForMove 重放结果与 applyBotMove 一致", () => {
    const state = stateWith([
      { row: 2, col: 2, type: "infantry", owner: "red" },
      { row: 2, col: 3, type: "artillery", owner: "red", extra: { orientation: "horizontal" } },
      { row: 3, col: 3, type: "sapper", owner: "red" },
      { row: 3, col: 2, type: "fortress", owner: "red", extra: { serial: 1 } },
      { row: 1, col: 2, type: "poison", owner: "red", extra: { facing: "up", gasActive: true, gasCells: [] } },
      { row: 3, col: 4, type: "infantry", owner: "blue" },
      { row: 5, col: 5, type: "infantry", owner: "blue" },
      { row: 6, col: 5, type: "fortress", owner: "blue", extra: { serial: 1 } },
    ]);
    setRail(state, 2, 2);
    setRail(state, 2, 4);
    setRail(state, 3, 3);
    setRail(state, 3, 5);
    const candidates = enumerateCandidates(state).slice(0, 60);
    expect(candidates.length).toBeGreaterThan(30);
    for (const move of candidates) {
      const viaApply = applyBotMove(state, move);
      const viaClicks = cloneState(state);
      replayClicks(viaClicks, clicksForMove(move));
      expect(normalize(viaClicks)).toBe(normalize(viaApply));
    }
  });
});

describe("机器人自战冒烟", () => {
  it("连续决策 20 步不抛错，并且能把机制用起来", () => {
    let state = createGame();
    const used = new Set<string>();
    for (let step = 0; step < 20; step += 1) {
      if (state.winner) break;
      const move = chooseBotMove(state, used);
      const mechanic = mechanicOf(move);
      if (mechanic) used.add(mechanic);
      state = applyBotMove(state, move);
    }
    expect(used.size).toBeGreaterThan(0);
    expect(state.currentPlayer === "red" || state.currentPlayer === "blue").toBe(true);
  });
});
