/**
 * 即时制机器人：世界快照层。
 *
 * 引擎的 InstantState 里混着渲染状态、暂停队列闭包、以及用棋子对象做键的计时器 Map，
 * 直接在它上面做评估或搜索既慢又容易被副作用绊住。这里把「某一帧」读成扁平数组：
 * 格子表、8/4 邻接表、双方补给集合、每个棋子的计时器。读一次是 O(格子数) 扫描 + 两次补给 BFS，
 * 之后上层所有查询都是常数时间。
 *
 * 快照是只读的：**任何决策层都不允许改 World**，要改局面只能走 legal.ts 的 applyAction 回到引擎。
 */
import {
  baseCells as listBaseCells,
  baseInfantryCells as listBaseInfantryCells,
  getCell,
} from "../../game/board";
import { computeSupplyCells } from "../../game/supply";
import type { Board, Coord, Piece, PieceType, Player } from "../../game/types";
import { GAS_INTERVAL, apOf, type InstantState } from "../engine";

/** 双方阵营的固定顺序，供 Record<Player, ...> 遍历 */
export const PLAYERS: Player[] = ["red", "blue"];

/** 一格的快照 */
export interface BotCell {
  index: number;
  row: number;
  col: number;
  railway: boolean;
  /** 该格的毒气属于谁；null = 没有毒气 */
  gas: Player | null;
  /** 棋子的所属方；屏障（中立）与空格为 null */
  owner: Player | null;
  type: PieceType | null;
  hp: number;
  /** 该格棋子的行动冷却结束时间（没有棋子为 0） */
  readyAt: number;
  /** 该格棋子的建成时间（要塞展开要等 10 秒） */
  builtAt: number;
  /** 毒气发生器下一次蔓延时间（不是发生器就是 Infinity） */
  nextGasAt: number;
  /** 毒气停住后允许转向的时间 */
  gasTurnAt: number;
  /** 该格被一次未完成的建造占用 */
  reserved: boolean;
}

/** 一个棋子的快照（保留原对象引用，方便读取朝向、要塞编号等细节） */
export interface WorldPiece {
  index: number;
  coord: Coord;
  piece: Piece;
  owner: Player;
  readyAt: number;
  builtAt: number;
}

/** 一帧的完整世界快照 */
export interface World {
  board: Board;
  rows: number;
  cols: number;
  /** 这一帧的游戏时间（毫秒） */
  time: number;
  /** 机器人执的一方 */
  me: Player;
  /** 对手一方 */
  foe: Player;
  /** 机器人当前的行动点 */
  ap: number;
  /** 每秒行动点 */
  apRate: number;
  paused: boolean;
  cells: BotCell[];
  /** 8 邻接表（下标即格子下标） */
  adj8: number[][];
  adj4: number[][];
  /** 某方的补给格子下标集合 */
  supply: Record<Player, Set<number>>;
  /** 某方的补给格子键集合（喂给 src/game 里按 "row,col" 判定的函数） */
  supplyKeys: Record<Player, Set<string>>;
  /** 大本营全部格子下标（含两端屏障） */
  baseCells: Record<Player, number[]>;
  /** 大本营步兵格下标：胜负判定只看这几格 */
  baseInfantry: Record<Player, number[]>;
  /** 双方的全部棋子 */
  pieces: WorldPiece[];
}

/** 坐标 → 格子下标（行优先，1 起）；越界返回 -1（调用方必须当心，-1 不可索引） */
export function cellIndex(world: World, row: number, col: number): number {
  if (row < 1 || row > world.rows || col < 1 || col > world.cols) return -1;
  return (row - 1) * world.cols + (col - 1);
}

/** 格子下标 → 坐标 */
export function cellCoord(world: World, index: number): Coord {
  return { row: Math.floor(index / world.cols) + 1, col: (index % world.cols) + 1 };
}

/** 是否在棋盘内 */
export function insideWorld(world: World, row: number, col: number): boolean {
  return row >= 1 && row <= world.rows && col >= 1 && col <= world.cols;
}

/** 该格是不是「本方可用铁路」（空铁路双方共有） */
export function ownRailAt(world: World, player: Player, index: number): boolean {
  const cell = world.cells[index];
  if (!cell.railway) return false;
  return cell.owner === null || cell.owner === player;
}

/** 该格是否在本方补给内 */
export function suppliedAt(world: World, player: Player, index: number): boolean {
  return world.supply[player].has(index);
}

/** 取某方的棋子（可按种类过滤） */
export function piecesOf(world: World, player: Player, type?: PieceType): WorldPiece[] {
  return world.pieces.filter(
    (unit) => unit.owner === player && (type === undefined || unit.piece.type === type),
  );
}

/** 该方在大本营步兵格上还留着几个自己的步兵系单位（就是胜负判定的那个数字） */
export function baseInfantryHeld(world: World, player: Player): number {
  let held = 0;
  for (const index of world.baseInfantry[player]) {
    const cell = world.cells[index];
    if (cell.owner !== player) continue;
    if (cell.type === "infantry" || cell.type === "sapper") held += 1;
  }
  return held;
}

