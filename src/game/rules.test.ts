import { describe, expect, it } from "vitest";
import {
  BASE_LAYOUT,
  createInitialBoard,
  getCell,
  makePiece,
  baseInfantryCells,
} from "./board";
import {
  canPlacePiece,
  canPlaceRailway,
  getPlaceableCells,
  getRailwayFirstCells,
  getRailwayNextCells,
  isConnectedByFour,
  isOwnRailway,
} from "./rules";
import { artilleryTargets, checkVictory, isProtectedFromArtillery } from "./effects";
import {
  artilleryMoveTargets,
  chooseAction,
  chooseOrientation,
  createGame,
  endTurn,
  getHighlightCells,
  handleCellClick,
  selectPiece,
  undo,
} from "./game";
import type { GameState } from "./game";

/** 造一个自定义局面：清掉初始棋子再摆 */
function blankGame(): GameState {
  const state = createGame();
  for (let row = 1; row <= 16; row++) {
    for (let col = 1; col <= 10; col++) {
      const cell = getCell(state.board, row, col);
      cell.piece = null;
      cell.railway = false;
      cell.gas = null;
    }
  }
  // 保留双方大本营步兵，避免一开局就被判负
  for (const player of ["red", "blue"] as const) {
    for (const coord of baseInfantryCells(player)) {
      getCell(state.board, coord.row, coord.col).piece = makePiece("infantry", player);
    }
  }
  return state;
}

/** 放一个棋子 */
function put(state: GameState, row: number, col: number, piece: ReturnType<typeof makePiece>) {
  getCell(state.board, row, col).piece = piece;
  return piece;
}

describe("初始局面", () => {
  it("双方大本营各 4 格，形如 屏障-步兵-步兵-屏障", () => {
    const board = createInitialBoard();
    expect(board.length).toBe(16);
    expect(board[0].length).toBe(10);
    const redRow = BASE_LAYOUT.red.row;
    const types = [1, 2, 3, 4].map((offset) => getCell(board, redRow, offset).piece!.type);
    expect(types).toEqual(["barrier", "infantry", "infantry", "barrier"]);
    expect(getCell(board, redRow, 1).piece!.owner).toBeNull();
    expect(getCell(board, redRow, 2).piece!.owner).toBe("red");
    expect(baseInfantryCells("red")).toEqual([
      { row: 1, col: 2 },
      { row: 1, col: 3 },
    ]);
    expect(baseInfantryCells("blue")).toEqual([
      { row: 16, col: 8 },
      { row: 16, col: 9 },
    ]);
  });
});

