import { describe, expect, it } from "vitest";
import {
  BOARD_COLS,
  BOARD_ROWS,
  baseInfantryCells,
  createEmptyBoard,
  createInitialBoard,
  getCell,
  makePiece,
} from "./board";
import {
  canPickRailCell,
  canPlacePiece,
  canRailAt,
  getRailwayCells,
  makeRuleCache,
  countPieces,
  getPlaceableCells,
  isDiagonalBlocked,
  MAX_ARTILLERY,
} from "./rules";
import {
  artilleryTargets,
  artilleryZoneCells,
  bombAt,
  checkVictory,
  dissolveGasOf,
  expandFortressAt,
  fireAt,
  isProtectedFromArtillery,
  spreadGasForPlayer,
  syncGasSupply,
} from "./effects";
import { computeSupplyCells, computeSupplyLinks } from "./supply";
import {
  artilleryMoveTargets,
  availableOptions,
  cancelPending,
  chooseAction,
  chooseOrientation,
  confirmDemolition,
  createGame,
  endTurn,
  getHighlightCells,
  handleCellClick,
  normalizeBarrierOwners,
  remainingCounts,
  selectPiece,
  undo,
} from "./game";
import type { Board, PieceType, Player } from "./types";

/** 直接往棋盘上放一个棋子（测试用） */
function put(board: Board, row: number, col: number, type: PieceType, owner: Player | null) {
  const cell = getCell(board, row, col);
  const piece = makePiece(type, owner);
  if (type === "poison") {
    piece.gasCells = [];
    piece.gasPath = [];
    piece.gasBlocked = false;
  }
  cell.piece = piece;
  return piece;
}

describe("棋盘与初始局面（横版 16×10）", () => {
  it("棋盘尺寸是 16 列 × 10 行", () => {
    expect(BOARD_ROWS).toBe(10);
    expect(BOARD_COLS).toBe(16);
    const board = createInitialBoard();
    expect(board.length).toBe(10);
    expect(board[0].length).toBe(16);
  });

  it("大本营竖排贴在左右窄边：屏障-步兵-步兵-屏障", () => {
    const board = createInitialBoard();
    expect(getCell(board, 1, 1).piece?.type).toBe("barrier");
    expect(getCell(board, 2, 1).piece?.type).toBe("infantry");
    expect(getCell(board, 3, 1).piece?.type).toBe("infantry");
    expect(getCell(board, 4, 1).piece?.type).toBe("barrier");
    expect(getCell(board, 7, 16).piece?.type).toBe("barrier");
    expect(getCell(board, 8, 16).piece?.type).toBe("infantry");
    expect(getCell(board, 9, 16).piece?.type).toBe("infantry");
    expect(getCell(board, 10, 16).piece?.type).toBe("barrier");
    expect(getCell(board, 2, 1).piece?.owner).toBe("red");
    expect(getCell(board, 1, 1).piece?.owner).toBeNull();
  });
});

describe("补给系统", () => {
  it("开局时红方大本营周围被点亮", () => {
    const board = createInitialBoard();
    const supply = computeSupplyCells(board, "red");
    expect(supply.has("2,1")).toBe(true);
    expect(supply.has("2,2")).toBe(true);
    expect(supply.has("3,2")).toBe(true);
    // 远离大本营的地方没有补给
    expect(supply.has("6,8")).toBe(false);
  });

  it("补给能沿己方铁路一路传导", () => {
    const board = createInitialBoard();
    for (let col = 2; col <= 6; col++) getCell(board, 2, col).railway = true;
    const supply = computeSupplyCells(board, "red");
    // 铁路本身是补给单位，可以继续往外扩一圈
    expect(supply.has("2,6")).toBe(true);
    expect(supply.has("2,7")).toBe(true);
  });

  it("脱离补给的区域无法放置棋子", () => {
    const board = createInitialBoard();
    // 棋盘中央空着，不在补给里
    expect(canPlacePiece(board, "red", "infantry", { row: 6, col: 8 })).toBe(false);
    expect(canPlacePiece(board, "red", "infantry", { row: 2, col: 2 })).toBe(true);
  });
});

describe("建造与铁路", () => {
  it("步兵可以接壤建造", () => {
    const board = createInitialBoard();
    const cells = getPlaceableCells(board, "red", "infantry");
    expect(cells.some((cell) => cell.row === 2 && cell.col === 2)).toBe(true);
  });

  it("屏障封角后该斜角不能放棋子", () => {
    const board = createInitialBoard();
    put(board, 2, 2, "barrier", null);
    put(board, 3, 1, "barrier", null);
    expect(isDiagonalBlocked(board, { row: 2, col: 1 }, { row: 3, col: 2 })).toBe(true);
  });

  it("铁路可以铺在己方步兵身上，但不能铺在补给外", () => {
    const board = createInitialBoard();
    const supply = makeRuleCache(board, "red").supply;
    expect(canPickRailCell(board, "red", { row: 2, col: 1 })).toBe(true);
    expect(canPickRailCell(board, "red", { row: 8, col: 16 })).toBe(false);
    expect(canRailAt(board, "red", { row: 2, col: 1 }, supply)).toBe(true);
    expect(canRailAt(board, "red", { row: 2, col: 2 }, supply)).toBe(true);
    // 蓝方大本营附近不在红方补给里
    expect(canRailAt(board, "red", { row: 7, col: 16 }, supply)).toBe(false);
  });

  it("铁路铺设要有源：只沾到补给但没有己方铁路或已补给步兵不行（R31）", () => {
    const board = createInitialBoard();
    getCell(board, 2, 2).railway = true;
    const supply = makeRuleCache(board, "red").supply;
    // (3,3) 与铁路斜邻、确实在补给里，但四邻没有铁路、八邻没有己方已补给步兵
    expect(supply.has("3,3")).toBe(true);
    expect(canRailAt(board, "red", { row: 3, col: 3 }, supply)).toBe(false);
    // 四邻有己方铁路就成立
    expect(canRailAt(board, "red", { row: 2, col: 3 }, supply)).toBe(true);
  });

  it("铁路可以接在己方已补给步兵的接壤范围内（R31）", () => {
    const board = createInitialBoard();
    const supply = makeRuleCache(board, "red").supply;
    // (4,2) 是大本营步兵 (3,1) 的接壤格，没有任何铁路
    expect(supply.has("4,2")).toBe(true);
    expect(canRailAt(board, "red", { row: 4, col: 2 }, supply)).toBe(true);
  });

  it("铁路逐格判定：新铺的铁路立刻把补给往前推", () => {
    const board = createInitialBoard();
    const before = getRailwayCells(board, "red");
    expect(before.some((cell) => cell.row === 2 && cell.col === 2)).toBe(true);
    // 补给还传不到 (2,3)，先铺下 (2,2) 才轮得到它
    expect(before.some((cell) => cell.row === 2 && cell.col === 3)).toBe(false);
    getCell(board, 2, 2).railway = true;
    const after = getRailwayCells(board, "red");
    expect(after.some((cell) => cell.row === 2 && cell.col === 3)).toBe(true);
  });

  it("炮兵上限 3 个", () => {
    const board = createInitialBoard();
    put(board, 2, 2, "artillery", "red");
    put(board, 3, 2, "artillery", "red");
    put(board, 4, 2, "artillery", "red");
    expect(countPieces(board, "red", "artillery")).toBe(MAX_ARTILLERY);
    expect(canPlacePiece(board, "red", "artillery", { row: 5, col: 2 })).toBe(false);
  });
});

