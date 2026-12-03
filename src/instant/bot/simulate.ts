/**
 * 即时制机器人：纯函数前向模型。
 *
 * 为什么不直接克隆 InstantState：它的 queue 是闭包（不可序列化）、clocks 以 Piece 对象身份为键、
 * 还混着 UI 的选中状态。所以这里用一份「可深拷贝的等价状态」（SimState）重放引擎规则：
 * 棋盘、时间、双方行动点、建造/移动任务、每个棋子的计时器。
 *
 * 规则来源直接用 src/game 的纯函数（fireAt/bombAt/expandFortressAt/spreadGasOnce/computeSupplyCells…），
 * 只有「什么时候触发、扣多少点、计时器怎么走」这部分照抄 src/instant/engine.ts 的 tick 与动作函数。
 * 一致性由 simulate.test.ts 守住：同一串动作，引擎与模拟器走完后棋盘必须逐格相同。
 *
 * 已知近似（够用就好，别当 bug）：
 *  - 快照里「进行中的建造」不会带进来（SimState 从 0 个任务开始），所以推演假设下一步才开工；
 *  - 对手的行动点取与己方相同（真实值玩家侧不可见）；
 *  - 没有暂停、队列、音效、提示文字这些 UI 语义。
 */
import { coordKey, getCell, isOwnRailway, makePiece, neighbors4 } from "../../game/board";
import {
  applyAllGasEffects,
  artilleryTargets,
  bombAt,
  checkVictory,
  decayGasForPlayer,
  dissolveGasOf,
  expandFortressAt,
  fireAt,
  markGasCloudStopped,
  spreadGasOnce,
} from "../../game/effects";
import {
  MAX_ARTILLERY,
  MAX_POISON,
  canPlacePiece,
  canRailAt,
  collectRailNetwork,
  countPieces,
  sapperBarrierTargets,
  sapperRailTargets,
  type RuleCache,
} from "../../game/rules";
import { computeSupplyCells } from "../../game/supply";
import type {
  Board,
  BuildChoice,
  Coord,
  Direction8,
  Orientation,
  Piece,
  PieceType,
  Player,
} from "../../game/types";
import {
  ARTILLERY_COOLDOWN,
  BUILD_COST,
  BUILD_TIME,
  DEMOLISH_TIME,
  EXPAND_COST,
  EXPAND_TIME,
  FORTRESS_READY_DELAY,
  GAS_INTERVAL,
  MOVE_STEP_MS,
  SAPPER_BOMB_COOLDOWN,
  TURN_COST,
  UPGRADE_COST,
  UPGRADE_TIME,
  type InstantState,
  type PieceClock,
} from "../engine";
import type { BotAction } from "./legal";
import { readWorld, type World } from "./world";

const PLAYERS: Player[] = ["red", "blue"];

export interface SimJob {
  id: number;
  kind: "build" | "upgrade" | "expand" | "demolish";
  owner: Player;
  coord: Coord;
  choice?: BuildChoice;
  orientation?: Orientation;
  facing?: Direction8;
  start: number;
  finish: number;
  cost: number;
}

export interface SimMove {
  owner: Player;
  /** path[0] 是当前格，最后一个是终点 */
  path: Coord[];
  nextStepAt: number;
}

/** 可深拷贝的等价状态 */
export interface SimState {
  board: Board;
  rows: number;
  cols: number;
  time: number;
  ap: Record<Player, number>;
  apRate: number;
  clocks: Map<Piece, PieceClock>;
  jobs: SimJob[];
  moves: SimMove[];
  nextDecay: Record<Player, number>;
  winner: Player | null;
  nextJobId: number;
  serialSeed: number;
  /** 棋盘每被改动一次就加一，用来让补给缓存失效 */
  dirty: number;
}

function freshClock(): PieceClock {
  return {
    readyAt: 0,
    builtAt: 0,
    nextGasAt: Number.POSITIVE_INFINITY,
    gasTurnAt: 0,
    supplied: true,
  };
}