describe("建造限制", () => {
  it("只在自己步兵周围 8 格内可建造", () => {
    const board = createInitialBoard();
    expect(canPlacePiece(board, "red", "infantry", { row: 2, col: 2 })).toBe(true);
    expect(canPlacePiece(board, "red", "infantry", { row: 4, col: 2 })).toBe(false);
    expect(canPlacePiece(board, "blue", "infantry", { row: 2, col: 2 })).toBe(false);
  });

  it("屏障封角：两个相邻方向有屏障时，中间斜角不能放任何棋子", () => {
    const state = blankGame();
    put(state, 5, 5, makePiece("infantry", "red"));
    put(state, 4, 5, makePiece("barrier", null)); // 上
    put(state, 5, 6, makePiece("barrier", null)); // 右
    // 上+右 夹住 (4,6)
    expect(canPlacePiece(state.board, "red", "infantry", { row: 4, col: 6 })).toBe(false);
    expect(canPlacePiece(state.board, "red", "fortress", { row: 4, col: 6 })).toBe(false);
    // 下+右 也夹住 (6,6)，同样封锁
    put(state, 6, 5, makePiece("barrier", null)); // 下
    expect(canPlacePiece(state.board, "red", "infantry", { row: 6, col: 6 })).toBe(false);
    // 下+左 没有屏障，(6,4) 仍可建
    expect(canPlacePiece(state.board, "red", "infantry", { row: 6, col: 4 })).toBe(true);
  });

  it("铁路上只能建步兵和炮兵", () => {
    const state = blankGame();
    put(state, 5, 5, makePiece("infantry", "red"));
    getCell(state.board, 6, 5).railway = true;
    expect(canPlacePiece(state.board, "red", "infantry", { row: 6, col: 5 })).toBe(true);
    expect(canPlacePiece(state.board, "red", "artillery", { row: 6, col: 5 })).toBe(true);
    expect(canPlacePiece(state.board, "red", "fortress", { row: 6, col: 5 })).toBe(false);
    expect(canPlacePiece(state.board, "red", "barrier", { row: 6, col: 5 })).toBe(false);
  });

  it("炮兵与毒气发生器各最多 3 个", () => {
    const state = blankGame();
    put(state, 5, 5, makePiece("infantry", "red"));
    for (const col of [4, 6]) put(state, 4, col, makePiece("artillery", "red"));
    put(state, 6, 4, makePiece("artillery", "red"));
    expect(canPlacePiece(state.board, "red", "artillery", { row: 6, col: 6 })).toBe(false);
    expect(canPlacePiece(state.board, "red", "poison", { row: 6, col: 6 })).toBe(true);
  });

  it("要塞通行：要塞旁的步兵可以把要塞另外三格当作建造步兵的位置", () => {
    const state = blankGame();
    put(state, 8, 5, makePiece("fortress", "red"));
    put(state, 7, 5, makePiece("infantry", "red")); // 要塞上方有己方步兵
    // 要塞的下、左、右
    expect(canPlacePiece(state.board, "red", "infantry", { row: 9, col: 5 })).toBe(true);
    expect(canPlacePiece(state.board, "red", "infantry", { row: 8, col: 4 })).toBe(true);
    expect(canPlacePiece(state.board, "red", "infantry", { row: 8, col: 6 })).toBe(true);
    // 仅限步兵
    expect(canPlacePiece(state.board, "red", "fortress", { row: 9, col: 5 })).toBe(false);
  });

  it("铁路上的步兵可以沿相连铁路延伸建造步兵或炮兵", () => {
    const state = blankGame();
    put(state, 5, 2, makePiece("infantry", "red"));
    for (const col of [2, 3, 4, 5, 6]) getCell(state.board, 5, col).railway = true;
    expect(canPlacePiece(state.board, "red", "infantry", { row: 5, col: 6 })).toBe(true);
    expect(canPlacePiece(state.board, "red", "artillery", { row: 5, col: 6 })).toBe(true);
    expect(canPlacePiece(state.board, "red", "fortress", { row: 5, col: 6 })).toBe(false);
  });
});

describe("铁路", () => {
  it("连通的三格只要起点接壤；不连通时每格都要接壤", () => {
    const state = blankGame();
    put(state, 5, 5, makePiece("infantry", "red"));
    const connected = [
      { row: 6, col: 5 },
      { row: 6, col: 6 },
      { row: 6, col: 7 },
    ];
    expect(isConnectedByFour(connected)).toBe(true);
    expect(canPlaceRailway(state.board, "red", connected)).toBe(true);

    const spread = [
      { row: 6, col: 5 },
      { row: 6, col: 6 },
      { row: 3, col: 3 },
    ];
    expect(isConnectedByFour(spread)).toBe(false);
    expect(canPlaceRailway(state.board, "red", spread)).toBe(false);
  });

  it("点选 1~2 格铁路后进入下一回合也会结算", () => {
    const state = blankGame();
    put(state, 5, 5, makePiece("infantry", "red"));
    selectPiece(state, "railway");
    handleCellClick(state, { row: 6, col: 5 });
    expect(state.railPlan.length).toBe(1);
    endTurn(state);
    expect(getCell(state.board, 6, 5).railway).toBe(true);
    expect(state.currentPlayer).toBe("blue");
  });

  it("空铁路双方共有，有棋子时只归该方", () => {
    const state = blankGame();
    const cell = getCell(state.board, 3, 3);
    cell.railway = true;
    expect(isOwnRailway(cell, "red")).toBe(true);
    expect(isOwnRailway(cell, "blue")).toBe(true);
    cell.piece = makePiece("infantry", "red");
    expect(isOwnRailway(cell, "red")).toBe(true);
    expect(isOwnRailway(cell, "blue")).toBe(false);
  });
});

describe("回合与行动", () => {
  it("落子后不自动换手，点进入下一回合才换手", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    const cells = getPlaceableCells(state.board, "red", "infantry");
    handleCellClick(state, cells[0]);
    expect(state.currentPlayer).toBe("red");
    expect(state.turnUsed).toBe(true);
    endTurn(state);
    expect(state.currentPlayer).toBe("blue");
  });

  it("每回合只能执行一次行动", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    selectPiece(state, "infantry");
    expect(state.selectedPiece).toBeNull();
    expect(state.message).toContain("已经行动过");
  });

  it("悔棋可以退回到上一步", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(getCell(state.board, 2, 2).piece).not.toBeNull();
    undo(state);
    expect(getCell(state.board, 2, 2).piece).toBeNull();
    expect(state.turnUsed).toBe(false);
  });
});

