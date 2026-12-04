import {
  DIRECTION_DELTA,
  baseInfantryCells,
  coordKey,
  configureBoard,
  createInitialBoard,
  getCell,
  inBounds,
  isOwnRailway,
  makePiece,
  neighbors4,
  neighbors8,
} from "../game/board";
import {
  applyAllGasEffects,
  artilleryTargets,
  bombAt,
  checkVictory,
  clearPieceAt,
  decayGasForPlayer,
  dissolveGasOf,
  expandFortressAt,
  fireAt,
  isParalyzedByGas,
  markGasCloudStopped,
  spreadGasOnce,
} from "../game/effects";
import {
  MAX_ARTILLERY,
  MAX_POISON,
  canPlacePiece,
  canRailAt,
  collectRailNetwork,
  countPieces,
  getPlaceableCells,
  sapperBarrierTargets,
  sapperRailTargets,
  supplyOf,
} from "../game/rules";
import { computeSupplyCells } from "../game/supply";
import type { SoundId } from "../audio/engine";
import type {
  Board,
  BuildChoice,
  Coord,
  Direction8,
  Orientation,
  Piece,
  PieceType,
  Player,
} from "../game/types";

/** 即时制行动点档位：每秒 0.3 / 0.6 / 1.0 点 */
export type InstantTier = 0 | 1 | 2;
export const AP_RATE: Record<InstantTier, number> = { 0: 0.3, 1: 0.6, 2: 1.0 };

/** 建造与升级消耗的行动点 */
export const BUILD_COST: Record<BuildChoice, number> = {
  infantry: 2,
  artillery: 2,
  poison: 2,
  fortress: 3,
  barrier: 1,
  railway: 1,
};
/** 建造耗时（毫秒） */
export const BUILD_TIME: Record<BuildChoice, number> = {
  railway: 500,
  barrier: 500,
  infantry: 1000,
  artillery: 1000,
  poison: 1000,
  fortress: 3000,
};
export const UPGRADE_COST = 4;
export const UPGRADE_TIME = 2000;
export const EXPAND_COST = 2;
export const EXPAND_TIME = 2000;
export const TURN_COST = 1;
/** 炮兵开炮 / 转向 / 铁路移动后的冷却 */
export const ARTILLERY_COOLDOWN = 5000;
/** 毒气首次蔓延与之后每次蔓延的间隔 */
export const GAS_INTERVAL = 3000;
/** 工兵升级后的爆炸冷却与每格拆除耗时 */
export const SAPPER_BOMB_COOLDOWN = 5000;
export const DEMOLISH_TIME = 3000;
/** 要塞建成后多久可以展开 */
export const FORTRESS_READY_DELAY = 10000;
/** 沿铁路移动：每 0.5 秒 1 格（任意 1 秒最多 2 格） */
export const MOVE_STEP_MS = 500;
/** 机器人决策间隔 */
export const BOT_INTERVAL = 300;

/** 每个棋子身上的计时器（时间都是即时制游戏时间，暂停时不前进） */
export interface PieceClock {
  /** 到这个时间才能再次开炮 / 转向 / 移动 */
  readyAt: number;
  /** 建成时间：要塞要等 10 秒才能展开 */
  builtAt: number;
  /** 下一次毒气蔓延时间 */
  nextGasAt: number;
  /** 毒气停住后，到这个时间才允许转向 */
  gasTurnAt: number;
  /** 上一次同步时是否在补给中：用于重连补给后重新计时 */
  supplied: boolean;
}

export interface BuildJob {
  id: number;
  kind: "build" | "upgrade" | "expand" | "demolish";
  owner: Player;
  coord: Coord;
  choice?: BuildChoice;
  orientation?: Orientation;
  facing?: Direction8;
  start: number;
  finish: number;
  /** 失败时退还的行动点 */
  cost: number;
}

export interface MoveJob {
  piece: Piece;
  owner: Player;
  path: Coord[];
  nextStepAt: number;
}

interface QueuedCommand {
  label: string;
  cost: number;
  player: Player;
  choice?: BuildChoice;
  /** 入队时立刻播放一次的操作音（恢复执行时不再重播） */
  sound?: SoundId;
  run: () => boolean;
}

