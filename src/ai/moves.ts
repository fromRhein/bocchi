import { baseInfantryCells, coordKey, getCell, BOARD_COLS, BOARD_ROWS } from "../game/board";
import { artilleryTargets } from "../game/effects";
import {
  availableOptions,
  artilleryMoveTargets,
  chooseAction,
  chooseOrientation,
  confirmDemolition,
  endTurn,
  fastCloneState,
  handleCellClick,
  otherPlayer,
  selectPiece,
} from "../game/game";
import type { ActionKind, GameState } from "../game/game";
import {
  canPlaceRailway,
  getPlaceableCells,
  getRailwayFirstCells,
  getRailwayNextCells,
  makeRuleCache,
  sapperBarrierTargets,
  sapperRailTargets,
  supplyOf,
} from "../game/rules";
import type { BuildChoice, Coord, Direction8, Orientation, Player } from "../game/types";

/** 候选栏里能建造的棋子（铁路是地形，单独用 rail 计划表示） */
export type BuildPieceChoice = Exclude<BuildChoice, "railway">;

/**
 * 机器人的一次「高层决策」。
 * 它还不是点击，具体点哪儿由 clicksForMove 展开成 BotClick 序列。
 */
export type BotMove =
  | { kind: "build"; choice: BuildPieceChoice; coord: Coord; orientation?: Orientation | Direction8 }
  | { kind: "rail"; cells: Coord[] }
  | { kind: "action"; option: ActionKind; coord: Coord; target?: Coord; orientation?: Orientation | Direction8 }
  | { kind: "endTurn" };

/** 机器人要点击的界面元素种类（执行器负责找元素、移红点、调用引擎） */
export type BotClick =
  | { kind: "palette"; choice: BuildChoice }
  | { kind: "cell"; coord: Coord }
  | { kind: "action"; option: ActionKind }
  | { kind: "orientation"; value: Orientation | Direction8 }
  | { kind: "demolishConfirm" }
  | { kind: "endTurn" };

/** 一种「机制」：6 种建造 + 9 种棋子行动 */
export type Mechanic = `build:${BuildChoice}` | `action:${ActionKind}`;

/** 全部 15 种机制——机器人必须每一种都用过（覆盖奖励 + 单测验证） */
export const ALL_MECHANICS: Mechanic[] = [
  "build:infantry",
  "build:barrier",
  "build:fortress",
  "build:artillery",
  "build:poison",
  "build:railway",
  "action:bomb",
  "action:expand",
  "action:fire",
  "action:turn",
  "action:move",
  "action:turnGas",
  "action:upgrade",
  "action:demolishRail",
  "action:demolishBarrier",
];

/** 能选的棋子种类（顺序与候选栏一致） */
const BUILD_PIECES: BuildPieceChoice[] = ["infantry", "barrier", "fortress", "artillery", "poison"];

const ARTILLERY_ORIENTATIONS: Orientation[] = ["horizontal", "vertical"];

const POISON_DIRECTIONS: Direction8[] = [
  "up",
  "down",
  "left",
  "right",
  "upLeft",
  "upRight",
  "downLeft",
  "downRight",
];

/** 每种建造最多试几个落点（避免候选爆炸） */
const MAX_CELLS = 14;
/** 铁路最多试几条起点 */
const MAX_RAIL_STARTS = 8;

/** 这个决策对应哪一种机制（endTurn 不算机制） */
export function mechanicOf(move: BotMove): Mechanic | null {
  if (move.kind === "build") return `build:${move.choice}`;
  if (move.kind === "rail") return "build:railway";
  if (move.kind === "action") return `action:${move.option}`;
  return null;
}

/** 深拷贝局面（机器人推演用，不带走历史栈与音效队列） */
function cloneState(state: GameState): GameState {
  // fastCloneState 已是完整深拷贝（board / 炮兵记录 / railPlan / serials），
  // 比 JSON.parse(JSON.stringify(...)) 快一个数量级，且不会丢掉 undefined 字段的语义。
  return fastCloneState(state);
}

/** 枚举当前局面下机器人所有能做的决策 */
export function enumerateCandidates(state: GameState): BotMove[] {
  const moves: BotMove[] = [];
  if (state.winner) return moves;
  const player = state.currentPlayer;

  if (!state.turnUsed) {
    const ruleCache = makeRuleCache(state.board, player);
    for (const choice of BUILD_PIECES) {
      // 先按「离敌方大本营近」排序再截断：否则行优先只留下家门口的前 14 格，
      // 机器人永远看不到前线落点（会一直在家堆单位）。
      const cells = sortByBaseDistance(
        getPlaceableCells(state.board, player, choice, ruleCache),
        player,
      ).slice(0, MAX_CELLS);
      for (const coord of cells) {
        if (choice === "artillery") {
          for (const orientation of ARTILLERY_ORIENTATIONS) {
            moves.push({ kind: "build", choice, coord, orientation });
          }
        } else if (choice === "poison") {
          for (const orientation of POISON_DIRECTIONS) {
            moves.push({ kind: "build", choice, coord, orientation });
          }
        } else {
          moves.push({ kind: "build", choice, coord });
        }
      }
    }
    moves.push(...railwayPlans(state));
  }

  moves.push(...actionMoves(state));
  // 结束回合永远是一个（保守的）候选
  moves.push({ kind: "endTurn" });
  return moves;
}

