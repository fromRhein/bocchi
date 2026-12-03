/**
 * 旧版即时制机器人（R28 时期的随机实现）——仅作归档与胜率对照基准，不再被游戏引用。
 *
 * 原文件：src/instant/bot.ts。R30 起即时制机器人改为 src/instant/bot/ 下的分层实现，
 * 本文件保留下来，供 src/instant/bot/match.test.ts 做「新对旧」胜率对照。
 */
import { inBounds } from "../src/game/board";
import type { BuildChoice, Coord, Direction8, Orientation } from "../src/game/types";
import {
  apOf,
  artilleryReady,
  bomb,
  enemyBaseCenter,
  expandFortress,
  fire,
  fireTargets,
  gasTurnReady,
  moveAlongRail,
  moveTargets,
  placeableCells,
  placeAt,
  piecesOf,
  turnGas,
  turnArtillery,
  upgrade,
} from "../src/instant/engine";
import type { ActionResult, InstantState } from "../src/instant/engine";

/** 机器人每次思考后至少隔 300ms 再动，避免一帧内把点数花光 */
const BOT_INTERVAL = 300;

type Owned = { coord: Coord; piece: import("../src/game/types").Piece };

function randomOf<T>(items: T[]): T | null {
  if (items.length === 0) return null;
  return items[Math.floor(Math.random() * items.length)] ?? null;
}

/** 从 a 指向 b 的八方向 */
function directionTo(from: Coord, to: Coord): Direction8 {
  const dr = Math.sign(to.row - from.row);
  const dc = Math.sign(to.col - from.col);
  if (dr < 0 && dc === 0) return "up";
  if (dr < 0 && dc > 0) return "upRight";
  if (dr === 0 && dc > 0) return "right";
  if (dr > 0 && dc > 0) return "downRight";
  if (dr > 0 && dc === 0) return "down";
  if (dr > 0 && dc < 0) return "downLeft";
  if (dr === 0 && dc < 0) return "left";
  return "upLeft";
}

function distance(a: Coord, b: Coord): number {
  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col);
}

function mine(state: InstantState): Owned[] {
  return piecesOf(state, state.botSide);
}

function hasEnemyNear(state: InstantState, coord: Coord, range: number): boolean {
  for (let dr = -range; dr <= range; dr++) {
    for (let dc = -range; dc <= range; dc++) {
      if (dr === 0 && dc === 0) continue;
      const row = coord.row + dr;
      const col = coord.col + dc;
      if (!inBounds(row, col)) continue;
      const piece = state.board[row - 1]?.[col - 1]?.piece ?? null;
      // 屏障属于中立单位（owner 为 null），不能当成敌人，否则机器人会炸掉自家大本营
      if (piece !== null && piece.owner !== null && piece.owner !== state.botSide) return true;
    }
  }
  return false;
}

function tryFire(state: InstantState): ActionResult | null {
  for (const unit of mine(state)) {
    if (unit.piece.type !== "artillery") continue;
    if (!artilleryReady(state, unit.coord)) continue;
    const target = randomOf(fireTargets(state, unit.coord));
    if (target === null) continue;
    const result = fire(state, state.botSide, unit.coord, target);
    if (result.ok) return result;
  }
  return null;
}

function tryBomb(state: InstantState): ActionResult | null {
  for (const unit of mine(state)) {
    if (unit.piece.type !== "infantry" && unit.piece.type !== "sapper") continue;
    if (!hasEnemyNear(state, unit.coord, 1)) continue;
    const result = bomb(state, state.botSide, unit.coord);
    if (result.ok) return result;
  }
  return null;
}

function tryGasTurn(state: InstantState): ActionResult | null {
  const target = enemyBaseCenter(state, state.botSide);
  for (const unit of mine(state)) {
    if (unit.piece.type !== "poison") continue;
    if (!gasTurnReady(state, unit.coord)) continue;
    const result = turnGas(state, state.botSide, unit.coord, directionTo(unit.coord, target));
    if (result.ok) return result;
  }
  return null;
}