describe("回合与悔棋", () => {
  it("落子后要手动进下一回合才会换手", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.currentPlayer).toBe("red");
    expect(state.turnUsed).toBe(true);
    endTurn(state);
    expect(state.currentPlayer).toBe("blue");
    expect(state.turnUsed).toBe(false);
  });

  it("悔棋可以回到上一步", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(getCell(state.board, 2, 2).piece).not.toBeNull();
    undo(state);
    expect(getCell(state.board, 2, 2).piece).toBeNull();
    expect(state.turnUsed).toBe(false);
  });
});

describe("炮兵与要塞", () => {
  it("火力区是两个 3×3", () => {
    const board = createEmptyBoard();
    put(board, 5, 8, "artillery", "red").orientation = "horizontal";
    const targets = artilleryTargets(board, { row: 5, col: 8 }, "horizontal");
    // 没有任何目标时返回空，但火力区本身覆盖 (4..6, 9..11)
    expect(targets.length).toBe(0);
    put(board, 4, 9, "infantry", "blue");
    expect(artilleryTargets(board, { row: 5, col: 8 }, "horizontal").length).toBe(1);
  });

  it("开口正前方一格有屏障时该方向打不出去，屏障摧毁后恢复（R13）", () => {
    const board = createEmptyBoard();
    put(board, 5, 5, "artillery", "red").orientation = "horizontal";
    put(board, 5, 6, "barrier", null); // 右开口正前方一格
    put(board, 5, 4, "infantry", "blue"); // 左开口正前方的目标
    put(board, 6, 7, "infantry", "blue"); // 右侧纵深里的目标，被屏障挡住
    const targets = artilleryTargets(board, { row: 5, col: 5 }, "horizontal");
    expect(targets.some((c) => c.row === 5 && c.col === 4)).toBe(true);
    expect(targets.some((c) => c.row === 6 && c.col === 7)).toBe(false);
    // 右侧整片火力区都不出现
    expect(artilleryZoneCells(board, { row: 5, col: 5 }, "horizontal").some((c) => c.col >= 6)).toBe(false);
    // 屏障被摧毁后同一回合立刻恢复
    fireAt(board, { row: 5, col: 6 });
    const after = artilleryTargets(board, { row: 5, col: 5 }, "horizontal");
    expect(after.some((c) => c.row === 6 && c.col === 7)).toBe(true);
  });

  it("屏障在火力区其他格子时不封锁开口（R13）", () => {
    const board = createEmptyBoard();
    put(board, 5, 5, "artillery", "red").orientation = "horizontal";
    put(board, 6, 6, "barrier", null); // 右开口的前左格，不在正前方
    put(board, 6, 7, "infantry", "blue");
    expect(artilleryZoneCells(board, { row: 5, col: 5 }, "horizontal").some((c) => c.row === 6 && c.col === 7)).toBe(true);
  });

  it("垂直朝向时只有被屏障堵住的那个开口失效（R13）", () => {
    const board = createEmptyBoard();
    put(board, 5, 5, "artillery", "red").orientation = "vertical";
    put(board, 6, 5, "barrier", null); // 下开口正前方
    put(board, 3, 5, "infantry", "blue");
    put(board, 7, 5, "infantry", "blue");
    const targets = artilleryTargets(board, { row: 5, col: 5 }, "vertical");
    expect(targets.some((c) => c.row === 3 && c.col === 5)).toBe(true);
    expect(targets.some((c) => c.row === 7 && c.col === 5)).toBe(false);
  });

  it("要塞保护接壤单位，但后来的要塞才能挡先前的要塞", () => {
    // 要塞必须在补给范围内保护才生效，所以用真实的初始棋盘（大本营提供补给）
    const board = createInitialBoard();
    const first = put(board, 2, 2, "fortress", "red");
    first.serial = 1;
    put(board, 3, 2, "infantry", "red");
    expect(isProtectedFromArtillery(board, { row: 3, col: 2 })).toBe(true);

    const second = put(board, 2, 3, "fortress", "red");
    second.serial = 2;
    // 先建的要塞被后建的挡住；后建的要塞反过来没被保护
    expect(isProtectedFromArtillery(board, { row: 2, col: 2 })).toBe(true);
    expect(isProtectedFromArtillery(board, { row: 2, col: 3 })).toBe(false);
  });

  it("要塞保护按被炮击方的补给判定，即使调用方只传入开炮方补给", () => {
    const board = createInitialBoard();
    put(board, 2, 2, "fortress", "red").serial = 1;
    put(board, 3, 2, "infantry", "red");
    put(board, 3, 5, "artillery", "blue").orientation = "horizontal";
    const blueOnly = { blue: new Set<string>() };
    const targets = artilleryTargets(board, { row: 3, col: 5 }, "horizontal", blueOnly);
    expect(targets.some((c) => c.row === 3 && c.col === 2)).toBe(false);
  });

  it("炮击命中掉血，两炮拆掉要塞", () => {
    const board = createEmptyBoard();
    put(board, 5, 5, "fortress", "blue");
    fireAt(board, { row: 5, col: 5 });
    expect(getCell(board, 5, 5).piece?.hp).toBe(1);
    fireAt(board, { row: 5, col: 5 });
    expect(getCell(board, 5, 5).piece).toBeNull();
  });
});

