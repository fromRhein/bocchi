/**
 * 即时制机器人：对手建模 + 推演用的对手脚本。
 *
 * 组合搜索（PGS）里每个候选序列都要配一个「对手会怎么应」的假设，取多种假设里的最差结果（min）。
 * 这里不猜人心，只从局面里读出对手在做哪件事，再给一个对应的贪心脚本当推演对手。
 */
import { coordKey, getCell } from "../../game/board";
import { artilleryTargets } from "../../game/effects";
import { canPlacePiece, canRailAt, collectRailNetwork, type RuleCache } from "../../game/rules";
import type { BuildChoice, Coord, Piece, Player } from "../../game/types";
import { facingToward, orientationToward, type BotAction } from "./legal";
import { clockOfSim, simRules, type SimState } from "./simulate";
import { baseInfantryHeld, countByType, type World } from "./world";
import type { Goal, Plan } from "./planner";

export interface OpponentModel {
  /** 0..1，越大越爱压上 */
  aggression: number;
  /** 敌方铁路离我大本营的最近切比雪夫距离，Infinity 表示没铺过来 */
  railReach: number;
  artillery: number;
  poison: number;
  /** 对方大本营还剩几个步兵格有兵 */
  baseHeld: number;
  expected: Goal;
}

export function readOpponent(world: World, plan: Plan): OpponentModel {
  const railReach = minRailDistance(world);
  const counts = countByType(world, world.foe);
  const baseHeld = baseInfantryHeld(world, world.foe);
  let expected: Goal = "consolidate";
  if (plan.theirs.seconds < 15) expected = "push";
  else if (railReach <= 6) expected = "harass";
  return {
    aggression: plan.theirs.seconds < 15 ? 1 : railReach <= 8 ? 0.6 : 0.3,
    railReach,
    artillery: counts.artillery,
    poison: counts.poison,
    baseHeld,
    expected,
  };
}

function minRailDistance(world: World): number {
  const base = world.baseInfantry[world.me];
  let best = Number.POSITIVE_INFINITY;
  for (const cell of world.cells) {
    if (!cell.railway || cell.owner !== world.foe) continue;
    for (const index of base) {
      const target = world.cells[index];
      const distance = Math.max(Math.abs(target.row - cell.row), Math.abs(target.col - cell.col));
      if (distance < best) best = distance;
    }
  }
  return best;
}

export interface BuildScan {
  /** 只在这一点附近找（推演脚本只关心前线，不需要整盘） */
  near?: Coord | null;
  /** 搜索半径，默认 4 */
  radius?: number;
  rules?: RuleCache;
}

/**
 * 推演里可用的建造候选（直接对 SimState 判合法）。
 * 只在 near 周围扫描：整盘 getPlaceableCells 在 20 行棋盘上要遍历 1000+ 格，
 * 每次推演都要问好几遍，是单帧预算最大的开销（F16 性能）。
 */
export function simBuildable(
  sim: SimState,
  player: Player,
  choice: BuildChoice,
  scan: BuildScan = {},
): Coord[] {
  // 复用一份规则缓存：canPlacePiece 不带缓存时每次都要重算整盘补给
  const cache = scan.rules ?? simRules(sim, player);
  const near = scan.near ?? null;
  const radius = scan.radius ?? 4;
  const reserved = new Set(
    sim.jobs.filter((job) => job.kind === "build").map((job) => coordKey(job.coord)),
  );
  const rowFrom = near ? Math.max(1, near.row - radius) : 1;
  const rowTo = near ? Math.min(sim.rows, near.row + radius) : sim.rows;
  const colFrom = near ? Math.max(1, near.col - radius) : 1;
  const colTo = near ? Math.min(sim.cols, near.col + radius) : sim.cols;
  const result: Coord[] = [];
  for (let row = rowFrom; row <= rowTo; row++) {
    for (let col = colFrom; col <= colTo; col++) {
      const coord = { row, col };
      if (reserved.has(coordKey(coord))) continue;
      if (choice === "railway") {
        if (canRailAt(sim.board, player, coord, cache.supply)) result.push(coord);
        continue;
      }
      if (canPlacePiece(sim.board, player, choice, coord, cache)) result.push(coord);
    }
  }
  return result;
}

/**
 * 推演用的贪心脚本：一步一个动作，优先级从「直接打穿对方」到「铺铁路」。
 * attacking 为 true 时用 me 的身份推演（我方 playout），否则扮演对手。
 */