/** 即时制对局状态（与回合制 GameState 完全分开） */
export interface InstantState {
  board: Board;
  rows: number;
  /** 是否开启战争迷雾（只影响玩家视野；机器人始终拥有完整信息） */
  fog: boolean;
  humanSide: Player;
  botSide: Player;
  tier: InstantTier;
  apRate: number;
  /** 玩家（humanSide）的行动点 */
  ap: number;
  /** 机器人（botSide）的行动点，和玩家分开累积 */
  botAp: number;
  time: number;
  paused: boolean;
  winner: Player | null;
  queue: QueuedCommand[];
  jobs: BuildJob[];
  moves: MoveJob[];
  clocks: Map<Piece, PieceClock>;
  events: SoundId[];
  message: string;
  /** 最近一条提示的归属阵营；null = 双方可见（例如胜负） */
  messageOwner: Player | null;
  /** 玩家当前选中的棋子（坐标） */
  selected: Coord | null;
  /** 当前操作模式 */
  mode: "idle" | "place" | "fire" | "move" | "demolish";
  placeChoice: BuildChoice | null;
  /** 放置炮兵/毒气时已选定、等待方向确认的锚点 */
  pendingPlace: Coord | null;
  orientation: Orientation;
  facing: Direction8;
  /** 毒气停住后下一次自动消散的时间（按阵营） */
  nextDecay: Record<Player, number>;
  botNext: number;
  serialSeed: number;
  nextJobId: number;
  /** 新生成的毒气/迷雾消散动画由视图层比对，这里只负责消除 */
  lastSpread: Coord | null;
}

export interface ActionResult {
  ok: boolean;
  reason?: string;
}

const OK: ActionResult = { ok: true };

function fail(state: InstantState, reason: string): ActionResult {
  state.message = reason;
  state.events.push("invalid");
  return { ok: false, reason };
}

/** 取某一方的行动点：双方各自累积、各自消耗 */
export function apOf(state: InstantState, player: Player): number {
  return player === state.humanSide ? state.ap : state.botAp;
}

function addAp(state: InstantState, player: Player, amount: number): void {
  if (player === state.humanSide) state.ap += amount;
  else state.botAp += amount;
}

/** 新开一局即时制 */
export function createInstantState(rows: number, humanSide: Player, tier: InstantTier, fog = false): InstantState {
  configureBoard(rows);
  const board = createInitialBoard();
  return {
    board,
    rows: board.length,
    fog,
    humanSide,
    botSide: humanSide === "red" ? "blue" : "red",
    tier,
    apRate: AP_RATE[tier],
    ap: 0,
    botAp: 0,
    time: 0,
    paused: false,
    winner: null,
    queue: [],
    jobs: [],
    moves: [],
    clocks: new Map(),
    events: [],
    message: "即时制开始：双方同时行动，按空格暂停。",
    messageOwner: null,
    selected: null,
    mode: "idle",
    placeChoice: null,
    pendingPlace: null,
    orientation: "horizontal",
    facing: "up",
    nextDecay: { red: GAS_INTERVAL, blue: GAS_INTERVAL },
    botNext: BOT_INTERVAL,
    serialSeed: 0,
    nextJobId: 1,
    lastSpread: null,
  };
}

/** R31：对局内切换行动点档位（时间流逝控制器的减速/加速） */
export function setInstantTier(state: InstantState, tier: InstantTier): void {
  state.tier = tier;
  state.apRate = AP_RATE[tier];
  state.messageOwner = state.humanSide;
  state.message = "行动点速度已切换为 " + AP_RATE[tier].toFixed(1) + " 点/秒";
}

/** 取棋子的计时器（没有就建一个默认的） */
export function clockOf(state: InstantState, piece: Piece): PieceClock {
  let clock = state.clocks.get(piece);
  if (!clock) {
    clock = { readyAt: 0, builtAt: 0, nextGasAt: GAS_INTERVAL, gasTurnAt: 0, supplied: true };
    state.clocks.set(piece, clock);
  }
  return clock;
}

export function pieceAt(state: InstantState, coord: Coord): Piece | null {
  if (!inBounds(coord.row, coord.col)) return null;
  return getCell(state.board, coord.row, coord.col).piece;
}

/** 该格是否被一个尚未完成的建造占用 */
export function reservedAt(state: InstantState, coord: Coord): BuildJob | null {
  const key = coordKey(coord);
  for (const job of state.jobs) {
    if (job.kind === "build" && coordKey(job.coord) === key) return job;
  }
  return null;
}

function supplyFor(state: InstantState, player: Player): Set<string> {
  return computeSupplyCells(state.board, player);
}

/** 该格上的己方单位是否在补给中 */
export function isSuppliedAt(state: InstantState, player: Player, coord: Coord): boolean {
  return supplyFor(state, player).has(coordKey(coord));
}

/**
 * 同步每个单位的补给状态。
 * 刚重新连上补给的单位要重新开始冷却：炮兵 5 秒、毒气 3 秒、工兵 5 秒；
 * 已经停住的毒气重新连上补给后，也要再等 3 秒才能转向。
 */