describe("爆炸与展开", () => {
  it("爆炸会连铁路一起清掉", () => {
    const board = createEmptyBoard();
    const bomb = put(board, 5, 5, "infantry", "red");
    void bomb;
    getCell(board, 5, 6).railway = true;
    bombAt(board, { row: 5, col: 5 });
    expect(getCell(board, 5, 5).piece).toBeNull();
    expect(getCell(board, 5, 6).railway).toBe(false);
  });

  it("要塞展开清空周围并在四方向生成屏障", () => {
    const board = createEmptyBoard();
    put(board, 5, 5, "fortress", "red");
    put(board, 4, 4, "infantry", "blue");
    expandFortressAt(board, { row: 5, col: 5 });
    expect(getCell(board, 4, 4).piece).toBeNull();
    expect(getCell(board, 4, 5).piece?.type).toBe("barrier");
    expect(getCell(board, 5, 5).piece?.expanded).toBe(true);
  });
});

describe("毒气", () => {
  it("每回合沿开口方向蔓延 1 格，步兵被清掉", () => {
    // 发生器要在补给范围内才会蔓延
    const board = createInitialBoard();
    const gen = put(board, 2, 2, "poison", "red");
    gen.facing = "right";
    gen.gasActive = true;
    put(board, 2, 4, "infantry", "blue");
    spreadGasForPlayer(board, "red");
    expect(getCell(board, 2, 3).gas).toBe("red");
    // 只蔓延一格，第 4 格这回合还没被覆盖
    expect(getCell(board, 2, 4).gas).toBeNull();
  });

  it("毒气撞到要塞就停", () => {
    const board = createInitialBoard();
    const gen = put(board, 2, 2, "poison", "red");
    gen.facing = "right";
    put(board, 2, 3, "fortress", "blue");
    spreadGasForPlayer(board, "red");
    expect(gen.gasBlocked).toBe(true);
    expect(getCell(board, 2, 3).gas).toBeNull();
  });

  it("一个发生器消散时，其他发生器覆盖的同格毒气保留", () => {
    const board = createEmptyBoard();
    const a = put(board, 5, 5, "poison", "red");
    const b = put(board, 5, 9, "poison", "blue");
    a.gasCells = [{ row: 5, col: 7 }];
    b.gasCells = [{ row: 5, col: 7 }];
    getCell(board, 5, 7).gas = "red";
    dissolveGasOf(board, a);
    expect(getCell(board, 5, 7).gas).toBe("blue");
  });

  it("失去补给时毒气立刻消散，恢复后要等下个己方回合才蔓延", () => {
    const state = createGame();
    const gen = put(state.board, 2, 2, "poison", "red");
    gen.facing = "down";
    gen.gasActive = true;
    // 已激活不等于立刻蔓延：要等己方回合开始
    syncGasSupply(state.board, "red");
    expect(getCell(state.board, 3, 2).gas).toBeNull();
    endTurn(state);
    endTurn(state);
    expect(getCell(state.board, 3, 2).gas).toBe("red");
    // 拆掉大本营的两个步兵 → 断绝补给（直接用棋盘操作，避开胜负判定）
    getCell(state.board, 2, 1).piece = null;
    getCell(state.board, 3, 1).piece = null;
    syncGasSupply(state.board, "red");
    expect(getCell(state.board, 3, 2).gas).toBeNull();
    // 恢复补给 → 本回合不蔓延，下一个己方回合才开始
    put(state.board, 2, 1, "infantry", "red");
    syncGasSupply(state.board, "red");
    expect(getCell(state.board, 3, 2).gas).toBeNull();
    endTurn(state);
    endTurn(state);
    expect(getCell(state.board, 3, 2).gas).toBe("red");
  });
});

describe("工兵", () => {
  it("步兵可以升级为工兵，并消耗本回合行动", () => {
    const state = createGame();
    put(state.board, 2, 2, "infantry", "red");
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.menu?.options).toContain("upgrade");
    chooseAction(state, "upgrade");
    expect(getCell(state.board, 2, 2).piece?.type).toBe("sapper");
    expect(state.turnUsed).toBe(true);
  });

  it("工兵拆铁路不占行动、单位留在原地、每回合一次", () => {
    const state = createGame();
    const sapper = put(state.board, 2, 2, "sapper", "red");
    void sapper;
    getCell(state.board, 2, 3).railway = true;
    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "demolishRail");
    expect(getCell(state.board, 2, 3).railway).toBe(true);
    handleCellClick(state, { row: 2, col: 3 });
    confirmDemolition(state);
    expect(getCell(state.board, 2, 3).railway).toBe(false);
    expect(state.turnUsed).toBe(false);
    expect(state.demolitionUsed).toBe(true);
    expect(availableOptions(state, { row: 2, col: 2 })).toEqual([]);
  });

  it("工兵可以拆敌方的屏障", () => {
    const state = createGame();
    put(state.board, 2, 2, "sapper", "red");
    put(state.board, 2, 3, "barrier", null);
    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "demolishBarrier");
    handleCellClick(state, { row: 2, col: 3 });
    confirmDemolition(state);
    expect(getCell(state.board, 2, 3).piece).toBeNull();
  });
});

