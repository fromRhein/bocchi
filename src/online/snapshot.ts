import { configureBoard } from "../game/board";
import type { Board, BuildChoice, Coord, Player } from "../game/types";
import type { BuildJob, InstantState, MoveJob, PieceClock } from "../instant/engine";

/** 通过网络传输的即时制快照（队列里的闭包不能序列化，只保留展示用字段） */
export interface InstantSnapshot {
  board: Board;
  rows: number;
  fog: boolean;
  hostSide: Player;
  tier: 0 | 1 | 2;
  apRate: number;
  hostAp: number;
  guestAp: number;
  time: number;
  paused: boolean;
  winner: Player | null;
  jobs: BuildJob[];
  moves: { from: Coord; owner: Player; path: Coord[]; nextStepAt: number }[];
  queue: { label: string; cost: number; player: Player; choice?: BuildChoice }[];
  clocks: { coord: Coord; clock: PieceClock }[];
  message: string;
  messageOwner: Player | null;
  nextDecay: Record<Player, number>;
  botNext: number;
  serialSeed: number;
  nextJobId: number;
  lastSpread: Coord | null;
}

/** 把即时制状态压成可 JSON 的快照；房主的 humanSide 即房主一方 */
export function serializeInstant(state: InstantState): InstantSnapshot {
  const clocks: { coord: Coord; clock: PieceClock }[] = [];
  for (const [piece, clock] of state.clocks) {
    const coord = findPiece(state.board, piece);
    if (coord !== null) clocks.push({ coord, clock: { ...clock } });
  }
  const moves = state.moves.map((job: MoveJob) => {
    const from = findPiece(state.board, job.piece);
    return {
      from: from ?? job.path[0] ?? { row: 1, col: 1 },
      owner: job.owner,
      path: job.path,
      nextStepAt: job.nextStepAt,
    };
  });
  return {
    board: state.board,
    rows: state.rows,
    fog: state.fog,
    hostSide: state.humanSide,
    tier: state.tier,
    apRate: state.apRate,
    hostAp: state.ap,
    guestAp: state.botAp,
    time: state.time,
    paused: state.paused,
    winner: state.winner,
    jobs: state.jobs.map((job) => ({ ...job })),
    moves,
    queue: state.queue.map((command) => ({
      label: command.label,
      cost: command.cost,
      player: command.player,
      choice: command.choice,
    })),
    clocks,
    message: state.message,
    messageOwner: state.messageOwner,
    nextDecay: { ...state.nextDecay },
    botNext: state.botNext,
    serialSeed: state.serialSeed,
    nextJobId: state.nextJobId,
    lastSpread: state.lastSpread === null ? null : { ...state.lastSpread },
  };
}

function findPiece(board: Board, piece: unknown): Coord | null {
  for (let row = 1; row <= board.length; row += 1) {
    for (let col = 1; col <= board[row - 1].length; col += 1) {
      if (board[row - 1][col - 1].piece === piece) return { row, col };
    }
  }
  return null;
}

/**
 * 把房主快照写进客人的本地状态对象。
 *
 * 视图在挂载时保存的是这个对象的引用，所以必须原地改字段，不能换成新对象。
 * 客人的 humanSide 与房主相反：房主的 ap 是客人的 botAp，反过来也一样。
 */
export function applyInstantSnapshot(
  state: InstantState,
  snapshot: InstantSnapshot,
  guestSide: Player,
): void {
  const hostSide = snapshot.hostSide;
  configureBoard(snapshot.rows);
  state.board = snapshot.board;
  state.rows = snapshot.rows;
  state.fog = snapshot.fog;
  state.humanSide = guestSide;
  state.botSide = hostSide;
  state.tier = snapshot.tier;
  state.apRate = snapshot.apRate;
  state.ap = snapshot.guestAp;
  state.botAp = snapshot.hostAp;
  state.time = snapshot.time;
  state.paused = snapshot.paused;
  state.winner = snapshot.winner;
  state.jobs = snapshot.jobs.map((job) => ({ ...job }));
  state.moves = [];
  for (const move of snapshot.moves) {
    const piece = state.board[move.from.row - 1]?.[move.from.col - 1]?.piece;
    if (piece) state.moves.push({ piece, owner: move.owner, path: move.path, nextStepAt: move.nextStepAt });
  }
  state.queue = snapshot.queue.map((command) => ({
    label: command.label,
    cost: command.cost,
    player: command.player,
    choice: command.choice,
    run: () => false,
  }));
  state.clocks = new Map();
  for (const entry of snapshot.clocks) {
    const piece = state.board[entry.coord.row - 1]?.[entry.coord.col - 1]?.piece;
    if (piece) state.clocks.set(piece, { ...entry.clock });
  }
  state.events = [];
  state.message = snapshot.message;
  state.messageOwner = snapshot.messageOwner;
  state.nextDecay = { ...snapshot.nextDecay };
  state.botNext = snapshot.botNext;
  state.serialSeed = snapshot.serialSeed;
  state.nextJobId = snapshot.nextJobId;
  state.lastSpread = snapshot.lastSpread === null ? null : { ...snapshot.lastSpread };
}