export function syncSupplyClocks(state: InstantState): void {
  for (const player of ["red", "blue"] as Player[]) {
    const supply = supplyFor(state, player);
    for (let row = 1; row <= state.rows; row++) {
      for (let col = 1; col <= state.board[0].length; col++) {
        const piece = getCell(state.board, row, col).piece;
        if (!piece || piece.owner !== player) continue;
        const clock = clockOf(state, piece);
        const supplied = supply.has(coordKey({ row, col }));
        if (clock.supplied === supplied) continue;
        clock.supplied = supplied;
        if (!supplied) continue;
        if (piece.type === "artillery") {
          clock.readyAt = Math.max(clock.readyAt, state.time + ARTILLERY_COOLDOWN);
        } else if (piece.type === "poison") {
          clock.nextGasAt = Math.max(clock.nextGasAt, state.time + GAS_INTERVAL);
          if (piece.gasBlocked) clock.gasTurnAt = Math.max(clock.gasTurnAt, state.time + GAS_INTERVAL);
        } else if (piece.type === "sapper") {
          clock.readyAt = Math.max(clock.readyAt, state.time + SAPPER_BOMB_COOLDOWN);
        }
      }
    }
  }
}

/** 炮兵能否行动：有补给、没被毒气瘫痪、冷却结束 */
export function artilleryReady(state: InstantState, coord: Coord): boolean {
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner === null || piece.type !== "artillery") return false;
  if (getCell(state.board, coord.row, coord.col).gas) return false;
  if (!isSuppliedAt(state, piece.owner, coord)) return false;
  return clockOf(state, piece).readyAt <= state.time;
}

/** 毒气是否已经停住、冷却结束、可以转向 */
export function gasTurnReady(state: InstantState, coord: Coord): boolean {
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner === null || piece.type !== "poison") return false;
  if (!piece.gasBlocked) return false;
  if (!isSuppliedAt(state, piece.owner, coord)) return false;
  return clockOf(state, piece).gasTurnAt <= state.time;
}

/** 炮兵当前可打到的目标 */
export function fireTargets(state: InstantState, coord: Coord): Coord[] {
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner === null) return [];
  return artilleryTargets(state.board, coord, piece.orientation, undefined, piece.owner);
}

/** 沿铁路可以走到的格子（不含起点，目标必须是空格） */
export function moveTargets(state: InstantState, coord: Coord): Coord[] {
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner === null) return [];
  if (piece.type !== "infantry" && piece.type !== "artillery") return [];
  const start = getCell(state.board, coord.row, coord.col);
  if (!isOwnRailway(start, piece.owner)) return [];
  if (!isSuppliedAt(state, piece.owner, coord)) return [];
  if (getCell(state.board, coord.row, coord.col).gas) return [];
  // 刚开炮 / 刚建成 / 刚转向的炮兵还在冷却，不能马上沿铁路移动
  if (piece.type === "artillery" && !artilleryReady(state, coord)) return [];
  return collectRailNetwork(state.board, piece.owner, coord, true, true).filter((cell) => {
    if (cell.row === coord.row && cell.col === coord.col) return false;
    const target = getCell(state.board, cell.row, cell.col);
    return target.piece === null && !target.gas && target.railway;
  });
}

/** 工兵可以拆除的格：铁路 + 屏障，合计最多 2 格 */
export function demolishTargets(state: InstantState, coord: Coord): Coord[] {
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner === null || piece.type !== "sapper") return [];
  if (!isSuppliedAt(state, piece.owner, coord)) return [];
  return [...sapperRailTargets(state.board, coord), ...sapperBarrierTargets(state.board, coord)];
}

/** 该类型现在能建在哪（供 UI 高亮） */
export function placeableCells(state: InstantState, player: Player, choice: BuildChoice): Coord[] {
  // 已达数量上限时不再高亮可建格，避免玩家点了才发现建不了
  if (unitLimitReached(state, player, choice, true)) return [];
  if (choice === "railway") {
    const result: Coord[] = [];
    const supply = supplyFor(state, player);
    for (let row = 1; row <= state.rows; row++) {
      for (let col = 1; col <= state.board[0].length; col++) {
        const coord = { row, col };
        if (reservedAt(state, coord)) continue;
        if (canRailAt(state.board, player, coord, supply)) result.push(coord);
      }
    }
    return result;
  }
  return getPlaceableCells(state.board, player, choice).filter((coord) => !reservedAt(state, coord));
}

/** 付行动点并执行；暂停时只排队，不改变棋盘 */
function payAndRun(
  state: InstantState,
  player: Player,
  label: string,
  cost: number,
  run: () => boolean,
  choice?: BuildChoice,
  sound?: SoundId,
): ActionResult {
  if (state.winner !== null) return { ok: false };
  state.messageOwner = player;
  const available = apOf(state, player);
  if (available + 1e-9 < cost) {
    return fail(state, "行动点不够（需要 " + cost + " 点，现在 " + available.toFixed(1) + " 点）");
  }
  if (state.paused) {
    addAp(state, player, -cost);
    state.queue.push({ label, cost, player, choice, sound, run });
    // 暂停时操作不会立刻执行，但仍然要让玩家听到“已经记下”的反馈
    if (sound) state.events.push(sound);
    state.message = "已记下：" + label + "（暂停中，恢复后执行）";
    return OK;
  }
  if (!run()) return { ok: false };
  addAp(state, player, -cost);
  return OK;
}