export function scriptedAction(
  sim: SimState,
  player: Player,
  focus: Coord | null,
  allowBuild = true,
): BotAction | null {
  const foe: Player = player === "red" ? "blue" : "red";
  const rules = simRules(sim, player);
  const supply = rules.supply;

  // 1. 炮兵开炮：优先打大本营步兵
  for (const cell of iterPieces(sim, player, "artillery")) {
    const clock = clockOfSim(sim, cell.piece!);
    if (clock.readyAt > sim.time) continue;
    if (!supply.has(coordKey(cell.coord))) continue;
    const targets = artilleryTargets(sim.board, cell.coord, cell.piece!.orientation, undefined, player);
    if (targets.length === 0) continue;
    const best = targets
      .map((target) => ({ target, value: targetValue(sim, target, player) }))
      .sort((a, b) => b.value - a.value)[0];
    if (best.value >= 8) return { kind: "fire", coord: cell.coord, target: best.target };
  }

  // 2. 贴脸爆炸：净收益为正才炸
  for (const cell of iterInfantry(sim, player)) {
    if (!supply.has(coordKey(cell.coord))) continue;
    if (cell.piece!.type === "sapper" && clockOfSim(sim, cell.piece!).readyAt > sim.time) continue;
    if (isLastBaseInfantry(sim, player, cell.coord)) continue;
    let gain = 0;
    for (const offset of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const row = cell.row + offset[0];
      const col = cell.col + offset[1];
      if (row < 1 || row > sim.rows || col < 1 || col > sim.cols) continue;
      const target = getCell(sim.board, row, col);
      if (!target.piece) continue;
      const value = pieceValue(sim, { row, col }, target.piece.type, target.piece.owner);
      gain += target.piece.owner === foe ? value : -value;
    }
    if (gain >= 8) return { kind: "bomb", coord: cell.coord };
  }

  if (!allowBuild) return null;

  // 3. 沿铁路移动：把我们的人往 focus 送
  if (focus) {
    for (const cell of iterInfantry(sim, player)) {
      if (cell.piece!.type !== "infantry") continue;
      const rail = railStepToward(sim, player, cell.coord, focus);
      if (rail) return { kind: "move", coord: cell.coord, to: rail };
    }
  }

  // 4. 建造（F9）：铁路优先 —— 步兵离开铁路就不能动，铺路链才是唯一推进手段。
  //    只在「真的把链条朝 anchor 推近」时才铺，否则退回建步兵/炮兵，避免无限铺自家门口。
  const ap = sim.ap[player];
  if (ap < 1) return null;
  const anchor = focus ?? baseAnchor(sim, foe);
  const railStep = railAdvance(sim, player, anchor, rules);
  if (railStep !== null) {
    return { kind: "build", choice: "railway", coord: railStep, orientation: "horizontal", facing: "up" };
  }
  if (ap < 2) return null;
  const infantryCells = simBuildable(sim, player, "infantry", { near: null, rules });
  if (infantryCells.length > 0) {
    const best = nearest(infantryCells, anchor);
    if (best) {
      return {
        kind: "build",
        choice: "infantry",
        coord: best,
        orientation: "horizontal",
        facing: facingToward(best, anchor),
      };
    }
  }
  const hasArtillery = iterPieces(sim, player, "artillery").length > 0;
  if (ap >= 4 && !hasArtillery) {
    const cells = simBuildable(sim, player, "artillery", { near: null, rules });
    const best = cells.length > 0 ? nearest(cells, anchor) : null;
    if (best) {
      return {
        kind: "build",
        choice: "artillery",
        coord: best,
        orientation: orientationToward(best, anchor),
        facing: facingToward(best, anchor),
      };
    }
  }
  return null;
}

function chebyshev(a: Coord, b: Coord): number {
  return Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col));
}

/** 铁路链的下一步：只在能把铁路链往 anchor 推近时才铺（F9） */
function railAdvance(sim: SimState, player: Player, anchor: Coord, rules: RuleCache): Coord | null {
  let bestRail = Number.POSITIVE_INFINITY;
  for (let row = 1; row <= sim.rows; row++) {
    for (let col = 1; col <= sim.cols; col++) {
      const cell = getCell(sim.board, row, col);
      if (!cell.railway) continue;
      if (cell.piece !== null && cell.piece.owner !== player) continue;
      const distance = chebyshev(anchor, { row, col });
      if (distance < bestRail) bestRail = distance;
    }
  }
  let best: Coord | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const coord of simBuildable(sim, player, "railway", { rules })) {
    const distance = chebyshev(anchor, coord);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = coord;
    }
  }
  if (best === null) return null;
  return bestDistance < bestRail ? best : null;
}



interface SimPieceCell {
  row: number;
  col: number;
  coord: Coord;
  piece: Piece;
}

