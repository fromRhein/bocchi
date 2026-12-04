/**
 * 即时制机器人：合法动作集。
 *
 * 只回答「引擎现在允许我做什么」，不做任何好坏判断（评估在 evaluate / killTime / portfolio）。
 *
 * 为什么不用引擎里的 artilleryReady / moveTargets / placeableCells 来枚举：
 * 它们每一个都会重新跑一次 computeSupplyCells（O(格子数) 的 BFS），一次枚举下来上百次 BFS。
 * 这里统一用世界快照里已经算好的补给集合与棋子计时器判断，语义与引擎一一对应，
 * 一致性由 bot-core.test.ts 里「我方步兵可建格 == placeableCells(...)」的交叉校验守住。
 */
import { getCell } from "../../game/board";
import { artilleryTargets } from "../../game/effects";
import {
  canRailAt,
  collectRailNetwork,
  getPlaceableCells,
  makeRuleCache,
  sapperBarrierTargets,
  sapperRailTargets,
} from "../../game/rules";
import type {
  BuildChoice,
  Coord,
  Direction8,
  Orientation,
  Player,
} from "../../game/types";
import {
  BUILD_COST,
  EXPAND_COST,
  FORTRESS_READY_DELAY,
  TURN_COST,
  UPGRADE_COST,
  bomb,
  demolish,
  expandFortress,
  fire,
  moveAlongRail,
  placeAt,
  reservedAt,
  turnArtillery,
  turnGas,
  unitLimitReached,
  upgrade,
  type ActionResult,
  type InstantState,
} from "../engine";
import { baseInfantryHeld, suppliedAt, type World } from "./world";

/** 八个蔓延方向（枚举毒气转向用） */
export const DIRECTIONS8: Direction8[] = [
  "up",
  "down",
  "left",
  "right",
  "upLeft",
  "upRight",
  "downLeft",
  "downRight",
];

/** 可以走建造流程的棋子种类（铁路单独处理：它不建 job） */
const BUILD_CHOICES: Exclude<BuildChoice, "railway">[] = [
  "infantry",
  "artillery",
  "poison",
  "fortress",
];

/** 机器人可以执行的一个动作 */
export type BotAction =
  | { kind: "fire"; coord: Coord; target: Coord }
  | { kind: "turnArtillery"; coord: Coord }
  | { kind: "turnGas"; coord: Coord; facing: Direction8 }
  | { kind: "bomb"; coord: Coord }
  | { kind: "expand"; coord: Coord }
  | { kind: "demolish"; coord: Coord; target: Coord }
  | { kind: "upgrade"; coord: Coord }
  | { kind: "move"; coord: Coord; to: Coord }
  | {
      kind: "build";
      choice: BuildChoice;
      coord: Coord;
      orientation: Orientation;
      facing: Direction8;
    };

/** 动作消耗的行动点 */
export function actionCost(action: BotAction): number {
  switch (action.kind) {
    case "build":
      return BUILD_COST[action.choice];
    case "turnArtillery":
    case "turnGas":
      return TURN_COST;
    case "upgrade":
      return UPGRADE_COST;
    case "expand":
      return EXPAND_COST;
    default:
      return 0;
  }
}

/** 把动作交给引擎执行 */
export function applyAction(state: InstantState, world: World, action: BotAction): ActionResult {
  const me = world.me;
  switch (action.kind) {
    case "fire":
      return fire(state, me, action.coord, action.target);
    case "turnArtillery":
      return turnArtillery(state, me, action.coord);
    case "turnGas":
      return turnGas(state, me, action.coord, action.facing);
    case "bomb":
      return bomb(state, me, action.coord);
    case "expand":
      return expandFortress(state, me, action.coord);
    case "demolish":
      return demolish(state, me, action.coord, action.target);
    case "upgrade":
      return upgrade(state, me, action.coord);
    case "move":
      return moveAlongRail(state, me, action.coord, action.to);
    case "build":
      return placeAt(state, me, action.choice, action.coord, action.orientation, action.facing);
  }
}

/** 动作的唯一键（去重 / 记忆上次选择用） */
export function actionKey(action: BotAction): string {
  const parts: string[] = [action.kind, coordText(action.coord)];
  if (action.kind === "fire" || action.kind === "demolish") parts.push(coordText(action.target));
  if (action.kind === "move") parts.push(coordText(action.to));
  if (action.kind === "build") parts.push(action.choice);
  if (action.kind === "turnGas") parts.push(action.facing);
  return parts.join("|");
}