/** 继续/暂停：暂停时所有计时冻结，操作进入队列 */
export function setPaused(state: InstantState, paused: boolean): void {
  if (state.winner !== null) return;
  state.messageOwner = state.humanSide;
  if (state.paused === paused) return;
  state.paused = paused;
  if (!paused) {
    const commands = state.queue.splice(0, state.queue.length);
    let failed = 0;
    for (const command of commands) {
      // 入队时已经播放过音效，恢复执行时把这一条命令新产生的音效截掉
      const soundMark = state.events.length;
      const ok = command.run();
      state.events.splice(soundMark);
      // 队列里的命令已经预扣过行动点，执行失败就退回去
      if (!ok) {
        failed += 1;
        addAp(state, command.player, command.cost);
      }
    }
    if (failed > 0) state.message = "已恢复，有 " + failed + " 项操作失效，行动点已退回";
    else if (commands.length > 0) state.message = "已恢复，排队的 " + commands.length + " 项操作已生效";
  } else {
    state.message = "已暂停：可以继续操作，恢复后统一生效";
  }
}

/** 炮兵 / 毒气发生器是否已经达到每方 3 个上限（含建造中的格子与暂停队列） */
export function unitLimitReached(
  state: InstantState,
  player: Player,
  choice: BuildChoice,
  includeQueue = false,
): boolean {
  if (choice !== "artillery" && choice !== "poison") return false;
  const limit = choice === "artillery" ? MAX_ARTILLERY : MAX_POISON;
  let total = countPieces(state.board, player, choice);
  for (const job of state.jobs) {
    if (job.kind === "build" && job.owner === player && job.choice === choice) total += 1;
  }
  if (includeQueue) {
    for (const command of state.queue) {
      if (command.player === player && command.choice === choice) total += 1;
    }
  }
  return total >= limit;
}

/** 点击棋盘上的空格：优先按当前的建造选择来建造 */
export function placeAt(
  state: InstantState,
  player: Player,
  choice: BuildChoice,
  coord: Coord,
  orientation: Orientation,
  facing: Direction8,
): ActionResult {
  state.messageOwner = player;
  if (state.winner !== null) return { ok: false };
  if (unitLimitReached(state, player, choice, true)) return fail(state, "这种棋子的数量已达上限");
  if (reservedAt(state, coord)) return fail(state, "这一格正在建造中");
  const supply = supplyFor(state, player);
  if (choice === "railway") {
    // 铁路不进入建造计时：点一格就立刻落成，只扣 1 点行动点
    if (!canRailAt(state.board, player, coord, supply)) return fail(state, "这一格不能铺铁路");
    const available = apOf(state, player);
    if (available + 1e-9 < BUILD_COST.railway) {
      return fail(state, "行动点不够（需要 1 点，现在 " + available.toFixed(1) + " 点）");
    }
    addAp(state, player, -BUILD_COST.railway);
    getCell(state.board, coord.row, coord.col).railway = true;
    syncSupplyClocks(state);
    state.events.push("rail");
    state.message = "铁路已铺好（-1 行动点）";
    return OK;
  }
  if (!canPlacePiece(state.board, player, choice, coord)) {
    return fail(state, "这一格不能建造" + choiceName(choice));
  }
  if (state.paused) {
    // 暂停时建造直接排入工作列表：立刻扣点、棋盘上就能看到 ghost 与进度，
    // 但计时冻结（job.start 取当前游戏时间），恢复后才开始推进
    const available = apOf(state, player);
    if (available + 1e-9 < BUILD_COST[choice]) {
      return fail(state, "行动点不够（需要 " + BUILD_COST[choice] + " 点，现在 " + available.toFixed(1) + " 点）");
    }
    addAp(state, player, -BUILD_COST[choice]);
    startBuildJob(state, player, choice, coord, orientation, facing);
    state.message = "已暂停：建造已排入，恢复后计时";
    return OK;
  }
  const label = "建造" + choiceName(choice);
  return payAndRun(state, player, label, BUILD_COST[choice], () => {
    if (unitLimitReached(state, player, choice)) return false;
    if (reservedAt(state, coord)) return false;
    if (!canPlacePiece(state.board, player, choice, coord)) return false;
    startBuildJob(state, player, choice, coord, orientation, facing);
    return true;
  }, choice);
}

function choiceName(choice: BuildChoice): string {
  const names: Record<BuildChoice, string> = {
    infantry: "步兵",
    artillery: "炮兵",
    poison: "毒气发生器",
    fortress: "要塞",
    barrier: "屏障",
    railway: "铁路",
  };
  return names[choice];
}