describe("炮兵开炮不占行动（R12）", () => {
  /** 红方炮兵 (2,2) 横放，蓝方步兵 (2,3) 当靶子 */
  function redArtilleryState() {
    const state = createGame();
    put(state.board, 2, 2, "artillery", "red").orientation = "horizontal";
    put(state.board, 2, 3, "infantry", "blue");
    return state;
  }

  it("开炮不消耗本回合行动，之后还能落子", () => {
    const state = redArtilleryState();
    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "fire");
    handleCellClick(state, { row: 2, col: 3 });
    expect(getCell(state.board, 2, 3).piece).toBeNull();
    expect(state.turnUsed).toBe(false);
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 3, col: 2 });
    expect(getCell(state.board, 3, 2).piece?.type).toBe("infantry");
    expect(state.turnUsed).toBe(true);
  });

  it("同一门炮兵每回合只能开炮一次", () => {
    const state = redArtilleryState();
    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "fire");
    handleCellClick(state, { row: 2, col: 3 });
    expect(availableOptions(state, { row: 2, col: 2 })).not.toContain("fire");
    // 换两轮回到红方，限制解除
    endTurn(state);
    endTurn(state);
    expect(availableOptions(state, { row: 2, col: 2 })).toContain("fire");
  });

  it("沿铁路移动过的炮兵当回合不能开炮", () => {
    const state = createGame();
    put(state.board, 2, 2, "artillery", "red").orientation = "horizontal";
    put(state.board, 2, 3, "infantry", "blue");
    getCell(state.board, 2, 2).railway = true;
    getCell(state.board, 3, 2).railway = true;
    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "move");
    handleCellClick(state, { row: 3, col: 2 });
    expect(getCell(state.board, 3, 2).piece?.type).toBe("artillery");
    expect(availableOptions(state, { row: 3, col: 2 })).not.toContain("fire");
  });

  it("刚部署的炮兵当回合不能开炮，下一己方回合才解锁（R16）", () => {
    const state = createGame();
    selectPiece(state, "artillery");
    handleCellClick(state, { row: 2, col: 2 });
    chooseOrientation(state, "horizontal");
    expect(getCell(state.board, 2, 2).piece?.type).toBe("artillery");
    // 部署当回合没有开炮选项
    expect(availableOptions(state, { row: 2, col: 2 })).not.toContain("fire");
    // 换到蓝方再换回来，限制解除
    endTurn(state);
    endTurn(state);
    expect(availableOptions(state, { row: 2, col: 2 })).toContain("fire");
  });

  it("铁路上的炮兵可以沿连通铁路移动，并能跨过己方步兵（R16/R20）", () => {
    const state = createGame();
    put(state.board, 2, 2, "artillery", "red").orientation = "horizontal";
    getCell(state.board, 2, 2).railway = true;
    getCell(state.board, 2, 3).railway = true;
    getCell(state.board, 2, 4).railway = true;
    // 不在铁路上的炮兵不能移动
    put(state.board, 7, 7, "artillery", "red");
    expect(artilleryMoveTargets(state, { row: 7, col: 7 })).toEqual([]);
    // 己方步兵站在铁路中间，炮兵应能跨过它落到更远的 (2,4)
    put(state.board, 2, 3, "infantry", "red");
    const targets = artilleryMoveTargets(state, { row: 2, col: 2 });
    expect(targets.some((cell) => cell.row === 2 && cell.col === 4)).toBe(true);
    expect(targets.some((cell) => cell.row === 2 && cell.col === 3)).toBe(false);

    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "move");
    handleCellClick(state, { row: 2, col: 4 });
    expect(getCell(state.board, 2, 4).piece?.type).toBe("artillery");
    expect(state.turnUsed).toBe(true);
  });

  it("开过炮的炮兵当回合不能移动（R16）", () => {
    const state = createGame();
    put(state.board, 2, 2, "artillery", "red").orientation = "horizontal";
    put(state.board, 2, 3, "infantry", "blue");
    getCell(state.board, 2, 2).railway = true;
    getCell(state.board, 3, 2).railway = true;
    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "fire");
    handleCellClick(state, { row: 2, col: 3 });
    expect(getCell(state.board, 2, 3).piece).toBeNull();
    expect(availableOptions(state, { row: 2, col: 2 })).not.toContain("move");
  });

  it("再次点击同一个候选栏会退出部署模式（R16）", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    expect(state.selectedPiece).toBe("infantry");
    selectPiece(state, "infantry");
    expect(state.selectedPiece).toBeNull();
    expect(getHighlightCells(state)).toEqual([]);
  });

  it("部署模式下点击己方已有单位会退出部署并打开它的行动菜单（R16）", () => {
    const state = createGame();
    put(state.board, 2, 2, "fortress", "red").serial = 1;
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.selectedPiece).toBeNull();
    expect(state.menu?.coord).toEqual({ row: 2, col: 2 });
    expect(state.menu?.options).toContain("expand");
  });
});

