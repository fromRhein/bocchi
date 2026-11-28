import { createInitialBoard, getCell, inBounds, makePiece, sameCoord } from "./board";
import {
  applyAllGasEffects,
  artilleryTargets,
  bombAt,
  checkVictory,
  expandFortressAt,
  fireAt,
  isParalyzedByGas,
  pieceAt,
  spreadGasForPlayer,
} from "./effects";
import {
  canPlacePiece,
  canPlaceRailway,
  collectRailNetwork,
  countPieces,
  getPlaceableCells,
  getRailwayNextCells,
  MAX_ARTILLERY,
  MAX_POISON,
} from "./rules";
import type { SoundId } from "../audio/engine";
import type { Board, BuildChoice, Coord, Direction8, Orientation, PieceType, Player } from "./types";

/** 棋子身上可以执行的行动 */
export type ActionKind = "bomb" | "expand" | "fire" | "turn" | "move" | "turnGas";

/** 点击棋子后弹出的行动菜单 */
export interface PieceMenu {
  coord: Coord;
  options: ActionKind[];
}

export interface GameState {
  board: Board;
  currentPlayer: Player;
  /** 本回合是否已经用掉了唯一的行动 */
  turnUsed: boolean;
  /** 候选栏选中的项目（建造模式，铁路也在其中） */
  selectedPiece: BuildChoice | null;
  /** 本回合已点选的铁路格（1..3，进入下一回合时结算） */
  railPlan: Coord[];
  /** 棋子的行动菜单 */
  menu: PieceMenu | null;
  /** 正在选炮击目标的炮兵位置 */
  aiming: Coord | null;
  /** 正在选落点的炮兵位置（沿铁路移动） */
  moving: Coord | null;
  /** 正在等待选择朝向的落点 */
  placingAt: Coord | null;
  placingType: "artillery" | "poison" | null;
  /** 正在等待选择新朝向的棋子（炮兵转向 / 毒气转向） */
  turning: { coord: Coord; kind: "artillery" | "poison" } | null;
  /** 状态栏提示 */
  message: string;
  winner: Player | null;
  /** 双方各自本局要塞计数 */
  serials: Record<Player, number>;
  /** 悔棋栈（序列化的历史局面） */
  history: string[];
  /** 本次操作产生的音效事件（由界面取走播放） */
  events: SoundId[];
  /** 是否静音 */
  muted: boolean;
}

/** 对手 */
export function otherPlayer(player: Player): Player {
  return player === "red" ? "blue" : "red";
}

/** 深拷贝当前局面（不含历史栈） */
function snapshot(state: GameState): string {
  return JSON.stringify({ ...state, history: [] });
}

/** 压入悔棋栈 */
function pushHistory(state: GameState): void {
  state.history.push(snapshot(state));
  if (state.history.length > 60) state.history.shift();
}

/** 悔棋一步 */
export function undo(state: GameState): boolean {
  const last = state.history.pop();
  if (!last) {
    state.message = "没有可悔的操作";
    return false;
  }
  const restored = JSON.parse(last) as GameState;
  const stack = state.history;
  const muted = state.muted;
  Object.assign(state, restored);
  state.history = stack;
  state.muted = muted;
  state.events = [];
  state.message = "已悔棋，请继续操作";
  emit(state, "undo");
  return true;
}

/** 开局 */
export function createGame(): GameState {
  const state: GameState = {
    board: createInitialBoard(),
    currentPlayer: "red",
    turnUsed: false,
    selectedPiece: null,
    railPlan: [],
    menu: null,
    aiming: null,
    moving: null,
    placingAt: null,
    placingType: null,
    turning: null,
    message: "红方先行：选中棋子后点击棋盘落子",
    winner: null,
    serials: { red: 0, blue: 0 },
    history: [],
    events: [],
    muted: false,
  };
  return state;
}

/** 清空一次操作中的临时选择 */
function clearSelection(state: GameState): void {
  state.menu = null;
  state.aiming = null;
  state.moving = null;
  state.placingAt = null;
  state.placingType = null;
  state.turning = null;
}

/** 取消当前未完成的点选（等待朝向、开炮、移动等） */
export function cancelPending(state: GameState): void {
  clearSelection(state);
  state.message = "已取消当前操作";
}

/** 用掉本回合的行动 */
function useAction(state: GameState): void {
  state.turnUsed = true;
}

/** 记录一个音效事件 */
function emit(state: GameState, id: SoundId): void {
  state.events.push(id);
}

/** 切换静音 */
export function toggleMute(state: GameState): void {
  state.muted = !state.muted;
  state.message = state.muted ? "已静音" : "已开启声音";
}