/** 某方的子力统计 */
export function countByType(world: World, player: Player): Record<PieceType, number> {
  const counts: Record<PieceType, number> = {
    infantry: 0,
    sapper: 0,
    barrier: 0,
    fortress: 0,
    artillery: 0,
    poison: 0,
  };
  for (const unit of world.pieces) {
    if (unit.owner === player) counts[unit.piece.type] += 1;
  }
  return counts;
}

/** 两个坐标的切比雪夫距离（含对角，最贴合 8 邻域的直觉） */
export function chebyshev(a: Coord, b: Coord): number {
  return Math.max(Math.abs(a.row - b.row), Math.abs(a.col - b.col));
}

/** 两个坐标的曼哈顿距离（爆炸影响的就是上下左右 4 格） */
export function manhattan(a: Coord, b: Coord): number {
  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col);
}

/** 该格 8 邻内有没有本方步兵系单位（建造脚手架） */
export function hasOwnInfantryNear(world: World, player: Player, index: number): boolean {
  if (world.cells[index].owner === player) {
    const type = world.cells[index].type;
    if (type === "infantry" || type === "sapper") return true;
  }
  for (const near of world.adj8[index]) {
    const cell = world.cells[near];
    if (cell.owner !== player) continue;
    if (cell.type === "infantry" || cell.type === "sapper") return true;
  }
  return false;
}

/** 把当前引擎状态读成一份世界快照 */
export function readWorld(state: InstantState): World {
  const rows = state.rows;
  const cols = state.board[0].length;
  const at = (row: number, col: number): number => (row - 1) * cols + (col - 1);

  const cells: BotCell[] = [];
  for (let row = 1; row <= rows; row++) {
    for (let col = 1; col <= cols; col++) {
      const cell = getCell(state.board, row, col);
      const piece = cell.piece;
      const clock = piece ? state.clocks.get(piece) : undefined;
      const isGasSource = piece !== null && piece.type === "poison";
      cells.push({
        index: at(row, col),
        row,
        col,
        railway: cell.railway,
        gas: cell.gas,
        owner: piece ? piece.owner : null,
        type: piece ? piece.type : null,
        hp: piece ? piece.hp : 0,
        readyAt: clock ? clock.readyAt : 0,
        builtAt: clock ? clock.builtAt : 0,
        nextGasAt: clock ? clock.nextGasAt : isGasSource ? GAS_INTERVAL : Number.POSITIVE_INFINITY,
        gasTurnAt: clock ? clock.gasTurnAt : 0,
        reserved: false,
      });
    }
  }

  // 建造中的格子要占位：机器人不能再往上面放东西
  for (const job of state.jobs) {
    if (job.kind !== "build") continue;
    if (!insideWorld({ rows, cols } as World, job.coord.row, job.coord.col)) continue;
    cells[at(job.coord.row, job.coord.col)].reserved = true;
  }

  const adj8: number[][] = [];
  const adj4: number[][] = [];
  for (const cell of cells) {
    const ring8: number[] = [];
    const ring4: number[] = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const row = cell.row + dr;
        const col = cell.col + dc;
        if (row < 1 || row > rows || col < 1 || col > cols) continue;
        ring8.push(at(row, col));
        if (Math.abs(dr) + Math.abs(dc) === 1) ring4.push(at(row, col));
      }
    }
    adj8.push(ring8);
    adj4.push(ring4);
  }

  const supply: Record<Player, Set<number>> = { red: new Set<number>(), blue: new Set<number>() };
  const supplyKeys: Record<Player, Set<string>> = { red: new Set<string>(), blue: new Set<string>() };
  for (const player of PLAYERS) {
    const keys = computeSupplyCells(state.board, player);
    supplyKeys[player] = keys;
    for (const key of keys) {
      const [rowText, colText] = key.split(",");
      supply[player].add(at(Number(rowText), Number(colText)));
    }
  }

  const base: Record<Player, number[]> = { red: [], blue: [] };
  const baseInfantry: Record<Player, number[]> = { red: [], blue: [] };
  for (const player of PLAYERS) {
    for (const coord of listBaseCells(player)) base[player].push(at(coord.row, coord.col));
    for (const coord of listBaseInfantryCells(player)) baseInfantry[player].push(at(coord.row, coord.col));
  }

  const pieces: WorldPiece[] = [];
  for (const cell of cells) {
    if (cell.owner === null) continue;
    const piece = getCell(state.board, cell.row, cell.col).piece;
    if (!piece) continue;
    pieces.push({
      index: cell.index,
      coord: { row: cell.row, col: cell.col },
      piece,
      owner: cell.owner,
      readyAt: cell.readyAt,
      builtAt: cell.builtAt,
    });
  }

  const me = state.botSide;
  return {
    board: state.board,
    rows,
    cols,
    time: state.time,
    me,
    foe: state.humanSide,
    ap: apOf(state, me),
    apRate: state.apRate,
    paused: state.paused,
    cells,
    adj8,
    adj4,
    supply,
    supplyKeys,
    baseCells: base,
    baseInfantry,
    pieces,
  };
}
