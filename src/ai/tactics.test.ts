import { describe, expect, it } from "vitest";
import { getCell, makePiece } from "../game/board";
import { createGame, type GameState } from "../game/game";
import type { PieceType, Player } from "../game/types";
import { chooseBotMove } from "./bot";
import { applyBotMove, ALL_MECHANICS, type Mechanic } from "./moves";
import { chooseBotMoveWithDepth } from "./search";

/** 战术探针：构造「一步就能结束比赛」的局面，机器人必须找到制胜着法 */
function put(state: GameState, row: number, col: number, type: PieceType, owner: Player | null) {
  const piece = makePiece(type, owner);
  getCell(state.board, row, col).piece = piece;
  return piece;
}

/** 红方从大本营沿第 2 列下到第 8 行，再沿第 8 行一路铺步兵到 lastCol */
function redSupplyLine(state: GameState, lastCol: number): void {
  for (let row = 3; row <= 8; row += 1) put(state, row, 2, "infantry", "red");
  for (let col = 3; col <= lastCol; col += 1) put(state, 8, col, "infantry", "red");
}

const allUsed = () => new Set<Mechanic>(ALL_MECHANICS);

function playsWinning(pick: (state: GameState) => ReturnType<typeof chooseBotMove>, state: GameState): boolean {
  let current = state;
  for (let step = 0; step < 4 && !current.winner && current.currentPlayer === "red"; step += 1) {
    current = applyBotMove(current, pick(current));
  }
  return current.winner === "red";
}

describe("战术探针", () => {
  it("步兵贴着敌方仅剩的大本营步兵时直接爆炸获胜", () => {
    const state = createGame();
    redSupplyLine(state, 15);
    getCell(state.board, 9, 16).piece = null;
    expect(playsWinning((s) => chooseBotMove(s, allUsed()), state)).toBe(true);
    expect(playsWinning((s) => chooseBotMoveWithDepth(s, allUsed(), 3), state)).toBe(true);
  }, 30000);

  it("要塞 8 邻覆盖敌方两个大本营步兵格时直接展开获胜", () => {
    const state = createGame();
    redSupplyLine(state, 14);
    put(state, 8, 15, "fortress", "red").serial = 1;
    expect(playsWinning((s) => chooseBotMove(s, allUsed()), state)).toBe(true);
    expect(playsWinning((s) => chooseBotMoveWithDepth(s, allUsed(), 3), state)).toBe(true);
  }, 30000);
});