function clockFor(sim: SimState, piece: Piece): PieceClock {
  let clock = sim.clocks.get(piece);
  if (!clock) {
    clock = freshClock();
    if (piece.type === "poison") clock.nextGasAt = sim.time + GAS_INTERVAL;
    sim.clocks.set(piece, clock);
  }
  return clock;
}

/** 取（必要时创建）某个棋子在模拟状态里的计时器 */
export function clockOfSim(sim: SimState, piece: Piece): PieceClock {
  return clockFor(sim, piece);
}

/** 从世界快照建一份可推演的状态 */
export function createSim(world: World): SimState {
  const board: Board = [];
  for (let row = 1; row <= world.rows; row++) {
    const line = [];
    for (let col = 1; col <= world.cols; col++) {
      const cell = getCell(world.board, row, col);
      line.push({
        railway: cell.railway,
        gas: cell.gas,
        gasSource: cell.gasSource,
        gasOrder: cell.gasOrder,
        gasStopped: cell.gasStopped,
        piece: cell.piece ? { ...cell.piece } : null,
      });
    }
    board.push(line);
  }
  const sim: SimState = {
    board,
    rows: world.rows,
    cols: world.cols,
    time: world.time,
    ap: { red: world.ap, blue: world.ap },
    apRate: world.apRate,
    clocks: new Map<Piece, PieceClock>(),
    jobs: [],
    moves: [],
    nextDecay: { red: world.time + GAS_INTERVAL, blue: world.time + GAS_INTERVAL },
    winner: null,
    nextJobId: 1,
    serialSeed: 0,
    dirty: 0,
  };
  for (const cell of world.cells) {
    if (cell.owner === null) continue;
    const piece = getCell(board, cell.row, cell.col).piece;
    if (!piece) continue;
    const clock = freshClock();
    clock.readyAt = cell.readyAt;
    clock.builtAt = cell.builtAt;
    clock.nextGasAt = cell.nextGasAt;
    clock.gasTurnAt = cell.gasTurnAt;
    clock.supplied = true;
    sim.clocks.set(piece, clock);
    if (piece.type === "fortress" && piece.serial !== undefined) {
      sim.serialSeed = Math.max(sim.serialSeed, piece.serial);
    }
  }
  return sim;
}

/** 深拷贝：之后的改动互不影响 */
export function cloneSim(sim: SimState): SimState {
  const board: Board = [];
  const remap = new Map<Piece, Piece>();
  for (let row = 1; row <= sim.rows; row++) {
    const line = [];
    for (let col = 1; col <= sim.cols; col++) {
      const cell = getCell(sim.board, row, col);
      const piece = cell.piece ? { ...cell.piece } : null;
      if (piece && cell.piece) remap.set(cell.piece, piece);
      line.push({
        railway: cell.railway,
        gas: cell.gas,
        gasSource: cell.gasSource,
        gasOrder: cell.gasOrder,
        gasStopped: cell.gasStopped,
        piece,
      });
    }
    board.push(line);
  }
  const clocks = new Map<Piece, PieceClock>();
  for (const [piece, clock] of sim.clocks) {
    const copy = remap.get(piece);
    if (copy) clocks.set(copy, { ...clock });
  }
  return {
    board,
    rows: sim.rows,
    cols: sim.cols,
    time: sim.time,
    ap: { red: sim.ap.red, blue: sim.ap.blue },
    apRate: sim.apRate,
    clocks,
    jobs: sim.jobs.map((job) => ({ ...job, coord: { ...job.coord } })),
    moves: sim.moves.map((move) => ({
      owner: move.owner,
      path: move.path.map((coord) => ({ ...coord })),
      nextStepAt: move.nextStepAt,
    })),
    nextDecay: { red: sim.nextDecay.red, blue: sim.nextDecay.blue },
    winner: sim.winner,
    nextJobId: sim.nextJobId,
    serialSeed: sim.serialSeed,
    dirty: sim.dirty,
  };
}