describe("炮兵", () => {
  function artilleryGame() {
    const state = blankGame();
    put(state, 8, 5, makePiece("artillery", "red")).orientation = "horizontal";
    return state;
  }

  it("横向炮口覆盖左右两个 3x3", () => {
    const state = artilleryGame();
    put(state, 7, 7, makePiece("infantry", "blue"));
    put(state, 9, 3, makePiece("infantry", "blue"));
    const targets = artilleryTargets(state.board, { row: 8, col: 5 }, "horizontal");
    expect(targets).toEqual(
      expect.arrayContaining([
        { row: 7, col: 7 },
        { row: 9, col: 3 },
      ]),
    );
    expect(targets.length).toBe(2);
  });

  it("己方要塞保护接壤范围内的己方单位", () => {
    const state = artilleryGame();
    put(state, 7, 7, makePiece("infantry", "blue"));
    put(state, 6, 6, makePiece("fortress", "blue"));
    expect(isProtectedFromArtillery(state.board, { row: 7, col: 7 })).toBe(true);
    expect(artilleryTargets(state.board, { row: 8, col: 5 }, "horizontal").length).toBe(0);
  });

  it("要塞互相保护时，后建的要塞才能挡炮", () => {
    const state = artilleryGame();
    const older = put(state, 7, 7, makePiece("fortress", "blue"));
    older.serial = 1;
    const newer = put(state, 6, 6, makePiece("fortress", "blue"));
    newer.serial = 2;
    expect(isProtectedFromArtillery(state.board, { row: 7, col: 7 })).toBe(true);
    expect(isProtectedFromArtillery(state.board, { row: 6, col: 6 })).toBe(false);
  });

  it("炮击掉 1 血，要塞需要两炮", () => {
    const state = blankGame();
    put(state, 8, 5, makePiece("artillery", "red")).orientation = "horizontal";
    const fortress = put(state, 7, 7, makePiece("fortress", "blue"));
    state.selectedPiece = null;
    // 直接调用命中逻辑
    handleCellClick(state, { row: 8, col: 5 });
    expect(state.menu?.options).toContain("fire");
    chooseAction(state, "fire");
    expect(getHighlightCells(state)).toContainEqual({ row: 7, col: 7 });
    handleCellClick(state, { row: 7, col: 7 });
    expect(getCell(state.board, 7, 7).piece!.hp).toBe(1);
    expect(state.turnUsed).toBe(true);
    endTurn(state);
    endTurn(state);
    // 红方再打一炮
    handleCellClick(state, { row: 8, col: 5 });
    chooseAction(state, "fire");
    handleCellClick(state, { row: 7, col: 7 });
    expect(getCell(state.board, 7, 7).piece).toBeNull();
    expect(fortress.hp).toBe(0);
  });

  it("炮兵可沿己方铁路移动，移动后本回合不能再开炮", () => {
    const state = blankGame();
    put(state, 8, 5, makePiece("artillery", "red")).orientation = "horizontal";
    for (const col of [4, 5, 6, 7]) getCell(state.board, 8, col).railway = true;
    const targets = artilleryMoveTargets(state, { row: 8, col: 5 });
    expect(targets).toContainEqual({ row: 8, col: 7 });
    handleCellClick(state, { row: 8, col: 5 });
    chooseAction(state, "move");
    handleCellClick(state, { row: 8, col: 7 });
    expect(getCell(state.board, 8, 7).piece!.type).toBe("artillery");
    expect(state.turnUsed).toBe(true);
    expect(state.menu?.options).toEqual(["turn"]);
  });

  it("炮兵转向消耗本回合行动", () => {
    const state = artilleryGame();
    handleCellClick(state, { row: 8, col: 5 });
    chooseAction(state, "turn");
    chooseOrientation(state, "vertical");
    expect(getCell(state.board, 8, 5).piece!.orientation).toBe("vertical");
    expect(state.turnUsed).toBe(true);
  });
});