/** 检查胜负并写入状态 */
function refreshVictory(state: GameState): void {
  const winner = checkVictory(state.board);
  if (winner && !state.winner) {
    state.winner = winner;
    state.message = (winner === "red" ? "红方" : "蓝方") + "获胜！";
    emit(state, "win");
  }
}

/** 开始某一方的回合：清空选择 + 毒气蔓延 */
function startTurn(state: GameState, player: Player): void {
  state.currentPlayer = player;
  state.turnUsed = false;
  state.selectedPiece = null;
  state.railPlan = [];
  clearSelection(state);
  const logs = spreadGasForPlayer(state.board, player);
  applyAllGasEffects(state.board);
  if (logs.length > 0) emit(state, "gas");
  refreshVictory(state);
  if (state.winner) return;
  state.message =
    (player === "red" ? "红方" : "蓝方") +
    "回合：请选择棋子建造，或点击己方棋子执行行动" +
    (logs.length > 0 ? "（" + logs.join("；") + "）" : "");
}

/** 结算铁路并换手 */
export function endTurn(state: GameState): void {
  if (state.winner) return;
  if (!state.turnUsed && state.railPlan.length > 0) {
    if (!canPlaceRailway(state.board, state.currentPlayer, state.railPlan)) {
      state.message = "这些铁路格不合法，请重新点选或清空";
      return;
    }
    pushHistory(state);
    for (const cell of state.railPlan) {
      getCell(state.board, cell.row, cell.col).railway = true;
    }
    state.turnUsed = true;
    state.railPlan = [];
    emit(state, "rail");
    emit(state, "endturn");
    startTurn(state, otherPlayer(state.currentPlayer));
    return;
  }
  pushHistory(state);
  emit(state, "endturn");
  startTurn(state, otherPlayer(state.currentPlayer));
}

/** 候选栏选择棋子 */
export function selectPiece(state: GameState, choice: BuildChoice | null): void {
  if (state.winner) return;
  if (state.turnUsed) {
    state.message = "本回合已经行动过了，请点「进入下一回合」";
    return;
  }
  clearSelection(state);
  state.railPlan = [];
  state.selectedPiece = choice;
  if (choice) emit(state, "click");
  if (choice === "railway") {
    state.message = "点选 1~3 格铁路，然后点「进入下一回合」结算";
    return;
  }
  state.message = choice ? "请点击棋盘上荧光格落子" : "已取消选择";
}

/** 落子（不含朝向选择） */
function placePiece(state: GameState, type: PieceType, coord: Coord): void {
  const cell = getCell(state.board, coord.row, coord.col);
  const piece = makePiece(type, state.currentPlayer);
  if (type === "fortress") {
    state.serials[state.currentPlayer] += 1;
    piece.serial = state.serials[state.currentPlayer];
  }
  if (type === "poison") {
    piece.gasCells = [];
    piece.gasBlocked = false;
  }
  cell.piece = piece;
}