/** 把模拟器伪装成 InstantState 交给 readWorld（readWorld 只读这几个字段） */
export function simWorld(sim: SimState, me: Player): World {
  const foe: Player = me === "red" ? "blue" : "red";
  const fake = {
    board: sim.board,
    rows: sim.rows,
    time: sim.time,
    ap: sim.ap[me],
    botAp: sim.ap[me],
    apRate: sim.apRate,
    paused: false,
    botSide: me,
    humanSide: foe,
    clocks: sim.clocks,
    jobs: sim.jobs,
  } as unknown as InstantState;
  return readWorld(fake);
}

interface SupplyCache {
  dirty: number;
  sets: Record<Player, Set<string>> | null;
}

const supplyCaches = new WeakMap<SimState, SupplyCache>();

/** 棋盘一改动就调用：补给缓存立刻作废 */
function bump(sim: SimState): void {
  sim.dirty++;
}

/**
 * 某方的补给格集合（带缓存）。
 * computeSupplyCells 每次都要重建整盘 Set<string>，推演里每步要问十几次，是最大的分配来源，
 * 所以按 dirty 计数缓存，并且一次把双方都算出来。
 */
function supplyOf(sim: SimState, player: Player): Set<string> {
  let cache = supplyCaches.get(sim);
  if (!cache) {
    cache = { dirty: -1, sets: null };
    supplyCaches.set(sim, cache);
  }
  if (cache.sets === null || cache.dirty !== sim.dirty) {
    cache.sets = {
      red: computeSupplyCells(sim.board, "red"),
      blue: computeSupplyCells(sim.board, "blue"),
    };
    cache.dirty = sim.dirty;
  }
  return cache.sets[player];
}

function suppliedAt(sim: SimState, player: Player, coord: Coord): boolean {
  return supplyOf(sim, player).has(coordKey(coord));
}

interface RuleCacheBundle {
  dirty: number;
  caches: Record<Player, RuleCache>;
}

const ruleCacheBundles = new WeakMap<SimState, RuleCacheBundle>();

function countsOf(sim: SimState, player: Player): Record<PieceType, number> {
  const counts: Record<PieceType, number> = {
    infantry: 0,
    sapper: 0,
    barrier: 0,
    fortress: 0,
    artillery: 0,
    poison: 0,
  };
  for (const row of sim.board) {
    for (const cell of row) {
      const piece = cell.piece;
      if (!piece || piece.owner !== player) continue;
      counts[piece.type] += 1;
    }
  }
  return counts;
}

/**
 * 推演内部的规则缓存：补给集合直接复用 supplyOf 的缓存，只额外扫一遍棋子数。
 * 之前推演里每次建东西都调 canPlacePiece 且不带缓存，等于每问一次就重算整盘补给 BFS，
 * 20 行棋盘上一次推演 6ms 主要就花在这里（F16 性能）。
 */
export function simRules(sim: SimState, player: Player): RuleCache {
  let bundle = ruleCacheBundles.get(sim);
  if (!bundle || bundle.dirty !== sim.dirty) {
    bundle = {
      dirty: sim.dirty,
      caches: {
        red: { supply: supplyOf(sim, "red"), counts: countsOf(sim, "red"), railReach: null, infantryAdjacent: null },
        blue: { supply: supplyOf(sim, "blue"), counts: countsOf(sim, "blue"), railReach: null, infantryAdjacent: null },
      },
    };
    ruleCacheBundles.set(sim, bundle);
  }
  return bundle.caches[player];
}

function syncSupply(sim: SimState): void {
  for (const player of PLAYERS) {
    const supply = supplyOf(sim, player);
    for (let row = 1; row <= sim.rows; row++) {
      for (let col = 1; col <= sim.cols; col++) {
        const piece = getCell(sim.board, row, col).piece;
        if (!piece || piece.owner !== player) continue;
        const clock = clockFor(sim, piece);
        const supplied = supply.has(coordKey({ row, col }));
        if (clock.supplied === supplied) continue;
        clock.supplied = supplied;
        if (!supplied) continue;
        if (piece.type === "artillery") {
          clock.readyAt = Math.max(clock.readyAt, sim.time + ARTILLERY_COOLDOWN);
        } else if (piece.type === "poison") {
          clock.nextGasAt = Math.max(clock.nextGasAt, sim.time + GAS_INTERVAL);
          if (piece.gasBlocked) clock.gasTurnAt = Math.max(clock.gasTurnAt, sim.time + GAS_INTERVAL);
        } else if (piece.type === "sapper") {
          clock.readyAt = Math.max(clock.readyAt, sim.time + SAPPER_BOMB_COOLDOWN);
        }
      }
    }
  }
}