describe("胜负与其它", () => {
  it("大本营两个步兵格都没有己方步兵即判负", () => {
    const board = createInitialBoard();
    getCell(board, 2, 1).piece = null;
    getCell(board, 3, 1).piece = null;
    expect(checkVictory(board)).toBe("blue");
  });

  it("剩余数量按红蓝双方分别统计", () => {
    const state = createGame();
    put(state.board, 2, 2, "artillery", "red");
    const counts = remainingCounts(state);
    expect(counts.red.artillery).toBe(2);
    expect(counts.blue.artillery).toBe(3);
  });

  it("选铁路后荧光格是合法的铁路起点", () => {
    const state = createGame();
    selectPiece(state, "railway");
    const cells = getHighlightCells(state);
    expect(cells.some((cell) => cell.row === 2 && cell.col === 2)).toBe(true);
  });

  it("建造炮兵需要选择朝向", () => {
    const state = createGame();
    selectPiece(state, "artillery");
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.placingType).toBe("artillery");
    chooseOrientation(state, "vertical");
    expect(getCell(state.board, 2, 2).piece?.type).toBe("artillery");
    expect(getCell(state.board, 2, 2).piece?.orientation).toBe("vertical");
  });

  it("大本营步兵格用 baseInfantryCells 定位", () => {
    expect(baseInfantryCells("red")).toEqual([
      { row: 2, col: 1 },
      { row: 3, col: 1 },
    ]);
  });

  it("补给链路把大本营的两个步兵连起来", () => {
    const board = createInitialBoard();
    const links = computeSupplyLinks(board);
    // 红方 (2,1) 与 (3,1) 相邻，应该有至少一条属于红方的链路
    const redLinks = links.filter((link) => link.player === "red");
    expect(redLinks.length).toBeGreaterThan(0);
    expect(
      redLinks.some(
        (link) =>
          (link.from.row === 2 && link.from.col === 1 && link.to.row === 3 && link.to.col === 1) ||
          (link.to.row === 2 && link.to.col === 1 && link.from.row === 3 && link.from.col === 1),
      ),
    ).toBe(true);
  });

  it("补给链路随补给范围延伸（新增铁路会带出新链路）", () => {
    const board = createInitialBoard();
    const before = computeSupplyLinks(board).filter((link) => link.player === "red").length;
    // 红方步兵 (3,1) 相邻铺一格铁路，铁路本身是补给节点
    getCell(board, 4, 1).railway = true;
    const after = computeSupplyLinks(board).filter((link) => link.player === "red").length;
    expect(after).toBeGreaterThan(before);
  });

  it("每一对节点只产生一条链路（不会画两遍）", () => {
    const board = createInitialBoard();
    const keys = computeSupplyLinks(board).map(
      (link) =>
        link.player +
        ":" +
        link.from.row +
        "," +
        link.from.col +
        "-" +
        link.to.row +
        "," +
        link.to.col,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("主干链路从大本营一侧指向外侧（方向用于虚线流动）", () => {
    const board = createInitialBoard();
    // 红方步兵 (3,1) 往外铺一格铁路，链路应该由 (3,1) 指向 (4,1)
    getCell(board, 4, 1).railway = true;
    const link = computeSupplyLinks(board).find(
      (item) =>
        item.kind === "supply" &&
        item.player === "red" &&
        ((item.from.row === 3 && item.from.col === 1 && item.to.row === 4 && item.to.col === 1) ||
          (item.from.row === 4 && item.from.col === 1 && item.to.row === 3 && item.to.col === 1)),
    );
    expect(link).toBeDefined();
    expect([link!.from.row, link!.from.col]).toEqual([3, 1]);
    expect([link!.to.row, link!.to.col]).toEqual([4, 1]);
  });

  it("被补给但不传导的单位（炮兵）会有一条淡色支线连到补给单位", () => {
    const board = createInitialBoard();
    put(board, 4, 2, "artillery", "red");
    const feeds = computeSupplyLinks(board).filter(
      (link) => link.player === "red" && link.kind === "feed",
    );
    expect(feeds.length).toBeGreaterThan(0);
    expect(
      feeds.some((link) => link.to.row === 4 && link.to.col === 2),
    ).toBe(true);
    // 支线的起点一定是能传导的补给单位（红方步兵 (3,1)）
    expect(
      feeds.some(
        (link) =>
          link.from.row === 3 && link.from.col === 1 && link.to.row === 4 && link.to.col === 2,
      ),
    ).toBe(true);
  });

  it("支线只连最近的补给单位（不会连出一堆淡线）", () => {
    const board = createInitialBoard();
    // 多铺一格铁路，让 (3,2) 周围同时挨着三个传导格：(2,1)、(3,1) 深度 0，(4,1) 深度 1
    getCell(board, 4, 1).railway = true;
    put(board, 3, 2, "artillery", "red");
    const feeds = computeSupplyLinks(board).filter(
      (link) => link.player === "red" && link.kind === "feed" && link.to.row === 3 && link.to.col === 2,
    );
    expect(feeds.length).toBe(1);
    // 深度 0 里坐标最小的 (2,1) 胜出
    expect([feeds[0].from.row, feeds[0].from.col]).toEqual([2, 1]);
  });

  it("毒气发生器转向后旧毒气逐回合消散，新方向重新开始蔓延（R16/R20）", () => {
    const state = createGame();
    const gen = put(state.board, 2, 2, "poison", "red");
    gen.facing = "down";
    gen.gasActive = true;
    spreadGasForPlayer(state.board, "red");
    expect(getCell(state.board, 3, 2).gas).toBe("red");

    state.menu = { coord: { row: 2, col: 2 }, options: ["turnGas"] };
    chooseAction(state, "turnGas");
    chooseOrientation(state, "right");

    // 旧方向的毒气保留，只把当前方向的蔓延路径清空
    expect(getCell(state.board, 3, 2).gas).toBe("red");
    expect(gen.gasCells).toEqual([{ row: 3, col: 2 }]);
    expect(gen.gasPath).toEqual([]);
    // 转向本身用掉了本回合行动，且不会白送一格新毒气
    expect(state.turnUsed).toBe(true);
    expect(gen.gasActive).toBe(true);

    // 下一个己方回合：旧方向最老的 1 格消散，新方向（右）蔓延 1 格
    endTurn(state);
    endTurn(state);
    expect(getCell(state.board, 2, 3).gas).toBe("red");
    expect(getCell(state.board, 3, 2).gas).toBeNull();
    expect(gen.gasPath).toEqual([{ row: 2, col: 3 }]);

    // 新方向有自己的 5 格预算，走满后停住；旧方向的毒气不参与计数
    for (let round = 0; round < 4; round++) {
      endTurn(state);
      endTurn(state);
    }
    expect(gen.gasPath?.length).toBe(5);
    expect(gen.gasBlocked).toBe(true);
    expect(getCell(state.board, 3, 2).gas).toBeNull();
  });

it("毒气发生器建成当回合不蔓延，下一己方回合才冒出第一格", () => {
    const state = createGame();
    selectPiece(state, "poison");
    handleCellClick(state, { row: 2, col: 2 });
    chooseOrientation(state, "right");
    expect(getCell(state.board, 2, 2).piece?.type).toBe("poison");
    // 建成当回合：棋盘上没有毒气
    expect(getCell(state.board, 2, 3).gas).toBeNull();
    // 换到蓝方再换回来：红方回合开始时才蔓延一格
    endTurn(state);
    endTurn(state);
    expect(getCell(state.board, 2, 3).gas).toBe("red");
    expect(getCell(state.board, 2, 4).gas).toBeNull();
  });

  it("毒气停住之前不能转向，停住后的下一个己方回合才放开", () => {
    const state = createGame();
    const gen = put(state.board, 2, 2, "poison", "red");
    gen.facing = "down";
    gen.gasActive = true;
    const coord = { row: 2, col: 2 };
    expect(availableOptions(state, coord)).not.toContain("turnGas");

    // 撞上要塞：本回合只是停住，还不放开转向
    put(state.board, 3, 2, "fortress", "blue");
    spreadGasForPlayer(state.board, "red");
    expect(gen.gasBlocked).toBe(true);
    expect(availableOptions(state, coord)).not.toContain("turnGas");

    // 下一个己方回合开始（换手两次）→ 才出现转向
    endTurn(state);
    endTurn(state);
    expect(gen.gasTurnReady).toBe(true);
    expect(availableOptions(state, coord)).toContain("turnGas");
  });

  it("hasPlaced：落子后置真，悔棋后回到假", () => {
    const state = createGame();
    expect(state.hasPlaced).toBe(false);
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.hasPlaced).toBe(true);
    undo(state);
    expect(state.hasPlaced).toBe(false);
  });
});

describe("R20 规则回归", () => {
  it("毒气格不能建造任何棋子，要塞展开也不会在毒气格生成屏障", () => {
    const state = createGame();
    getCell(state.board, 2, 2).gas = "red";
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(getCell(state.board, 2, 2).piece).toBeNull();

    const board = createEmptyBoard();
    put(board, 5, 5, "fortress", "red");
    getCell(board, 4, 5).gas = "red";
    expandFortressAt(board, { row: 5, col: 5 });
    expect(getCell(board, 4, 5).piece).toBeNull();
  });

  it("毒气发生器被摧毁后旧毒气不立刻消失，从下个己方回合开始逐格消散", () => {
    const state = createGame();
    const gen = put(state.board, 2, 2, "poison", "red");
    gen.facing = "down";
    spreadGasForPlayer(state.board, "red");
    expect(getCell(state.board, 3, 2).gas).toBe("red");

    bombAt(state.board, { row: 2, col: 2 });
    expect(getCell(state.board, 3, 2).gas).toBe("red");
    endTurn(state);
    endTurn(state);
    expect(getCell(state.board, 3, 2).gas).toBeNull();
  });

  it("铁路不能把炮兵送过毒气格", () => {
    const state = createGame();
    const from = { row: 2, col: 2 };
    put(state.board, from.row, from.col, "artillery", "red");
    for (let col = 2; col <= 4; col++) getCell(state.board, 2, col).railway = true;
    getCell(state.board, 2, 3).gas = "red";
    const targets = artilleryMoveTargets(state, from);
    expect(targets.some((cell) => cell.row === 2 && cell.col === 4)).toBe(false);
  });

  it("铁路运步兵也不能穿过毒气格", () => {
    const board = createInitialBoard();
    getCell(board, 2, 1).railway = true;
    for (let col = 2; col <= 4; col++) getCell(board, 2, col).railway = true;
    expect(computeSupplyCells(board, "red").has("2,4")).toBe(true);
    getCell(board, 2, 3).gas = "red";
    expect(canPlacePiece(board, "red", "infantry", { row: 2, col: 4 })).toBe(false);
    getCell(board, 2, 3).gas = null;
    expect(canPlacePiece(board, "red", "infantry", { row: 2, col: 4 })).toBe(true);
  });

  it("升级后的工兵在下一个己方回合可以随时爆炸，且不消耗行动", () => {
    const state = createGame();
    put(state.board, 2, 2, "infantry", "red");
    const sapper = put(state.board, 2, 3, "sapper", "red");
    sapper.upgradedAtTurn = state.turnNumber;
    expect(availableOptions(state, { row: 2, col: 3 })).not.toContain("bomb");
    endTurn(state);
    endTurn(state);
    expect(availableOptions(state, { row: 2, col: 3 })).toContain("bomb");
    handleCellClick(state, { row: 2, col: 3 });
    chooseAction(state, "bomb");
    expect(getCell(state.board, 2, 3).piece).toBeNull();
    expect(state.turnUsed).toBe(false);
  });

  it("同一回合炮兵先开炮再转向后，不能再开炮", () => {
    const state = createGame();
    put(state.board, 2, 2, "artillery", "red").orientation = "horizontal";
    put(state.board, 2, 3, "infantry", "blue");
    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "fire");
    handleCellClick(state, { row: 2, col: 3 });
    expect(getCell(state.board, 2, 3).piece).toBeNull();

    handleCellClick(state, { row: 2, col: 2 });
    expect(availableOptions(state, { row: 2, col: 2 })).toContain("turn");
    chooseAction(state, "turn");
    chooseOrientation(state, "vertical");
    expect(state.turnedArtillery).toContain("2,2");
    expect(availableOptions(state, { row: 2, col: 2 })).not.toContain("fire");
  });

  it("己方炮兵可以攻击己方要塞保护范围内的单位，敌方则受保护", () => {
    const board = createInitialBoard();
    put(board, 3, 5, "artillery", "red").orientation = "horizontal";
    put(board, 3, 2, "fortress", "red");
    put(board, 2, 2, "infantry", "red");
    const enemyView = artilleryTargets(board, { row: 3, col: 5 }, "horizontal", undefined, "blue");
    expect(enemyView.some((cell) => cell.row === 2 && cell.col === 2)).toBe(false);
    const ownView = artilleryTargets(board, { row: 3, col: 5 }, "horizontal", undefined, "red");
    expect(ownView.some((cell) => cell.row === 2 && cell.col === 2)).toBe(true);
  });

  it("工兵可以一次混拆铁路和屏障，合计两格且不消耗行动", () => {
    const state = createGame();
    put(state.board, 2, 2, "sapper", "red");
    getCell(state.board, 2, 3).railway = true;
    put(state.board, 3, 2, "barrier", null);
    handleCellClick(state, { row: 2, col: 2 });
    chooseAction(state, "demolishRail");
    handleCellClick(state, { row: 2, col: 3 });
    handleCellClick(state, { row: 3, col: 2 });
    confirmDemolition(state);
    expect(getCell(state.board, 2, 3).railway).toBe(false);
    expect(getCell(state.board, 3, 2).piece).toBeNull();
    expect(state.demolitionUsed).toBe(true);
    expect(state.turnUsed).toBe(false);
  });

  it("两股毒气同回合覆盖同一格时仍会发出毒气音效", () => {
    const state = createGame();
    put(state.board, 2, 2, "poison", "red").facing = "down";
    put(state.board, 4, 2, "poison", "red").facing = "up";
    endTurn(state);
    endTurn(state);
    expect(state.events).toContain("gas");
  });

  it("棋盘大小可以按行数在 5~20 之间调整", () => {
    const small = createGame(5);
    expect(small.board.length).toBe(5);
    expect(small.board[0].length).toBe(8);
    const large = createGame(20);
    expect(large.board.length).toBe(20);
    expect(large.board[0].length).toBe(32);
    createGame();
  });

  it("断补给的步兵不能作为建造来源（R20）", () => {
    const board = createInitialBoard();
    // 从大本营拉一段斜向铁路当作补给源，铁路附近 2 格外的步兵断补给
    for (const [row, col] of [[4, 2], [5, 3], [6, 4], [7, 5]]) getCell(board, row, col).railway = true;
    put(board, 7, 7, "infantry", "red");
    expect(computeSupplyCells(board, "red").has("7,6")).toBe(true);
    expect(computeSupplyCells(board, "red").has("7,7")).toBe(false);
    // 目标格在补给内，但唯一接壤的步兵断补给：不允许建造
    expect(canPlacePiece(board, "red", "infantry", { row: 7, col: 6 })).toBe(false);
    // 换成铁路上的己方步兵（有补给）后即可建造
    put(board, 6, 5, "infantry", "red");
    expect(computeSupplyCells(board, "red").has("6,5")).toBe(true);
    expect(canPlacePiece(board, "red", "infantry", { row: 7, col: 6 })).toBe(true);
  });

  it("炮兵可以建在己方铁路上（R20）", () => {
    const board = createInitialBoard();
    getCell(board, 2, 2).railway = true;
    expect(canPlacePiece(board, "red", "artillery", { row: 2, col: 2 })).toBe(true);
  });

  it("炮兵重新接上补给的当回合不能开炮，下一个己方回合才行（R20）", () => {
    const state = createGame();
    // 先记录它曾经断过补给（真实对局里由 settle 记录）
    state.outOfSupplyArtillery.push("5,7");
    for (const [row, col] of [[2, 2], [3, 3], [4, 4], [4, 5], [5, 6]]) {
      getCell(state.board, row, col).railway = true;
    }
    put(state.board, 5, 7, "artillery", "red");
    // 修一段路让炮兵重新接上补给（同时触发一次 settle）
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.resupplyLockedArtillery).toContain("5,7");
    expect(availableOptions(state, { row: 5, col: 7 })).not.toContain("fire");
    // 换手两次回到红方，限制解除，可以开炮
    endTurn(state);
    endTurn(state);
    expect(availableOptions(state, { row: 5, col: 7 })).toContain("fire");
  });

  it("炮兵沿铁路移动时敌方单位会挡路（R20）", () => {
    const state = createGame();
    put(state.board, 2, 2, "artillery", "red").orientation = "horizontal";
    for (let col = 2; col <= 4; col++) getCell(state.board, 2, col).railway = true;
    put(state.board, 2, 3, "infantry", "blue");
    const blocked = artilleryMoveTargets(state, { row: 2, col: 2 });
    expect(blocked.some((cell) => cell.row === 2 && cell.col === 4)).toBe(false);
    // 拿掉挡路的敌方步兵后，同一段铁路又能走到
    getCell(state.board, 2, 3).piece = null;
    const open = artilleryMoveTargets(state, { row: 2, col: 2 });
    expect(open.some((cell) => cell.row === 2 && cell.col === 4)).toBe(true);
  });
});