/** 搜索用采样：每种建造最多取几个落点（比根节点全量少一个数量级） */
const SEARCH_CELLS: Record<BuildPieceChoice, number> = {
  infantry: 6,
  barrier: 3,
  fortress: 4,
  artillery: 4,
  poison: 2,
};

/** 落点按「离敌方大本营近」优先，同距按行列定序，保证可复现 */
function sortByBaseDistance(cells: Coord[], player: Player): Coord[] {
  const targets = baseInfantryCells(otherPlayer(player));
  const distance = (coord: Coord): number => {
    let best = Infinity;
    for (const target of targets) {
      const value = Math.abs(target.row - coord.row) + Math.abs(target.col - coord.col);
      if (value < best) best = value;
    }
    return best;
  };
  return cells
    .slice()
    .sort((a, b) => distance(a) - distance(b) || a.row - b.row || a.col - b.col);
}

/**
 * 搜索内部节点的候选采样：与 enumerateCandidates 同构，但建造落点按「离敌方大本营近」
 * 优先截断、铁路只试 1~2 格。棋子行动全保留（炸弹、开炮、展开这些关键着法一个都不能少）。
 * 根节点仍然用 enumerateCandidates 全量，保证开局首步质量。
 */
export function enumerateForSearch(state: GameState): BotMove[] {
  const moves: BotMove[] = [];
  if (state.winner) return moves;
  const player = state.currentPlayer;

  if (!state.turnUsed) {
    const ruleCache = makeRuleCache(state.board, player);
    for (const choice of BUILD_PIECES) {
      const cells = sortByBaseDistance(
        getPlaceableCells(state.board, player, choice, ruleCache),
        player,
      ).slice(0, SEARCH_CELLS[choice]);
      for (const coord of cells) {
        if (choice === "artillery") {
          for (const orientation of ARTILLERY_ORIENTATIONS) {
            moves.push({ kind: "build", choice, coord, orientation });
          }
        } else if (choice === "poison") {
          for (const orientation of POISON_DIRECTIONS) {
            moves.push({ kind: "build", choice, coord, orientation });
          }
        } else {
          moves.push({ kind: "build", choice, coord });
        }
      }
    }
    const firsts = sortByBaseDistance(getRailwayFirstCells(state.board, player).slice(), player).slice(0, 4);
    for (const first of firsts) {
      if (canPlaceRailway(state.board, player, [first])) moves.push({ kind: "rail", cells: [first] });
      for (const second of getRailwayNextCells(state.board, player, [first]).slice(0, 2)) {
        if (canPlaceRailway(state.board, player, [first, second])) {
          moves.push({ kind: "rail", cells: [first, second] });
        }
      }
    }
  }

  moves.push(...actionMoves(state));
  moves.push({ kind: "endTurn" });
  return moves;
}

/** 1~3 格铁路计划：先铺 1 格，再在合法延伸里补到 2、3 格 */
function railwayPlans(state: GameState): BotMove[] {
  const player = state.currentPlayer;
  const plans: BotMove[] = [];
  const firsts = sortByBaseDistance(getRailwayFirstCells(state.board, player).slice(), player).slice(0, MAX_RAIL_STARTS);
  for (const first of firsts) {
    if (canPlaceRailway(state.board, player, [first])) plans.push({ kind: "rail", cells: [first] });
    for (const second of getRailwayNextCells(state.board, player, [first]).slice(0, 3)) {
      if (canPlaceRailway(state.board, player, [first, second])) {
        plans.push({ kind: "rail", cells: [first, second] });
      }
      for (const third of getRailwayNextCells(state.board, player, [first, second]).slice(0, 2)) {
        if (canPlaceRailway(state.board, player, [first, second, third])) {
          plans.push({ kind: "rail", cells: [first, second, third] });
        }
      }
    }
  }
  return plans;
}