function afterBoardChange(sim: SimState): void {
  bump(sim);
  applyAllGasEffects(sim.board);
  syncSupply(sim);
  const winner = checkVictory(sim.board);
  if (winner !== null && sim.winner === null) sim.winner = winner;
}

function processJobs(sim: SimState): void {
  const due = sim.jobs.filter((job) => job.finish <= sim.time).sort((a, b) => a.finish - b.finish);
  if (due.length === 0) return;
  sim.jobs = sim.jobs.filter((job) => job.finish > sim.time);
  for (const job of due) {
    if (sim.winner !== null) return;
    const cell = getCell(sim.board, job.coord.row, job.coord.col);
    if (job.kind === "build") {
      const choice = job.choice;
      if (!choice) continue;
      if (!suppliedAt(sim, job.owner, job.coord)) {
        sim.ap[job.owner] += job.cost;
        continue;
      }
      if (choice === "railway") {
        if (cell.railway || cell.gas) {
          sim.ap[job.owner] += job.cost;
          continue;
        }
        cell.railway = true;
      } else {
        if (cell.piece || cell.gas || (cell.railway && choice !== "infantry" && choice !== "artillery")) {
          sim.ap[job.owner] += job.cost;
          continue;
        }
        const piece = makePiece(choice, job.owner);
        if (choice === "fortress") piece.serial = ++sim.serialSeed;
        if (choice === "artillery") piece.orientation = job.orientation ?? "horizontal";
        if (choice === "poison") {
          piece.facing = job.facing ?? "up";
          piece.gasCells = [];
          piece.gasPath = [];
          piece.gasBlocked = false;
          piece.gasActive = true;
        }
        cell.piece = piece;
        const clock = clockFor(sim, piece);
        clock.builtAt = sim.time;
        clock.nextGasAt = sim.time + GAS_INTERVAL;
        clock.readyAt =
          sim.time + (choice === "artillery" ? ARTILLERY_COOLDOWN : choice === "poison" ? GAS_INTERVAL : 0);
      }
    } else if (job.kind === "upgrade") {
      if (!cell.piece || cell.piece.type !== "infantry" || cell.piece.owner !== job.owner) {
        sim.ap[job.owner] += job.cost;
        continue;
      }
      cell.piece.type = "sapper";
      cell.piece.upgradedAtTurn = Math.floor(sim.time / 1000);
      clockFor(sim, cell.piece).readyAt = sim.time + SAPPER_BOMB_COOLDOWN;
    } else if (job.kind === "expand") {
      if (!cell.piece || cell.piece.type !== "fortress" || cell.piece.owner !== job.owner) {
        sim.ap[job.owner] += job.cost;
        continue;
      }
      expandFortressAt(sim.board, job.coord);
      sim.clocks.delete(cell.piece);
    } else if (job.kind === "demolish") {
      if (cell.piece && cell.piece.type === "barrier") cell.piece = null;
      else if (cell.railway) cell.railway = false;
    }
    afterBoardChange(sim);
  }
}

function processMoves(sim: SimState): void {
  if (sim.moves.length === 0) return;
  for (const job of [...sim.moves]) {
    while (sim.time >= job.nextStepAt && job.path.length > 1 && sim.winner === null) {
      const from = job.path[0];
      const next = job.path[1];
      const source = getCell(sim.board, from.row, from.col);
      const target = getCell(sim.board, next.row, next.col);
      const piece = source.piece;
      if (!piece || piece.owner !== job.owner || target.piece !== null || target.gas) {
        sim.moves = sim.moves.filter((item) => item !== job);
        break;
      }
      target.piece = piece;
      source.piece = null;
      bump(sim);
      job.path.shift();
      job.nextStepAt += MOVE_STEP_MS;
      clockFor(sim, piece).readyAt = sim.time + ARTILLERY_COOLDOWN;
      if (job.path.length <= 1) {
        sim.moves = sim.moves.filter((item) => item !== job);
        break;
      }
    }
  }
}