describe("R21 阴影与建造提示", () => {
  it("铁路建造点到毒气或敌方单位时给出具体文字，并照常发出非法音效", () => {
    const state = createGame();
    getCell(state.board, 3, 2).gas = "red";
    selectPiece(state, "railway");
    const before = state.events.filter((event) => event === "invalid").length;
    handleCellClick(state, { row: 3, col: 2 });
    expect(state.buildNotice).toContain("毒气");
    expect(state.events.filter((event) => event === "invalid").length).toBe(before + 1);
    expect(getCell(state.board, 3, 2).railway).toBe(false);
    // 下一次点击会清掉上一次的提示
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.buildNotice).toBeNull();

    // 直接结束回合也不能把旧提示带到下一回合
    state.buildNotice = "旧提示";
    endTurn(state);
    expect(state.buildNotice).toBeNull();

    const enemy = createGame();
    put(enemy.board, 3, 2, "infantry", "blue");
    selectPiece(enemy, "railway");
    handleCellClick(enemy, { row: 3, col: 2 });
    expect(enemy.buildNotice).toContain("敌方单位");
  });

  it("普通建造点到毒气或敌方单位时也给出具体文字", () => {
    const state = createGame();
    getCell(state.board, 3, 2).gas = "red";
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 3, col: 2 });
    expect(state.buildNotice).toContain("毒气");

    const enemy = createGame();
    put(enemy.board, 3, 2, "infantry", "blue");
    selectPiece(enemy, "infantry");
    handleCellClick(enemy, { row: 3, col: 2 });
    expect(enemy.buildNotice).toContain("敌方单位");
  });
});