/** 中文描述（日志与调试面板用） */
export function describeAction(action: BotAction): string {
  switch (action.kind) {
    case "fire":
      return "炮兵 " + coordText(action.coord) + " 轰击 " + coordText(action.target);
    case "turnArtillery":
      return "炮兵 " + coordText(action.coord) + " 转向";
    case "turnGas":
      return "毒气发生器 " + coordText(action.coord) + " 转向 " + action.facing;
    case "bomb":
      return "单位 " + coordText(action.coord) + " 爆炸";
    case "expand":
      return "要塞 " + coordText(action.coord) + " 展开";
    case "demolish":
      return "工兵 " + coordText(action.coord) + " 拆除 " + coordText(action.target);
    case "upgrade":
      return "步兵 " + coordText(action.coord) + " 升级为工兵";
    case "move":
      return "移动 " + coordText(action.coord) + " → " + coordText(action.to);
    case "build":
      return "建造 " + action.choice + " 于 " + coordText(action.coord);
  }
}

function coordText(coord: Coord): string {
  return coord.row + "," + coord.col;
}

/** 从 from 指向 to 的八方向 */
export function facingToward(from: Coord, to: Coord): Direction8 {
  const dr = Math.sign(to.row - from.row);
  const dc = Math.sign(to.col - from.col);
  if (dr < 0) return dc < 0 ? "upLeft" : dc > 0 ? "upRight" : "up";
  if (dr > 0) return dc < 0 ? "downLeft" : dc > 0 ? "downRight" : "down";
  return dc < 0 ? "left" : "right";
}

/** 打对手该选哪个朝向：横着更远就横（左右开口），否则竖 */
export function orientationToward(from: Coord, to: Coord): Orientation {
  return Math.abs(to.col - from.col) >= Math.abs(to.row - from.row) ? "horizontal" : "vertical";
}

/** 大本营的中心点（求朝向用，允许小数） */
function baseCenter(world: World, player: Player): Coord {
  const cells = world.baseCells[player];
  let row = 0;
  let col = 0;
  for (const index of cells) {
    row += world.cells[index].row;
    col += world.cells[index].col;
  }
  return { row: row / cells.length, col: col / cells.length };
}

/** 站在己方铁路上、能沿铁路走到的空格 */
function railMoves(state: InstantState, world: World, index: number): Coord[] {
  const cell = world.cells[index];
  if (!cell.railway) return [];
  if (cell.owner !== null && cell.owner !== world.me) return [];
  const network = collectRailNetwork(
    state.board,
    world.me,
    { row: cell.row, col: cell.col },
    true,
    true,
  );
  const result: Coord[] = [];
  for (const coord of network) {
    if (coord.row === cell.row && coord.col === cell.col) continue;
    const target = getCell(state.board, coord.row, coord.col);
    if (!target.railway) continue;
    if (target.piece !== null) continue;
    if (target.gas) continue;
    result.push(coord);
  }
  return result;
}

/** 工兵升级前先确认身边真有可拆的敌方铁路或屏障，否则升了也只是站着 */
function hasDemolishTarget(state: InstantState, coord: Coord, foe: Player): boolean {
  for (const target of sapperRailTargets(state.board, coord)) {
    const cell = getCell(state.board, target.row, target.col);
    if (cell.railway && cell.piece !== null && cell.piece.owner === foe) return true;
  }
  for (const target of sapperBarrierTargets(state.board, coord)) {
    const cell = getCell(state.board, target.row, target.col);
    if (cell.piece?.type === "barrier") return true;
  }
  return false;
}