function processGas(sim: SimState): void {
  for (const player of PLAYERS) {
    const supply = supplyOf(sim, player);
    for (let row = 1; row <= sim.rows; row++) {
      for (let col = 1; col <= sim.cols; col++) {
        const coord = { row, col };
        const cell = getCell(sim.board, row, col);
        const piece = cell.piece;
        if (!piece || piece.owner !== player || piece.type !== "poison") continue;
        if (!supply.has(coordKey(coord))) {
          if ((piece.gasCells ?? []).length > 0) {
            dissolveGasOf(sim.board, piece);
            bump(sim);
          }
          continue;
        }
        if (cell.gas) {
          markGasCloudStopped(sim.board, piece);
          continue;
        }
        if (piece.gasBlocked) continue;
        const clock = clockFor(sim, piece);
        if (sim.time >= clock.nextGasAt) {
          spreadGasOnce(sim.board, coord, piece, player);
          bump(sim);
          clock.nextGasAt = sim.time + GAS_INTERVAL;
          if (piece.gasBlocked) {
            clock.gasTurnAt = sim.time + GAS_INTERVAL;
            sim.nextDecay[player] = sim.time + GAS_INTERVAL;
            markGasCloudStopped(sim.board, piece);
          }
          applyAllGasEffects(sim.board);
          bump(sim);
        }
      }
    }
    if (sim.time >= sim.nextDecay[player]) {
      sim.nextDecay[player] = sim.time + GAS_INTERVAL;
      decayGasForPlayer(sim.board, player);
      bump(sim);
    }
  }
}

/** 推进一帧（与 engine.tick 的顺序一致） */
export function tickSim(sim: SimState, deltaMs: number): void {
  if (sim.winner !== null || deltaMs <= 0) return;
  sim.time += deltaMs;
  const gain = (sim.apRate * deltaMs) / 1000;
  sim.ap.red += gain;
  sim.ap.blue += gain;
  syncSupply(sim);
  processJobs(sim);
  processMoves(sim);
  processGas(sim);
  if (sim.winner === null) {
    const winner = checkVictory(sim.board);
    if (winner !== null) sim.winner = winner;
  }
}

function unitLimitReached(sim: SimState, player: Player, choice: BuildChoice): boolean {
  if (choice !== "artillery" && choice !== "poison") return false;
  const limit = choice === "artillery" ? MAX_ARTILLERY : MAX_POISON;
  const type = choice;
  const built = countPieces(sim.board, player, type);
  const pending = sim.jobs.filter(
    (job) => job.kind === "build" && job.owner === player && job.choice === choice,
  ).length;
  return built + pending >= limit;
}

function reservedAt(sim: SimState, coord: Coord): boolean {
  return sim.jobs.some((job) => job.kind === "build" && coordKey(job.coord) === coordKey(coord));
}

function artilleryReadySim(sim: SimState, coord: Coord): boolean {
  const piece = getCell(sim.board, coord.row, coord.col).piece;
  if (!piece || piece.owner === null || piece.type !== "artillery") return false;
  if (getCell(sim.board, coord.row, coord.col).gas) return false;
  if (!suppliedAt(sim, piece.owner, coord)) return false;
  return clockFor(sim, piece).readyAt <= sim.time;
}

function gasTurnReadySim(sim: SimState, coord: Coord): boolean {
  const piece = getCell(sim.board, coord.row, coord.col).piece;
  if (!piece || piece.owner === null || piece.type !== "poison") return false;
  if (!piece.gasBlocked) return false;
  if (!suppliedAt(sim, piece.owner, coord)) return false;
  return clockFor(sim, piece).gasTurnAt <= sim.time;
}