function tryExpand(state: InstantState): ActionResult | null {
  if (apOf(state, state.botSide) < 2) return null;
  for (const unit of mine(state)) {
    if (unit.piece.type !== "fortress" || unit.piece.expanded) continue;
    if (!hasEnemyNear(state, unit.coord, 1)) continue;
    const result = expandFortress(state, state.botSide, unit.coord);
    if (result.ok) return result;
  }
  return null;
}

function tryMove(state: InstantState): ActionResult | null {
  for (const unit of mine(state)) {
    if (unit.piece.type !== "infantry" && unit.piece.type !== "sapper" && unit.piece.type !== "artillery") continue;
    // 工兵升级后永久不能移动
    if (unit.piece.type === "sapper" && unit.piece.upgradedAtTurn !== undefined) continue;
    const target = randomOf(moveTargets(state, unit.coord));
    if (target === null) continue;
    const result = moveAlongRail(state, state.botSide, unit.coord, target);
    if (result.ok) return result;
  }
  return null;
}

function tryTurnArtillery(state: InstantState): ActionResult | null {
  if (apOf(state, state.botSide) < 1) return null;
  for (const unit of mine(state)) {
    if (unit.piece.type !== "artillery") continue;
    if (fireTargets(state, unit.coord).length > 0) continue;
    const result = turnArtillery(state, state.botSide, unit.coord);
    if (result.ok) return result;
  }
  return null;
}

function tryUpgrade(state: InstantState): ActionResult | null {
  if (apOf(state, state.botSide) < 4) return null;
  const target = enemyBaseCenter(state, state.botSide);
  const candidates = mine(state)
    .filter((unit) => unit.piece.type === "infantry")
    .sort((a, b) => distance(a.coord, target) - distance(b.coord, target));
  for (const unit of candidates) {
    const result = upgrade(state, state.botSide, unit.coord);
    if (result.ok) return result;
  }
  return null;
}

function buildChoice(state: InstantState): BuildChoice | null {
  const units = mine(state);
  const artilleryCount = units.filter((unit) => unit.piece.type === "artillery").length;
  const poisonCount = units.filter((unit) => unit.piece.type === "poison").length;
  const available = apOf(state, state.botSide);
  if (available >= 3 && placeableCells(state, state.botSide, "fortress").length > 0) return "fortress";
  if (available >= 2) {
    if (poisonCount < 3 && placeableCells(state, state.botSide, "poison").length > 0) return "poison";
    if (artilleryCount < 3 && placeableCells(state, state.botSide, "artillery").length > 0) return "artillery";
    if (placeableCells(state, state.botSide, "infantry").length > 0) return "infantry";
  }
  if (available >= 1) {
    if (placeableCells(state, state.botSide, "railway").length > 0) return "railway";
    if (placeableCells(state, state.botSide, "barrier").length > 0) return "barrier";
  }
  return null;
}

function tryBuild(state: InstantState): ActionResult | null {
  const choice = buildChoice(state);
  if (choice === null) return null;
  const cells = placeableCells(state, state.botSide, choice);
  if (cells.length === 0) return null;
  const target = enemyBaseCenter(state, state.botSide);
  cells.sort((a, b) => distance(a, target) - distance(b, target));
  const coord = cells[Math.floor(Math.random() * Math.min(4, cells.length))] ?? cells[0]!;
  const orientation: Orientation = Math.random() < 0.5 ? "horizontal" : "vertical";
  const result = placeAt(state, state.botSide, choice, coord, orientation, directionTo(coord, target));
  return result.ok ? result : null;
}

/**
 * 旧版即时制机器人：每 300ms 尝试一步。
 * 优先级：开炮 > 毒气转向 > 爆炸 > 沿铁路移动 > 防守展开 > 炮口转向 > 升级 > 建造。
 */
export function stepInstantBot(state: InstantState): ActionResult | null {
  if (state.paused || state.winner !== null) return null;
  if (state.time < state.botNext) return null;
  state.botNext = state.time + BOT_INTERVAL;

  return (
    tryFire(state) ??
    tryGasTurn(state) ??
    tryBomb(state) ??
    tryMove(state) ??
    tryExpand(state) ??
    tryTurnArtillery(state) ??
    tryUpgrade(state) ??
    tryBuild(state)
  );
}