/** 点「进入下一回合」之外的所有棋盘点击 */
export function handleCellClick(state: GameState, coord: Coord): void {
  if (state.winner) return;
  if (!inBounds(coord.row, coord.col)) return;
  if (state.placingType || state.turning) return; // 等待选朝向，忽略格子点击

  // 1) 正在选炮击目标
  if (state.aiming) {
    const from = state.aiming;
    const piece = pieceAt(state.board, from);
    if (!piece) {
      clearSelection(state);
      return;
    }
    const targets = artilleryTargets(state.board, from, piece.orientation);
    if (targets.some((cell) => sameCoord(cell, coord))) {
      pushHistory(state);
      fireAt(state.board, coord);
      clearSelection(state);
      useAction(state);
      refreshVictory(state);
      emit(state, "fire");
      state.message = "炮击命中！请点「进入下一回合」";
    } else {
      clearSelection(state);
      emit(state, "invalid");
      state.message = "已取消炮击";
    }
    return;
  }

  // 2) 正在选炮兵移动落点
  if (state.moving) {
    const from = state.moving;
    const destinations = artilleryMoveTargets(state, from);
    if (destinations.some((cell) => sameCoord(cell, coord))) {
      pushHistory(state);
      const cell = getCell(state.board, from.row, from.col);
      const piece = cell.piece!;
      cell.piece = null;
      getCell(state.board, coord.row, coord.col).piece = piece;
      useAction(state);
      state.moving = null;
      state.menu = { coord, options: ["turn"] };
      emit(state, "move");
      state.message = "已沿铁路移动，可点「转向」调整炮口（不额外消耗回合）";
    } else {
      clearSelection(state);
      emit(state, "invalid");
      state.message = "已取消移动";
    }
    return;
  }

  // 3) 建造模式
  if (state.selectedPiece) {
    if (state.selectedPiece === "railway") {
      const nextCells = getRailwayNextCells(state.board, state.currentPlayer, state.railPlan);
      const already = state.railPlan.some((cell) => sameCoord(cell, coord));
      if (already) {
        state.railPlan = state.railPlan.filter((cell) => !sameCoord(cell, coord));
        emit(state, "click");
        state.message = "已取消该格，当前 " + state.railPlan.length + "/3 格";
        return;
      }
      if (!nextCells.some((cell) => sameCoord(cell, coord))) {
        emit(state, "invalid");
        state.message = "该格不能铺铁路（需接壤己方步兵且为空地）";
        return;
      }
      state.railPlan.push(coord);
      emit(state, "click");
      state.message = "已点选 " + state.railPlan.length + "/3 格";
      return;
    }
    const type = state.selectedPiece;
    if (!canPlacePiece(state.board, state.currentPlayer, type, coord)) {
      emit(state, "invalid");
      state.message = "该格不能放置" + (type === "artillery" ? "炮兵" : "这个棋子");
      return;
    }
    if (type === "artillery" || type === "poison") {
      state.placingAt = coord;
      state.placingType = type;
      state.message = type === "artillery" ? "请选择炮口朝向（横 / 竖）" : "请选择毒气蔓延方向";
      return;
    }
    pushHistory(state);
    placePiece(state, type, coord);
    useAction(state);
    clearSelection(state);
    state.selectedPiece = null;
    refreshVictory(state);
    emit(state, type === "fortress" ? "fortress" : "place");
    state.message = "落子完成，请点「进入下一回合」";
    return;
  }

  // 4) 点击棋子：打开行动菜单
  const piece = pieceAt(state.board, coord);
  if (!piece) {
    clearSelection(state);
    return;
  }
  if (piece.owner !== state.currentPlayer) {
    emit(state, "invalid");
    state.message = "这是对方的棋子";
    return;
  }
  const options = availableOptions(state, coord);
  if (options.length === 0) {
    emit(state, "invalid");
    state.message = "这个棋子现在没有可用行动";
    return;
  }
  state.menu = { coord, options };
  emit(state, "click");
  state.message = "选择要执行的行动";
}

/** 某个己方棋子当前可以执行哪些行动 */
export function availableOptions(state: GameState, coord: Coord): ActionKind[] {
  const cell = getCell(state.board, coord.row, coord.col);
  const piece = cell.piece;
  if (!piece || piece.owner !== state.currentPlayer) return [];
  if (state.winner) return [];
  const options: ActionKind[] = [];
  if (piece.type === "infantry") {
    if (!state.turnUsed) options.push("bomb");
  }
  if (piece.type === "fortress") {
    if (!state.turnUsed && !piece.expanded) options.push("expand");
  }
  if (piece.type === "artillery") {
    if (isParalyzedByGas(cell)) return [];
    if (!state.turnUsed) {
      options.push("fire");
      options.push("turn");
      if (cell.railway) options.push("move");
    } else if (state.menu && state.menu.coord.row === coord.row && state.menu.coord.col === coord.col) {
      // 刚移动完的炮兵可以免费调整炮口
      options.push("turn");
    }
  }
  if (piece.type === "poison") {
    if (isParalyzedByGas(cell)) return [];
    if (!state.turnUsed) options.push("turnGas");
  }
  return options;
}

/** 点菜单里的行动 */
export function chooseAction(state: GameState, kind: ActionKind): void {
  if (!state.menu || state.winner) return;
  const coord = state.menu.coord;
  const cell = getCell(state.board, coord.row, coord.col);
  const piece = cell.piece;
  if (!piece) {
    clearSelection(state);
    return;
  }

  if (kind === "bomb") {
    pushHistory(state);
    bombAt(state.board, coord);
    clearSelection(state);
    useAction(state);
    refreshVictory(state);
    emit(state, "bomb");
    state.message = "爆炸完成，请点「进入下一回合」";
    return;
  }

  if (kind === "expand") {
    pushHistory(state);
    expandFortressAt(state.board, coord);
    clearSelection(state);
    useAction(state);
    refreshVictory(state);
    emit(state, "expand");
    state.message = "要塞展开完成，请点「进入下一回合」";
    return;
  }

  if (kind === "fire") {
    state.menu = null;
    state.aiming = coord;
    state.message = "请点击火力区内要攻击的单位";
    return;
  }

  if (kind === "move") {
    state.menu = null;
    state.moving = coord;
    emit(state, "click");
    state.message = "请点击相连己方铁路上要移动到的空格";
    return;
  }

  if (kind === "turn" || kind === "turnGas") {
    state.menu = null;
    state.turning = { coord, kind: kind === "turn" ? "artillery" : "poison" };
    state.message =
      kind === "turn" ? "请选择新的炮口朝向（横 / 竖）" : "请选择毒气新的蔓延方向";
    return;
  }
}