describe("爆炸与要塞展开", () => {
  it("爆炸移除自身与上下左右所有单位，铁路也消失", () => {
    const state = blankGame();
    put(state, 8, 5, makePiece("infantry", "red"));
    put(state, 8, 4, makePiece("fortress", "blue"));
    put(state, 7, 5, makePiece("barrier", null));
    getCell(state.board, 8, 6).railway = true;
    handleCellClick(state, { row: 8, col: 5 });
    chooseAction(state, "bomb");
    expect(getCell(state.board, 8, 5).piece).toBeNull();
    expect(getCell(state.board, 8, 4).piece).toBeNull();
    expect(getCell(state.board, 7, 5).piece).toBeNull();
    expect(getCell(state.board, 8, 6).railway).toBe(false);
    expect(state.turnUsed).toBe(true);
  });

  it("要塞展开清空 8 邻域并在四方向生成屏障，且只能展开一次", () => {
    const state = blankGame();
    const fortress = put(state, 8, 5, makePiece("fortress", "red"));
    fortress.serial = 1;
    put(state, 7, 4, makePiece("infantry", "blue"));
    getCell(state.board, 8, 6).railway = true;
    handleCellClick(state, { row: 8, col: 5 });
    chooseAction(state, "expand");
    expect(getCell(state.board, 7, 4).piece).toBeNull();
    expect(getCell(state.board, 7, 5).piece!.type).toBe("barrier");
    expect(getCell(state.board, 9, 5).piece!.type).toBe("barrier");
    expect(getCell(state.board, 8, 4).piece!.type).toBe("barrier");
    expect(getCell(state.board, 8, 6).piece).toBeNull(); // 有铁路的方向不生成屏障
    expect(getCell(state.board, 8, 5).piece!.type).toBe("fortress");
    expect(getCell(state.board, 8, 5).piece!.expanded).toBe(true);
    expect(state.turnUsed).toBe(true);
    endTurn(state);
    endTurn(state);
    handleCellClick(state, { row: 8, col: 5 });
    expect(state.menu?.options ?? []).not.toContain("expand");
  });
});

describe("毒气", () => {
  it("下一己方回合开始蔓延 1 格，最多 5 格", () => {
    const state = blankGame();
    put(state, 4, 4, makePiece("poison", "red")).facing = "right";
    state.currentPlayer = "red";
    endTurn(state); // 蓝方回合
    endTurn(state); // 红方回合，毒气前进 1 格
    expect(getCell(state.board, 4, 5).gas).toBe("red");
    expect(getCell(state.board, 4, 6).gas).toBeNull();
    for (let i = 0; i < 10; i++) {
      endTurn(state);
      endTurn(state);
    }
    let gasCount = 0;
    for (let col = 1; col <= 10; col++) if (getCell(state.board, 4, col).gas) gasCount++;
    expect(gasCount).toBe(5);
  });

  it("毒气立即移除步兵", () => {
    const state = blankGame();
    put(state, 4, 4, makePiece("poison", "red")).facing = "right";
    put(state, 4, 5, makePiece("infantry", "blue"));
    endTurn(state);
    endTurn(state);
    expect(getCell(state.board, 4, 5).piece).toBeNull();
    expect(getCell(state.board, 4, 5).gas).toBe("red");
  });

  it("毒气撞上要塞就停止蔓延", () => {
    const state = blankGame();
    put(state, 4, 4, makePiece("poison", "red")).facing = "right";
    put(state, 4, 6, makePiece("fortress", "blue"));
    endTurn(state);
    endTurn(state);
    expect(getCell(state.board, 4, 5).gas).toBe("red");
    for (let i = 0; i < 6; i++) {
      endTurn(state);
      endTurn(state);
    }
    expect(getCell(state.board, 4, 6).gas).toBeNull();
    expect(getCell(state.board, 4, 7).gas).toBeNull();
  });

  it("被毒气笼罩的炮兵丧失行动力", () => {
    const state = blankGame();
    put(state, 8, 5, makePiece("artillery", "red")).orientation = "horizontal";
    getCell(state.board, 8, 5).gas = "blue";
    handleCellClick(state, { row: 8, col: 5 });
    expect(state.menu).toBeNull();
    expect(state.message).toContain("没有可用行动");
  });
});

describe("胜负", () => {
  it("大本营两个步兵都不在时判负", () => {
    const board = createInitialBoard();
    expect(checkVictory(board)).toBeNull();
    getCell(board, 1, 2).piece = null;
    expect(checkVictory(board)).toBeNull();
    getCell(board, 1, 3).piece = null;
    expect(checkVictory(board)).toBe("blue");
  });

  it("铁路铺在己方步兵旁边可以成为第一格", () => {
    const board = createInitialBoard();
    const first = getRailwayFirstCells(board, "red");
    expect(first).toContainEqual({ row: 2, col: 2 });
    expect(getRailwayNextCells(board, "red", [])).toEqual(first);
  });
});