describe("R22 屏障中立与机器人思考时间", () => {
  it("玩家建造的屏障属于中立单位，不会染色也不会连出补给支线", () => {
    const state = createGame();
    selectPiece(state, "barrier");
    handleCellClick(state, { row: 2, col: 2 });
    const barrier = getCell(state.board, 2, 2).piece;
    expect(barrier?.type).toBe("barrier");
    expect(barrier?.owner).toBeNull();
    expect(
      computeSupplyLinks(state.board).filter(
        (link) => link.kind === "feed" && link.to.row === 2 && link.to.col === 2,
      ),
    ).toHaveLength(0);
  });

  it("旧存档里被写上 owner 的屏障也不会连补给线，恢复时归一为中立", () => {
    const state = createGame();
    const legacy = put(state.board, 4, 2, "barrier", "red");
    expect(
      computeSupplyLinks(state.board).filter(
        (link) => link.kind === "feed" && link.to.row === 4 && link.to.col === 2,
      ),
    ).toHaveLength(0);
    normalizeBarrierOwners(state);
    expect(legacy.owner).toBeNull();
  });
});

describe("R23/R24 毒气音效、操作反馈与旧状态清理", () => {
  it("正常蔓延一格也会发出毒气音效", () => {
    const state = createGame();
    const gen = put(state.board, 2, 2, "poison", "red");
    gen.facing = "right";
    gen.gasActive = true;
    // 换到蓝方再换回红方，红方回合开始时正常蔓延一格
    endTurn(state);
    state.events = [];
    endTurn(state);
    expect(getCell(state.board, 2, 3).gas).toBe("red");
    expect(state.events).toContain("gas");
  });

  it("取消操作、点击空地等没有实际动作的点击也有反馈音效", () => {
    const state = createGame();
    state.events = [];
    handleCellClick(state, { row: 6, col: 8 });
    expect(state.events).toContain("click");

    state.events = [];
    cancelPending(state);
    expect(state.events).toContain("click");
  });

  it("铺过铁路后本回合不能再建造其他棋子（R31）", () => {
    const state = createGame();
    selectPiece(state, "railway");
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.railsUsedThisTurn).toBe(1);

    state.events = [];
    selectPiece(state, "infantry");
    expect(state.selectedPiece).not.toBe("infantry");
    expect(state.events).toContain("invalid");
    expect(state.message).toContain("铺过铁路");

    // 铁路本身还能继续铺，铺满三格才停（被拒的建造选择不会取消已选中的铁路）
    expect(state.selectedPiece).toBe("railway");
    handleCellClick(state, { row: 2, col: 3 });
    expect(getCell(state.board, 2, 3).railway).toBe(true);
    expect(state.railsUsedThisTurn).toBe(2);
    expect(state.turnUsed).toBe(false);
  });

  it("先建造后仍可铺铁路，铺过铁路后棋子行动不受影响（R31）", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(getCell(state.board, 2, 2).piece?.type).toBe("infantry");
    expect(state.turnUsed).toBe(true);

    selectPiece(state, "railway");
    handleCellClick(state, { row: 2, col: 3 });
    expect(getCell(state.board, 2, 3).railway).toBe(true);
    expect(state.turnUsed).toBe(true);

    // 铺过铁路之后仍然能结束回合，行动没有被锁死
    state.events = [];
    endTurn(state);
    expect(state.currentPlayer).toBe("blue");
    expect(state.events).not.toContain("invalid");
  });

  it("铁路点一格立即铺好、不占行动、每回合最多三格", () => {
    const state = createGame();
    selectPiece(state, "railway");
    handleCellClick(state, { row: 2, col: 2 });
    expect(getCell(state.board, 2, 2).railway).toBe(true);
    expect(state.turnUsed).toBe(false);
    expect(state.railsUsedThisTurn).toBe(1);
    handleCellClick(state, { row: 2, col: 3 });
    handleCellClick(state, { row: 2, col: 4 });
    expect(state.railsUsedThisTurn).toBe(3);
    state.events = [];
    handleCellClick(state, { row: 3, col: 2 });
    expect(state.events).toContain("invalid");
    expect(state.message).toContain("铺满");
    expect(getCell(state.board, 3, 2).railway).toBe(false);
  });

  it("换手时只清掉棋盘上已经消失的炮兵记录，对手的记录要留着", () => {
    const state = createGame();
    state.outOfSupplyArtillery = ["7,7"];
    state.resupplyLockedArtillery = ["7,7"];
    endTurn(state);
    expect(state.outOfSupplyArtillery).not.toContain("7,7");
    expect(state.resupplyLockedArtillery).not.toContain("7,7");

    // 蓝方炮兵的断补给记录不能因为换到红方回合就被删掉
    const blue = createGame();
    put(blue.board, 7, 7, "artillery", "blue");
    blue.outOfSupplyArtillery = ["7,7"];
    endTurn(blue);
    expect(blue.outOfSupplyArtillery).toContain("7,7");
  });

  it("旧存档悔棋快照里的屏障 owner 也会归一为中立", () => {
    const state = createGame();
    selectPiece(state, "infantry");
    handleCellClick(state, { row: 2, col: 2 });
    expect(state.history.length).toBeGreaterThan(0);
    const snapshot = JSON.parse(state.history[state.history.length - 1]);
    snapshot.board[3][1].piece = makePiece("barrier", "red");
    state.history[state.history.length - 1] = JSON.stringify(snapshot);

    normalizeBarrierOwners(state);
    const restored = JSON.parse(state.history[state.history.length - 1]);
    expect(restored.board[3][1].piece.owner).toBeNull();
  });
});