/** 炮兵沿己方铁路能移动到的空格 */
export function artilleryMoveTargets(state: GameState, from: Coord): Coord[] {
  const cell = getCell(state.board, from.row, from.col);
  if (!cell.railway || !cell.piece || cell.piece.type !== "artillery") return [];
  const network = collectRailNetwork(state.board, state.currentPlayer, from);
  return network.filter((coord) => {
    if (sameCoord(coord, from)) return false;
    return getCell(state.board, coord.row, coord.col).piece === null;
  });
}

/** 选择朝向：建造炮兵/毒气发生器时用，也用于转向 */
export function chooseOrientation(state: GameState, value: Orientation | Direction8): void {
  if (state.winner) return;

  // 1) 正在放置炮兵/毒气
  if (state.placingType && state.placingAt) {
    const type = state.placingType;
    const coord = state.placingAt;
    if (type === "artillery" && (value === "horizontal" || value === "vertical")) {
      pushHistory(state);
      placePiece(state, "artillery", coord);
      getCell(state.board, coord.row, coord.col).piece!.orientation = value;
      useAction(state);
      clearSelection(state);
      state.selectedPiece = null;
      emit(state, "artillery");
      state.message = "炮兵已就位，请点「进入下一回合」";
      return;
    }
    if (type === "poison" && value !== "horizontal" && value !== "vertical") {
      pushHistory(state);
      placePiece(state, "poison", coord);
      getCell(state.board, coord.row, coord.col).piece!.facing = value;
      useAction(state);
      clearSelection(state);
      state.selectedPiece = null;
      emit(state, "poison");
      state.message = "毒气发生器已就位，请点「进入下一回合」";
      return;
    }
    return;
  }

  // 2) 转向（炮兵 / 毒气发生器）
  if (!state.turning) return;
  const coord = state.turning.coord;
  const kind = state.turning.kind;
  const piece = pieceAt(state.board, coord);
  if (!piece) {
    clearSelection(state);
    return;
  }
  if (kind === "artillery" && (value === "horizontal" || value === "vertical")) {
    pushHistory(state);
    const wasUsed = state.turnUsed;
    piece.orientation = value;
    clearSelection(state);
    if (!wasUsed) useAction(state);
    emit(state, "turn");
    state.message = "炮口已转向，请点「进入下一回合」";
    return;
  }
  if (kind === "poison" && value !== "horizontal" && value !== "vertical") {
    pushHistory(state);
    const wasUsed = state.turnUsed;
    piece.facing = value;
    piece.gasCells = [];
    piece.gasBlocked = false;
    clearSelection(state);
    if (!wasUsed) useAction(state);
    emit(state, "gas");
    state.message = "毒气方向已改变（旧毒气保留），请点「进入下一回合」";
  }
}

/** 当前要荧光标出的格子 */
export function getHighlightCells(state: GameState): Coord[] {
  if (state.winner) return [];
  if (state.aiming) {
    const piece = pieceAt(state.board, state.aiming);
    if (piece) return artilleryTargets(state.board, state.aiming, piece.orientation);
    return [];
  }
  if (state.moving) return artilleryMoveTargets(state, state.moving);
  if (state.selectedPiece) {
    if (state.selectedPiece === "railway") {
      return getRailwayNextCells(state.board, state.currentPlayer, state.railPlan);
    }
    return getPlaceableCells(state.board, state.currentPlayer, state.selectedPiece);
  }
  return [];
}

/** 剩余可建造数量（状态栏显示） */
export function remainingCounts(state: GameState): { artillery: number; poison: number } {
  return {
    artillery: MAX_ARTILLERY - countPieces(state.board, state.currentPlayer, "artillery"),
    poison: MAX_POISON - countPieces(state.board, state.currentPlayer, "poison"),
  };
}

/** 让某个格子的棋子被毒气/清场后立即刷新胜负（供 UI 在特殊操作后调用） */
export function refreshAfterExternalChange(state: GameState): void {
  applyAllGasEffects(state.board);
  refreshVictory(state);
}