/** 每一种棋子行动的候选（开炮/移动/拆除要枚举目标，转向要枚举朝向） */
function actionMoves(state: GameState): BotMove[] {
  const moves: BotMove[] = [];
  const player = state.currentPlayer;
  const supply = supplyOf(state.board, player);
  const supplyByOwner = { [player]: supply, [otherPlayer(player)]: supplyOf(state.board, otherPlayer(player)) };

  for (let row = 1; row <= BOARD_ROWS; row += 1) {
    for (let col = 1; col <= BOARD_COLS; col += 1) {
      const coord: Coord = { row, col };
      const piece = getCell(state.board, row, col).piece;
      if (!piece || piece.owner !== player) continue;
      const options = availableOptions(state, coord);
      const key = coordKey(coord);

      // 沿铁路移动后的免费转向只在「刚移动完、菜单还开着」时由 availableOptions 给出；
      // 这里不再强行补 turn，否则转完之后还能无限次免费转向（死循环）。
      void key;

      for (const option of options) {
        if (option === "bomb" || option === "expand" || option === "upgrade") {
          moves.push({ kind: "action", option, coord });
        } else if (option === "fire") {
          for (const target of artilleryTargets(state.board, coord, piece.orientation, supplyByOwner)) {
            // 规则允许炮击火力区内任何单位，但机器人不打自己的单位（只会白白损失）
            if (getCell(state.board, target.row, target.col).piece?.owner === player) continue;
            moves.push({ kind: "action", option, coord, target });
          }
        } else if (option === "turn") {
          const current = piece.orientation ?? "horizontal";
          for (const value of ARTILLERY_ORIENTATIONS) {
            if (value !== current) moves.push({ kind: "action", option, coord, orientation: value });
          }
        } else if (option === "turnGas") {
          const current = piece.facing ?? "up";
          for (const value of POISON_DIRECTIONS) {
            if (value !== current) moves.push({ kind: "action", option, coord, orientation: value });
          }
        } else if (option === "move") {
          for (const target of artilleryMoveTargets(state, coord)) {
            moves.push({ kind: "action", option, coord, target });
          }
        } else if (option === "demolishRail") {
          for (const target of sapperRailTargets(state.board, coord)) {
            moves.push({ kind: "action", option, coord, target });
          }
        } else if (option === "demolishBarrier") {
          for (const target of sapperBarrierTargets(state.board, coord)) {
            moves.push({ kind: "action", option, coord, target });
          }
        }
      }
    }
  }
  return moves;
}

/**
 * 在「推演副本」上执行一个决策。
 * 调用顺序刻意与界面点击一致，保证机器人走的是和人类完全相同的引擎路径。
 */
export function applyBotMove(state: GameState, move: BotMove): GameState {
  const next = cloneState(state);
  if (move.kind === "build") {
    selectPiece(next, move.choice);
    handleCellClick(next, move.coord);
    if (move.orientation !== undefined) chooseOrientation(next, move.orientation);
  } else if (move.kind === "rail") {
    selectPiece(next, "railway");
    for (const cell of move.cells) handleCellClick(next, cell);
    endTurn(next);
  } else if (move.kind === "action") {
    handleCellClick(next, move.coord);
    chooseAction(next, move.option);
    if (move.option === "fire" || move.option === "move") {
      if (move.target) handleCellClick(next, move.target);
    } else if (move.option === "turn" || move.option === "turnGas") {
      if (move.orientation !== undefined) chooseOrientation(next, move.orientation);
    } else if (move.option === "demolishRail" || move.option === "demolishBarrier") {
      if (move.target) handleCellClick(next, move.target);
      confirmDemolition(next);
    }
  } else {
    endTurn(next);
  }
  next.events = [];
  return next;
}

/** 把一个决策展开成「按顺序点击哪些界面元素」 */
export function clicksForMove(move: BotMove): BotClick[] {
  if (move.kind === "build") {
    const clicks: BotClick[] = [
      { kind: "palette", choice: move.choice },
      { kind: "cell", coord: move.coord },
    ];
    if (move.orientation !== undefined) clicks.push({ kind: "orientation", value: move.orientation });
    return clicks;
  }
  if (move.kind === "rail") {
    const clicks: BotClick[] = [{ kind: "palette", choice: "railway" }];
    for (const cell of move.cells) clicks.push({ kind: "cell", coord: cell });
    clicks.push({ kind: "endTurn" });
    return clicks;
  }
  if (move.kind === "action") {
    const clicks: BotClick[] = [
      { kind: "cell", coord: move.coord },
      { kind: "action", option: move.option },
    ];
    if ((move.option === "fire" || move.option === "move") && move.target) {
      clicks.push({ kind: "cell", coord: move.target });
    }
    if ((move.option === "turn" || move.option === "turnGas") && move.orientation !== undefined) {
      clicks.push({ kind: "orientation", value: move.orientation });
    }
    if ((move.option === "demolishRail" || move.option === "demolishBarrier") && move.target) {
      clicks.push({ kind: "cell", coord: move.target });
      clicks.push({ kind: "demolishConfirm" });
    }
    return clicks;
  }
  return [{ kind: "endTurn" }];
}