function startBuildJob(
  state: InstantState,
  player: Player,
  choice: BuildChoice,
  coord: Coord,
  orientation: Orientation,
  facing: Direction8,
): void {
  const now = state.time;
  state.jobs.push({
    id: state.nextJobId++,
    kind: "build",
    owner: player,
    coord,
    choice,
    orientation,
    facing,
    start: now,
    finish: now + BUILD_TIME[choice],
    cost: BUILD_COST[choice],
  });
  const sound: SoundId =
    choice === "railway"
      ? "rail"
      : choice === "barrier"
        ? "place"
        : choice === "fortress"
          ? "fortress"
          : choice === "artillery"
            ? "artillery"
            : choice === "poison"
              ? "poison"
              : "place";
  state.events.push(sound);
  state.message = "开始建造" + choiceName(choice) + "（" + BUILD_TIME[choice] / 1000 + " 秒）";
}

/** 开炮：不消耗行动点，但每门炮兵每 5 秒一次 */
export function fire(state: InstantState, player: Player, coord: Coord, target: Coord): ActionResult {
  state.messageOwner = player;
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner !== player || piece.type !== "artillery") return fail(state, "这里没有己方炮兵");
  if (!artilleryReady(state, coord)) return fail(state, "炮兵还在冷却、断补给或被毒气瘫痪");
  if (!fireTargets(state, coord).some((cell) => cell.row === target.row && cell.col === target.col)) {
    return fail(state, "目标不在火力区内");
  }
  return payAndRun(state, player, "开炮", 0, () => {
    if (!artilleryReady(state, coord)) return false;
    const hit = fireAt(state.board, target);
    if (!hit) {
      state.message = "目标已经消失";
      return false;
    }
    clockOf(state, piece).readyAt = state.time + ARTILLERY_COOLDOWN;
    state.events.push("fire");
    state.lastSpread = target;
    afterBoardChange(state);
    return true;
  }, undefined, "fire");
}

/** 炮兵转向：1 点行动点，转向后 5 秒不能开炮 */
export function turnArtillery(state: InstantState, player: Player, coord: Coord): ActionResult {
  state.messageOwner = player;
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner !== player || piece.type !== "artillery") return fail(state, "这里没有己方炮兵");
  if (!artilleryReady(state, coord)) return fail(state, "炮兵还在冷却、断补给或被毒气瘫痪");
  return payAndRun(state, player, "炮兵转向", TURN_COST, () => {
    if (pieceAt(state, coord) !== piece || !artilleryReady(state, coord)) return false;
    piece.orientation = piece.orientation === "horizontal" ? "vertical" : "horizontal";
    clockOf(state, piece).readyAt = state.time + ARTILLERY_COOLDOWN;
    state.events.push("turn");
    state.message = "炮兵已转向";
    return true;
  }, undefined, "turn");
}

/** 毒气转向：1 点行动点，旧毒气留在原地并停止蔓延 */
export function turnGas(state: InstantState, player: Player, coord: Coord, facing: Direction8): ActionResult {
  state.messageOwner = player;
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner !== player || piece.type !== "poison") return fail(state, "这里没有己方毒气发生器");
  if (!gasTurnReady(state, coord)) return fail(state, "毒气还没停住，或还没到可以转向的时间");
  return payAndRun(state, player, "毒气转向", TURN_COST, () => {
    if (pieceAt(state, coord) !== piece || !gasTurnReady(state, coord)) return false;
    markGasCloudStopped(state.board, piece);
    for (const cell of piece.gasCells ?? []) {
      if (!inBounds(cell.row, cell.col)) continue;
      const target = getCell(state.board, cell.row, cell.col);
      if (target.gas === piece.owner) target.gasStopped = true;
    }
    piece.gasBlocked = false;
    piece.gasPath = [];
    piece.gasTurnReady = false;
    piece.facing = facing;
    const clock = clockOf(state, piece);
    clock.nextGasAt = state.time + GAS_INTERVAL;
    clock.gasTurnAt = Number.POSITIVE_INFINITY;
    state.events.push("turn");
    state.message = "毒气发生器转向，旧毒气开始逐格消散";
    return true;
  }, undefined, "turn");
}

/** 步兵升级为工兵：4 点行动点、2 秒，升级后永久不能移动 */
export function upgrade(state: InstantState, player: Player, coord: Coord): ActionResult {
  state.messageOwner = player;
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner !== player || piece.type !== "infantry") return fail(state, "这里没有己方步兵");
  if (!isSuppliedAt(state, player, coord)) return fail(state, "步兵失去补给，不能升级");
  if (state.jobs.some((job) => job.kind === "upgrade" && coordKey(job.coord) === coordKey(coord))) {
    return fail(state, "这个步兵正在升级");
  }
  return payAndRun(state, player, "升级工兵", UPGRADE_COST, () => {
    if (pieceAt(state, coord) !== piece || piece.type !== "infantry") return false;
    if (!isSuppliedAt(state, player, coord)) return false;
    const now = state.time;
    state.jobs.push({
      id: state.nextJobId++,
      kind: "upgrade",
      owner: player,
      coord,
      start: now,
      finish: now + UPGRADE_TIME,
      cost: UPGRADE_COST,
    });
    state.events.push("place");
    state.message = "步兵开始升级（2 秒）";
    return true;
  }, undefined, "place");
}