/** 枚举当前局面上所有合法动作；railTarget 为 undefined 时枚举全盘铁路，null 时不枚举铁路 */
export function enumerateActions(state: InstantState, world: World, railTarget?: Coord | null): BotAction[] {
  if (world.paused) return [];
  const me = world.me;
  const ap = world.ap;
  const foeBase = baseCenter(world, world.foe);
  const actions: BotAction[] = [];

  for (const unit of world.pieces) {
    if (unit.owner !== me) continue;
    const cell = world.cells[unit.index];
    // 被毒气覆盖的单位丧失行动力；断补给的单位同样不能行动
    if (cell.gas) continue;
    if (!suppliedAt(world, me, unit.index)) continue;
    switch (unit.piece.type) {
      case "artillery": {
        if (unit.readyAt > world.time) break;
        for (const target of artilleryTargets(
          state.board,
          unit.coord,
          unit.piece.orientation,
          undefined,
          me,
        )) {
          actions.push({ kind: "fire", coord: unit.coord, target });
        }
        if (ap + 1e-9 >= TURN_COST) actions.push({ kind: "turnArtillery", coord: unit.coord });
        for (const to of railMoves(state, world, unit.index)) {
          actions.push({ kind: "move", coord: unit.coord, to });
        }
        break;
      }
      case "poison": {
        if (!unit.piece.gasBlocked) break;
        if (cell.gasTurnAt > world.time) break;
        if (ap + 1e-9 < TURN_COST) break;
        for (const facing of DIRECTIONS8) {
          if (facing === unit.piece.facing) continue;
          actions.push({ kind: "turnGas", coord: unit.coord, facing });
        }
        break;
      }
      case "fortress": {
        if (unit.piece.expanded) break;
        if (unit.builtAt + FORTRESS_READY_DELAY > world.time) break;
        if (ap + 1e-9 < EXPAND_COST) break;
        actions.push({ kind: "expand", coord: unit.coord });
        break;
      }
      case "sapper": {
        if (unit.readyAt <= world.time) actions.push({ kind: "bomb", coord: unit.coord });
        // F6：拆除只对真正有害的目标开放，否则机器人会拆自家补给线
        const foeCenter = baseCenter(world, world.foe);
        const homeCenter = baseCenter(world, me);
        for (const target of sapperRailTargets(state.board, unit.coord)) {
          const railCell = getCell(state.board, target.row, target.col);
          if (!railCell.railway || railCell.gas) continue;
          // 空铁路双方共有，自家铁路是自己铺的 —— 都别拆；只拆踩在敌人脚下的铁路
          if (railCell.piece === null || railCell.piece.owner !== world.foe) continue;
          actions.push({ kind: "demolish", coord: unit.coord, target });
        }
        for (const target of sapperBarrierTargets(state.board, unit.coord)) {
          // 只拆「离敌方大本营更近」的屏障，自家门口的屏障是防线
          const distanceToFoe = Math.max(Math.abs(foeCenter.row - target.row), Math.abs(foeCenter.col - target.col));
          const distanceToHome = Math.max(Math.abs(homeCenter.row - target.row), Math.abs(homeCenter.col - target.col));
          if (distanceToFoe >= distanceToHome) continue;
          actions.push({ kind: "demolish", coord: unit.coord, target });
        }
        break;
      }
      case "infantry": {
        actions.push({ kind: "bomb", coord: unit.coord });
        const upgrading = state.jobs.some(
          (job) =>
            job.kind === "upgrade" &&
            job.coord.row === unit.coord.row &&
            job.coord.col === unit.coord.col,
        );
        // F15：大本营步兵不升级 —— 工兵永远不能沿铁路移动，等于把守军变成不能出击的靶子
        const isBase = world.baseInfantry[me].includes(unit.index);
        if (!isBase && !upgrading && ap + 1e-9 >= UPGRADE_COST && hasDemolishTarget(state, unit.coord, world.foe)) {
          actions.push({ kind: "upgrade", coord: unit.coord });
        }
        // F11：移开最后一个守军等于把大本营直接送空，不产生候选
        const lastDefender =
          world.baseInfantry[me].includes(unit.index) && baseInfantryHeld(world, me) <= 1;
        if (!lastDefender) {
          for (const to of railMoves(state, world, unit.index)) {
            actions.push({ kind: "move", coord: unit.coord, to });
          }
        }
        break;
      }
      default:
        break;
    }
  }

  // 建造：一次性建好规则缓存，六种选择共用（supply BFS 与铁路延伸集合都只算一次）
  const cache = makeRuleCache(state.board, me);
  for (const choice of BUILD_CHOICES) {
    if (ap + 1e-9 < BUILD_COST[choice]) continue;
    if (unitLimitReached(state, me, choice)) continue;
    for (const coord of getPlaceableCells(state.board, me, choice, cache)) {
      if (reservedAt(state, coord)) continue;
      actions.push({
        kind: "build",
        choice,
        coord,
        orientation: orientationToward(coord, foeBase),
        facing: facingToward(coord, foeBase),
      });
    }
  }

  // 铁路：每格 1 点、点击即落成。portfolio 只传路线末端一格；不传时全盘枚举（测试/兜底）
  if (ap + 1e-9 >= BUILD_COST.railway && railTarget !== null) {
    const coords: Coord[] =
      railTarget === undefined
        ? world.cells.map((cell) => ({ row: cell.row, col: cell.col }))
        : [railTarget];
    for (const coord of coords) {
      if (!canRailAt(state.board, me, coord, world.supplyKeys[me])) continue;
      if (reservedAt(state, coord)) continue;
      actions.push({
        kind: "build",
        choice: "railway",
        coord,
        orientation: "horizontal",
        facing: "up",
      });
    }
  }

  return actions;
}