/** 沿连通铁路的最短路径（含起点与终点） */
function railPathTo(sim: SimState, from: Coord, to: Coord, player: Player): Coord[] {
  const network = collectRailNetwork(sim.board, player, from, true, true);
  const allowed = new Set(network.map(coordKey));
  const targetKey = coordKey(to);
  if (!allowed.has(targetKey)) return [];
  const previous = new Map<string, string | null>([[coordKey(from), null]]);
  const queue: Coord[] = [from];
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    if (coordKey(current) === targetKey) break;
    for (const near of neighbors4(current)) {
      const key = coordKey(near);
      if (!allowed.has(key) || previous.has(key)) continue;
      const cell = getCell(sim.board, near.row, near.col);
      if (cell.piece && cell.piece.owner !== player) continue;
      previous.set(key, coordKey(current));
      queue.push(near);
    }
  }
  if (!previous.has(targetKey)) return [];
  const path: Coord[] = [];
  let cursor: string | null = targetKey;
  while (cursor !== null) {
    const [row, col] = cursor.split(",").map(Number);
    path.push({ row, col });
    cursor = previous.get(cursor) ?? null;
  }
  return path.reverse();
}

/** 该单位能不能沿铁路走到 to（与引擎 moveTargets 的判据一致） */
function canMoveTo(sim: SimState, from: Coord, to: Coord): boolean {
  const source = getCell(sim.board, from.row, from.col);
  const piece = source.piece;
  if (!piece || piece.owner === null) return false;
  if (piece.type !== "infantry" && piece.type !== "artillery") return false;
  if (!isOwnRailway(source, piece.owner)) return false;
  if (source.gas) return false;
  if (!suppliedAt(sim, piece.owner, from)) return false;
  if (piece.type === "artillery" && clockFor(sim, piece).readyAt > sim.time) return false;
  const target = getCell(sim.board, to.row, to.col);
  if (target.piece !== null || target.gas) return false;
  return railPathTo(sim, from, to, piece.owner).length > 1;
}