/** 工兵/步兵爆炸：不消耗行动点；工兵要等升级后的 5 秒冷却 */
export function bomb(state: InstantState, player: Player, coord: Coord): ActionResult {
  state.messageOwner = player;
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner !== player) return fail(state, "这里没有己方单位");
  if (piece.type !== "infantry" && piece.type !== "sapper") return fail(state, "只有步兵/工兵可以爆炸");
  if (!isSuppliedAt(state, player, coord)) return fail(state, "单位失去补给，不能爆炸");
  if (piece.type === "sapper" && clockOf(state, piece).readyAt > state.time) {
    return fail(state, "工兵刚升级，还要等冷却结束");
  }
  return payAndRun(state, player, "爆炸", 0, () => {
    if (pieceAt(state, coord) !== piece) return false;
    if (!isSuppliedAt(state, player, coord)) return false;
    bombAt(state.board, coord);
    state.clocks.delete(piece);
    state.events.push("bomb");
    state.selected = null;
    state.mode = "idle";
    afterBoardChange(state);
    return true;
  }, undefined, "bomb");
}

/** 要塞展开：建成 10 秒后才能展开，2 点行动点、2 秒 */
export function expandFortress(state: InstantState, player: Player, coord: Coord): ActionResult {
  state.messageOwner = player;
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner !== player || piece.type !== "fortress") return fail(state, "这里没有己方要塞");
  if (piece.expanded) return fail(state, "这个要塞已经展开过");
  if (!isSuppliedAt(state, player, coord)) return fail(state, "要塞失去补给，不能展开");
  if (clockOf(state, piece).builtAt + FORTRESS_READY_DELAY > state.time) {
    return fail(state, "要塞还要过一会儿才能展开");
  }
  return payAndRun(state, player, "要塞展开", EXPAND_COST, () => {
    if (pieceAt(state, coord) !== piece || piece.expanded) return false;
    if (!isSuppliedAt(state, player, coord)) return false;
    const now = state.time;
    state.jobs.push({
      id: state.nextJobId++,
      kind: "expand",
      owner: player,
      coord,
      start: now,
      finish: now + EXPAND_TIME,
      cost: EXPAND_COST,
    });
    state.events.push("expand");
    state.message = "要塞开始展开（2 秒）";
    return true;
  }, undefined, "expand");
}

/** 拆除：工兵对铁路或屏障，每格 3 秒，不消耗行动点 */
export function demolish(state: InstantState, player: Player, coord: Coord, target: Coord): ActionResult {
  state.messageOwner = player;
  const piece = pieceAt(state, coord);
  if (!piece || piece.owner !== player || piece.type !== "sapper") return fail(state, "这里没有己方工兵");
  if (!demolishTargets(state, coord).some((cell) => coordKey(cell) === coordKey(target))) {
    return fail(state, "这一格不在工兵的拆除范围里");
  }
  return payAndRun(state, player, "拆除", 0, () => {
    if (pieceAt(state, coord) !== piece) return false;
    if (!demolishTargets(state, coord).some((cell) => coordKey(cell) === coordKey(target))) return false;
    const now = state.time;
    state.jobs.push({
      id: state.nextJobId++,
      kind: "demolish",
      owner: player,
      coord: target,
      start: now,
      finish: now + DEMOLISH_TIME,
      cost: 0,
    });
    state.events.push("remove");
    state.message = "工兵开始拆除（3 秒）";
    return true;
  }, undefined, "remove");
}

/** 沿铁路移动：不消耗行动点，每 0.5 秒走一格 */
export function moveAlongRail(state: InstantState, player: Player, from: Coord, to: Coord): ActionResult {
  state.messageOwner = player;
  const piece = pieceAt(state, from);
  if (!piece || piece.owner !== player) return fail(state, "这里没有己方单位");
  if (piece.type !== "infantry" && piece.type !== "artillery") return fail(state, "这个单位不能沿铁路移动");
  if (!moveTargets(state, from).some((cell) => coordKey(cell) === coordKey(to))) {
    return fail(state, "目标不在可移动的铁路范围内");
  }
  return payAndRun(state, player, "沿铁路移动", 0, () => {
    if (pieceAt(state, from) !== piece) return false;
    const path = railPath(state, from, to, player);
    if (path.length === 0) return false;
    state.moves.push({ piece, owner: player, path, nextStepAt: state.time + MOVE_STEP_MS });
    state.selected = null;
    state.mode = "idle";
    state.message = "开始沿铁路移动（每 0.5 秒一格）";
    return true;
  }, undefined, "move");
}

