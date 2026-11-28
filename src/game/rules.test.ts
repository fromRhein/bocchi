import { describe, expect, it } from "vitest";
import { createInitialBoard, getCell } from "./board";
import { canPlacePiece, canPlaceRailway, getPlaceableCells } from "./rules";
import { clickCell, createGame, selectPiece } from "./game";

describe("初始棋盘", () => {
  it("红方大本营在左上、蓝方在右下，形状为 屏障-步兵-步兵-屏障", () => {
    const board = createInitialBoard();

    expect(getCell(board, 1, 1).piece).toEqual({ type: "barrier", owner: null });
    expect(getCell(board, 1, 2).piece).toEqual({ type: "infantry", owner: "red" });
    expect(getCell(board, 1, 3).piece).toEqual({ type: "infantry", owner: "red" });
    expect(getCell(board, 1, 4).piece).toEqual({ type: "barrier", owner: null });

    expect(getCell(board, 16, 7).piece).toEqual({ type: "barrier", owner: null });
    expect(getCell(board, 16, 8).piece).toEqual({ type: "infantry", owner: "blue" });
    expect(getCell(board, 16, 9).piece).toEqual({ type: "infantry", owner: "blue" });
    expect(getCell(board, 16, 10).piece).toEqual({ type: "barrier", owner: null });
  });

  it("开局只有 8 枚棋子", () => {
    const board = createInitialBoard();
    const count = board.flat().filter((cell) => cell.piece !== null).length;
    expect(count).toBe(8);
  });
});

describe("建造条件", () => {
  it("己方步兵接壤的空格可以建造", () => {
    const board = createInitialBoard();
    expect(canPlacePiece(board, "infantry", "red", { row: 2, col: 2 })).toBe(true);
    expect(canPlacePiece(board, "barrier", "red", { row: 2, col: 2 })).toBe(true);
    expect(canPlacePiece(board, "fortress", "red", { row: 2, col: 2 })).toBe(true);
  });

  it("没有己方步兵接壤时不能建造", () => {
    const board = createInitialBoard();
    expect(canPlacePiece(board, "infantry", "red", { row: 5, col: 5 })).toBe(false);
  });

  it("不能借用敌方步兵的接壤范围", () => {
    const board = createInitialBoard();
    // (15,8) 与蓝方步兵 (16,8) 接壤，但红方不能在此建造
    expect(canPlacePiece(board, "infantry", "red", { row: 15, col: 8 })).toBe(false);
    expect(canPlacePiece(board, "infantry", "blue", { row: 15, col: 8 })).toBe(true);
  });

  it("已被棋子占用的格子不能再放", () => {
    const board = createInitialBoard();
    expect(canPlacePiece(board, "infantry", "red", { row: 1, col: 1 })).toBe(false);
  });

  it("铁路格只能建造步兵", () => {
    const board = createInitialBoard();
    getCell(board, 2, 2).railway = true;
    expect(canPlacePiece(board, "infantry", "red", { row: 2, col: 2 })).toBe(true);
    expect(canPlacePiece(board, "barrier", "red", { row: 2, col: 2 })).toBe(false);
  });

  it("可落格列表只包含己方步兵接壤的空格", () => {
    const board = createInitialBoard();
    const cells = getPlaceableCells(board, "infantry", "red");
    expect(cells.some((c) => c.row === 2 && c.col === 2)).toBe(true);
    expect(cells.some((c) => c.row === 7 && c.col === 7)).toBe(false);
  });
});

describe("铁路铺设", () => {
  it("三格连通且每格接壤己方步兵时可以铺", () => {
    const board = createInitialBoard();
    const cells = [
      { row: 2, col: 1 },
      { row: 2, col: 2 },
      { row: 2, col: 3 },
    ];
    expect(canPlaceRailway(board, "red", cells)).toBe(true);
  });

  it("三格不连通时不能铺", () => {
    const board = createInitialBoard();
    const cells = [
      { row: 2, col: 2 },
      { row: 2, col: 4 },
      { row: 2, col: 5 },
    ];
    expect(canPlaceRailway(board, "red", cells)).toBe(false);
  });

  it("不接壤己方步兵时不能铺", () => {
    const board = createInitialBoard();
    const cells = [
      { row: 5, col: 5 },
      { row: 5, col: 6 },
      { row: 5, col: 7 },
    ];
    expect(canPlaceRailway(board, "red", cells)).toBe(false);
  });

  it("格数不是三格时不能铺", () => {
    const board = createInitialBoard();
    expect(canPlaceRailway(board, "red", [{ row: 2, col: 1 }, { row: 2, col: 2 }])).toBe(false);
  });

  it("已有棋子或铁路的格子不能铺", () => {
    const board = createInitialBoard();
    const cells = [
      { row: 1, col: 2 }, // 已有红方步兵
      { row: 2, col: 2 },
      { row: 2, col: 3 },
    ];
    expect(canPlaceRailway(board, "red", cells)).toBe(false);
  });
});

describe("回合流转", () => {
  it("落子后换手并清空选择", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    expect(clickCell(state, 2, 2)).toBe(true);
    expect(state.currentPlayer).toBe("blue");
    expect(state.selectedPiece).toBeNull();
    expect(getCell(state.board, 2, 2).piece).toEqual({ type: "infantry", owner: "red" });
  });

  it("点非法格不消耗回合", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    expect(clickCell(state, 8, 8)).toBe(false);
    expect(state.currentPlayer).toBe("red");
  });

  it("铺满三格铁路后换手，铁路保留在地形上", () => {
    const state = createGame();
    selectPiece(state, "railway");
    expect(clickCell(state, 2, 1)).toBe(true);
    expect(clickCell(state, 2, 2)).toBe(true);
    expect(state.currentPlayer).toBe("red"); // 未满三格不换手
    expect(clickCell(state, 2, 3)).toBe(true);
    expect(state.currentPlayer).toBe("blue");
    expect(getCell(state.board, 2, 1).railway).toBe(true);
    expect(getCell(state.board, 2, 2).railway).toBe(true);
    expect(getCell(state.board, 2, 3).railway).toBe(true);
  });
});