/** 在模拟器里执行一个动作；成功返回 true */
export function applySimAction(sim: SimState, player: Player, action: BotAction): boolean {
  if (sim.winner !== null) return false;
  const coord = action.coord;
  const cell = getCell(sim.board, coord.row, coord.col);
  switch (action.kind) {
    case "build": {
      const choice = action.choice;
      if (unitLimitReached(sim, player, choice)) return false;
      if (reservedAt(sim, coord)) return false;
      const cost = BUILD_COST[choice];
      if (sim.ap[player] + 1e-9 < cost) return false;
      if (choice === "railway") {
        if (!canRailAt(sim.board, player, coord, supplyOf(sim, player))) return false;
        sim.ap[player] -= cost;
        cell.railway = true;
        bump(sim);
        syncSupply(sim);
        return true;
      }
      if (!canPlacePiece(sim.board, player, choice, coord, simRules(sim, player))) return false;
      sim.ap[player] -= cost;
      sim.jobs.push({
        id: sim.nextJobId++,
        kind: "build",
        owner: player,
        coord: { ...coord },
        choice,
        orientation: action.orientation,
        facing: action.facing,
        start: sim.time,
        finish: sim.time + BUILD_TIME[choice],
        cost,
      });
      return true;
    }
    case "fire": {
      if (!artilleryReadySim(sim, coord)) return false;
      const piece = cell.piece;
      if (!piece || piece.owner !== player) return false;
      const targets = artilleryTargets(sim.board, coord, piece.orientation, undefined, player);
      if (!targets.some((item) => item.row === action.target.row && item.col === action.target.col)) {
        return false;
      }
      if (!fireAt(sim.board, action.target)) return false;
      clockFor(sim, piece).readyAt = sim.time + ARTILLERY_COOLDOWN;
      afterBoardChange(sim);
      return true;
    }
    case "turnArtillery": {
      if (!artilleryReadySim(sim, coord)) return false;
      const piece = cell.piece;
      if (!piece || piece.owner !== player) return false;
      if (sim.ap[player] + 1e-9 < TURN_COST) return false;
      sim.ap[player] -= TURN_COST;
      piece.orientation = piece.orientation === "horizontal" ? "vertical" : "horizontal";
      clockFor(sim, piece).readyAt = sim.time + ARTILLERY_COOLDOWN;
      return true;
    }
    case "turnGas": {
      if (!gasTurnReadySim(sim, coord)) return false;
      const piece = cell.piece;
      if (!piece || piece.owner !== player) return false;
      if (sim.ap[player] + 1e-9 < TURN_COST) return false;
      sim.ap[player] -= TURN_COST;
      markGasCloudStopped(sim.board, piece);
      for (const gasCell of piece.gasCells ?? []) {
        if (gasCell.row < 1 || gasCell.row > sim.rows) continue;
        if (gasCell.col < 1 || gasCell.col > sim.cols) continue;
        const target = getCell(sim.board, gasCell.row, gasCell.col);
        if (target.gas === piece.owner) target.gasStopped = true;
      }
      piece.gasBlocked = false;
      piece.gasPath = [];
      piece.gasTurnReady = false;
      piece.facing = action.facing;
      const clock = clockFor(sim, piece);
      clock.nextGasAt = sim.time + GAS_INTERVAL;
      clock.gasTurnAt = Number.POSITIVE_INFINITY;
      return true;
    }
    case "upgrade": {
      const piece = cell.piece;
      if (!piece || piece.owner !== player || piece.type !== "infantry") return false;
      if (!suppliedAt(sim, player, coord)) return false;
      if (sim.jobs.some((job) => job.kind === "upgrade" && coordKey(job.coord) === coordKey(coord))) {
        return false;
      }
      if (sim.ap[player] + 1e-9 < UPGRADE_COST) return false;
      sim.ap[player] -= UPGRADE_COST;
      sim.jobs.push({
        id: sim.nextJobId++,
        kind: "upgrade",
        owner: player,
        coord: { ...coord },
        start: sim.time,
        finish: sim.time + UPGRADE_TIME,
        cost: UPGRADE_COST,
      });
      return true;
    }
    case "bomb": {
      const piece = cell.piece;
      if (!piece || piece.owner !== player) return false;
      if (piece.type !== "infantry" && piece.type !== "sapper") return false;
      if (!suppliedAt(sim, player, coord)) return false;
      if (piece.type === "sapper" && clockFor(sim, piece).readyAt > sim.time) return false;
      bombAt(sim.board, coord);
      sim.clocks.delete(piece);
      afterBoardChange(sim);
      return true;
    }
    case "expand": {
      const piece = cell.piece;
      if (!piece || piece.owner !== player || piece.type !== "fortress") return false;
      if (piece.expanded) return false;
      if (!suppliedAt(sim, player, coord)) return false;
      if (clockFor(sim, piece).builtAt + FORTRESS_READY_DELAY > sim.time) return false;
      if (sim.ap[player] + 1e-9 < EXPAND_COST) return false;
      sim.ap[player] -= EXPAND_COST;
      sim.jobs.push({
        id: sim.nextJobId++,
        kind: "expand",
        owner: player,
        coord: { ...coord },
        start: sim.time,
        finish: sim.time + EXPAND_TIME,
        cost: EXPAND_COST,
      });
      return true;
    }
    case "demolish": {
      const piece = cell.piece;
      if (!piece || piece.owner !== player || piece.type !== "sapper") return false;
      const targets = [...sapperRailTargets(sim.board, coord), ...sapperBarrierTargets(sim.board, coord)];
      if (!targets.some((item) => coordKey(item) === coordKey(action.target))) return false;
      sim.jobs.push({
        id: sim.nextJobId++,
        kind: "demolish",
        owner: player,
        coord: { ...action.target },
        start: sim.time,
        finish: sim.time + DEMOLISH_TIME,
        cost: 0,
      });
      return true;
    }
    case "move": {
      if (!canMoveTo(sim, coord, action.to)) return false;
      const path = railPathTo(sim, coord, action.to, player);
      if (path.length < 2) return false;
      sim.moves.push({ owner: player, path, nextStepAt: sim.time + MOVE_STEP_MS });
      return true;
    }
  }
}