/** 在连通铁路里找一条最短路径（含起点与终点） */
function railPath(state: InstantState, from: Coord, to: Coord, player: Player): Coord[] {
  const network = collectRailNetwork(state.board, player, from, true, true);
  const allowed = new Set(network.map(coordKey));
  const targetKey = coordKey(to);
  if (!allowed.has(targetKey)) return [];
  const previous = new Map<string, string | null>([[coordKey(from), null]]);
  const queue: Coord[] = [from];
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    if (coordKey(current) === targetKey) break;
    for (const near of neighbors4(current)) {
      const key = coordKey(near);
      if (!allowed.has(key) || previous.has(key)) continue;
      const cell = getCell(state.board, near.row, near.col);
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

/** 棋盘变化后：毒气结算、胜负判定、清空失效选中 */
function afterBoardChange(state: InstantState): void {
  applyAllGasEffects(state.board);
  syncSupplyClocks(state);
  const winner = checkVictory(state.board);
  if (winner !== null && state.winner === null) {
    state.winner = winner;
    state.events.push("win");
    state.messageOwner = null;
    state.message = (winner === "red" ? "红方" : "蓝方") + "获胜！";
  }
  if (state.winner !== null) {
    state.selected = null;
    state.mode = "idle";
    state.placeChoice = null;
    state.pendingPlace = null;
  }
}

/** 推进一帧：AP 增长、建造完成、移动、毒气蔓延与消散 */
export function tick(state: InstantState, deltaMs: number): void {
  if (state.winner !== null || state.paused || deltaMs <= 0) return;
  state.time += deltaMs;
  const gain = (state.apRate * deltaMs) / 1000;
  state.ap += gain;
  state.botAp += gain;
  syncSupplyClocks(state);
  processJobs(state);
  processMoves(state);
  processGas(state);
  if (state.winner === null) {
    const winner = checkVictory(state.board);
    if (winner !== null) {
      state.winner = winner;
      state.events.push("win");
      state.messageOwner = null;
      state.message = (winner === "red" ? "红方" : "蓝方") + "获胜！";
    }
  }
}

function processJobs(state: InstantState): void {
  const due = state.jobs.filter((job) => job.finish <= state.time).sort((a, b) => a.finish - b.finish);
  if (due.length === 0) return;
  state.jobs = state.jobs.filter((job) => job.finish > state.time);
  for (const job of due) {
    if (state.winner !== null) return;
    state.messageOwner = job.owner;
    const cell = getCell(state.board, job.coord.row, job.coord.col);
    if (job.kind === "build") {
      const choice = job.choice!;
      // 建造期间补给可能被切断：完成时再校验一次，失效则退款
      if (!isSuppliedAt(state, job.owner, job.coord)) {
        addAp(state, job.owner, job.cost);
        state.message = "补给已断，建造取消，行动点已退回";
        continue;
      }
      if (choice === "railway") {
        if (cell.railway || cell.gas) {
          addAp(state, job.owner, job.cost);
          state.message = "铁路被占用了，行动点已退回";
          continue;
        }
        cell.railway = true;
        state.events.push("rail");
      } else {
        if (cell.piece || cell.gas || (cell.railway && choice !== "infantry" && choice !== "artillery")) {
          addAp(state, job.owner, job.cost);
          state.message = "建造位置被占用了，行动点已退回";
          continue;
        }
        const piece = makePiece(choice as PieceType, job.owner);
        if (choice === "fortress") piece.serial = ++state.serialSeed;
        if (choice === "artillery") piece.orientation = job.orientation ?? "horizontal";
        if (choice === "poison") {
          piece.facing = job.facing ?? "up";
          piece.gasCells = [];
          piece.gasPath = [];
          piece.gasBlocked = false;
          piece.gasActive = true;
        }
        cell.piece = piece;
        const clock = clockOf(state, piece);
        clock.builtAt = state.time;
        clock.nextGasAt = state.time + GAS_INTERVAL;
        clock.readyAt =
          state.time + (choice === "artillery" ? ARTILLERY_COOLDOWN : choice === "poison" ? GAS_INTERVAL : 0);
        const sound: SoundId =
          choice === "fortress"
            ? "fortress"
            : choice === "artillery"
              ? "artillery"
              : choice === "poison"
                ? "poison"
                : "place";
        state.events.push(sound);
      }
      state.message = choiceName(choice) + "建造完成";
    } else if (job.kind === "upgrade") {
      if (!cell.piece || cell.piece.type !== "infantry" || cell.piece.owner !== job.owner) {
        addAp(state, job.owner, job.cost);
        state.message = "升级目标不在了，行动点已退回";
        continue;
      }
      cell.piece.type = "sapper";
      cell.piece.upgradedAtTurn = Math.floor(state.time / 1000);
      const clock = clockOf(state, cell.piece);
      clock.readyAt = state.time + SAPPER_BOMB_COOLDOWN;
      state.events.push("place");
      state.message = "升级完成：工兵永久不能移动，5 秒后可爆炸";
    } else if (job.kind === "expand") {
      if (!cell.piece || cell.piece.type !== "fortress" || cell.piece.owner !== job.owner) {
        addAp(state, job.owner, job.cost);
        state.message = "要塞不在了，行动点已退回";
        continue;
      }
      expandFortressAt(state.board, job.coord);
      state.clocks.delete(cell.piece);
      state.events.push("expand");
      state.message = "要塞已展开";
    } else if (job.kind === "demolish") {
      if (cell.piece && cell.piece.type === "barrier") {
        cell.piece = null;
        state.events.push("remove");
      } else if (cell.railway) {
        cell.railway = false;
        state.events.push("remove");
      }
      state.message = "拆除完成";
    }
    afterBoardChange(state);
  }
}

function processMoves(state: InstantState): void {
  if (state.moves.length === 0) return;
  for (const job of [...state.moves]) {
    while (state.time >= job.nextStepAt && job.path.length > 1 && state.winner === null) {
      const next = job.path[1];
      const target = getCell(state.board, next.row, next.col);
      const moving = state.board.flat().find((cell) => cell.piece === job.piece) ?? null;
      if (!moving || target.piece !== null || target.gas) {
        state.moves = state.moves.filter((item) => item !== job);
        state.messageOwner = job.owner;
        state.message = "移动被挡住了";
        break;
      }
      target.piece = job.piece;
      moving.piece = null;
      job.path.shift();
      job.nextStepAt += MOVE_STEP_MS;
      clockOf(state, job.piece).readyAt = state.time + ARTILLERY_COOLDOWN;
      state.events.push("move");
      if (job.path.length <= 1) {
        state.moves = state.moves.filter((item) => item !== job);
        break;
      }
    }
  }
}

function processGas(state: InstantState): void {
  for (const player of ["red", "blue"] as Player[]) {
    const supply = supplyFor(state, player);
    for (let row = 1; row <= state.rows; row++) {
      for (let col = 1; col <= state.board[0].length; col++) {
        const coord = { row, col };
        const cell = getCell(state.board, row, col);
        const piece = cell.piece;
        if (!piece || piece.owner !== player || piece.type !== "poison") continue;
        if (!supply.has(coordKey(coord))) {
          if ((piece.gasCells ?? []).length > 0) {
            dissolveGasOf(state.board, piece);
            state.events.push("gas");
          }
          continue;
        }
        if (cell.gas) {
          markGasCloudStopped(state.board, piece);
          continue;
        }
        if (piece.gasBlocked) continue;
        const clock = clockOf(state, piece);
        if (state.time >= clock.nextGasAt) {
          const log = spreadGasOnce(state.board, coord, piece, player);
          clock.nextGasAt = state.time + GAS_INTERVAL;
          if (piece.gasBlocked) {
            clock.gasTurnAt = state.time + GAS_INTERVAL;
            // 毒气停住的那一格开始按 3 秒一格消散，不能在同一帧立刻扣掉
            state.nextDecay[player] = state.time + GAS_INTERVAL;
            markGasCloudStopped(state.board, piece);
            if (log) {
              state.messageOwner = player;
              state.message = log;
            }
          }
          state.events.push("gas");
          applyAllGasEffects(state.board);
        }
      }
    }
    if (state.time >= state.nextDecay[player]) {
      state.nextDecay[player] = state.time + GAS_INTERVAL;
      if (decayGasForPlayer(state.board, player)) state.events.push("gas");
    }
  }
}

/** 立即结束（测试/退出用） */
export function forfeit(state: InstantState, winner: Player): void {
  state.winner = winner;
  state.events.push("win");
  state.messageOwner = null;
  state.message = (winner === "red" ? "红方" : "蓝方") + "获胜！";
}

/** 测试与机器人用：把一方所有单位列出来 */
export function piecesOf(state: InstantState, player: Player): Array<{ coord: Coord; piece: Piece }> {
  const result: Array<{ coord: Coord; piece: Piece }> = [];
  for (let row = 1; row <= state.rows; row++) {
    for (let col = 1; col <= state.board[0].length; col++) {
      const piece = getCell(state.board, row, col).piece;
      if (piece && piece.owner === player) result.push({ coord: { row, col }, piece });
    }
  }
  return result;
}

/** 供机器人使用：敌方大本营方向（用于选择炮口和毒气方向） */
export function enemyBaseCenter(_state: InstantState, player: Player): Coord {
  const cells = baseInfantryCells(player === "red" ? "blue" : "red");
  const sum = cells.reduce((acc, cell) => ({ row: acc.row + cell.row, col: acc.col + cell.col }), { row: 0, col: 0 });
  return { row: Math.round(sum.row / Math.max(1, cells.length)), col: Math.round(sum.col / Math.max(1, cells.length)) };
}

export { DIRECTION_DELTA, neighbors8, isParalyzedByGas, clearPieceAt, supplyOf };