function iterPieces(sim: SimState, player: Player, type: "artillery"): SimPieceCell[] {
  const result: SimPieceCell[] = [];
  for (let row = 1; row <= sim.rows; row++) {
    for (let col = 1; col <= sim.cols; col++) {
      const cell = getCell(sim.board, row, col);
      if (!cell.piece || cell.piece.owner !== player || cell.piece.type !== type) continue;
      result.push({ row, col, coord: { row, col }, piece: cell.piece });
    }
  }
  return result;
}

function iterInfantry(sim: SimState, player: Player): SimPieceCell[] {
  const result: SimPieceCell[] = [];
  for (let row = 1; row <= sim.rows; row++) {
    for (let col = 1; col <= sim.cols; col++) {
      const cell = getCell(sim.board, row, col);
      if (!cell.piece || cell.piece.owner !== player) continue;
      if (cell.piece.type !== "infantry" && cell.piece.type !== "sapper") continue;
      result.push({ row, col, coord: { row, col }, piece: cell.piece });
    }
  }
  return result;
}

function pieceValue(sim: SimState, coord: Coord, type: string, owner: Player | null): number {
  if (owner === null) return 0.5;
  if (type === "infantry" || type === "sapper") {
    return isBaseInfantryCoord(sim, coord) ? 100 : type === "sapper" ? 30 : 8;
  }
  if (type === "artillery") return 40;
  if (type === "poison") return 35;
  if (type === "fortress") return 6;
  return 0.5;
}

function targetValue(sim: SimState, coord: Coord, attacker: Player): number {
  const cell = getCell(sim.board, coord.row, coord.col);
  if (!cell.piece) return 0;
  if (cell.piece.owner === attacker) return -1;
  return pieceValue(sim, coord, cell.piece.type, cell.piece.owner);
}

function isBaseInfantryCoord(sim: SimState, coord: Coord): boolean {
  for (const player of ["red", "blue"] as Player[]) {
    for (const index of baseCellsOf(sim, player)) {
      const cell = sim.board[Math.floor(index / sim.cols)][index % sim.cols];
      if (cell && Math.floor(index / sim.cols) + 1 === coord.row && (index % sim.cols) + 1 === coord.col) return true;
    }
  }
  return false;
}

/** 大本营步兵格（SimState 里没有缓存，按棋盘几何重算） */
function baseCellsOf(sim: SimState, player: Player): number[] {
  const span = Math.min(4, Math.max(3, Math.floor(sim.rows / 2)));
  const col = player === "red" ? 1 : sim.cols;
  const startRow = player === "red" ? 1 : sim.rows - span + 1;
  const cells: number[] = [];
  for (let offset = 1; offset <= span - 2; offset++) {
    const row = startRow + offset;
    cells.push((row - 1) * sim.cols + (col - 1));
  }
  return cells;
}

function isLastBaseInfantry(sim: SimState, player: Player, coord: Coord): boolean {
  const own = baseCellsOf(sim, player).filter((index) => {
    const row = Math.floor(index / sim.cols) + 1;
    const col = (index % sim.cols) + 1;
    const cell = getCell(sim.board, row, col);
    return cell.piece !== null && cell.piece.owner === player &&
      (cell.piece.type === "infantry" || cell.piece.type === "sapper");
  });
  if (own.length > 1) return false;
  return own.some((index) => {
    const row = Math.floor(index / sim.cols) + 1;
    const col = (index % sim.cols) + 1;
    return row === coord.row && col === coord.col;
  });
}

function baseAnchor(sim: SimState, player: Player): Coord {
  const index = baseCellsOf(sim, player)[0];
  const row = Math.floor(index / sim.cols) + 1;
  const col = (index % sim.cols) + 1;
  return { row, col };
}

function nearest(cells: Coord[], anchor: Coord): Coord | null {
  let best: Coord | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const cell of cells) {
    const distance = Math.abs(cell.row - anchor.row) + Math.abs(cell.col - anchor.col);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = cell;
    }
  }
  return best;
}

/** 站在己方铁路上的兵能否沿铁路朝 focus 走一步 */
function railStepToward(sim: SimState, player: Player, from: Coord, focus: Coord): Coord | null {
  const network = collectRailNetwork(sim.board, player, from, true, true);
  if (network.length <= 1) return null;
  let best: Coord | null = null;
  let bestDistance = Math.abs(from.row - focus.row) + Math.abs(from.col - focus.col);
  for (const coord of network) {
    const distance = Math.abs(coord.row - focus.row) + Math.abs(coord.col - focus.col);
    if (distance >= bestDistance) continue;
    const cell = getCell(sim.board, coord.row, coord.col);
    if (cell.piece !== null || cell.gas) continue;
    bestDistance = distance;
    best = coord;
  }
  return best;
}
