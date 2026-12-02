import { configureBoard, coordKey, createInitialBoard, getCell, inBounds, isOwnRailway, makePiece, sameCoord } from "./board";
import {
  applyAllGasEffects,
  artilleryTargets,
  bombAt,
  checkVictory,
  clearPieceAt,
  expandFortressAt,
  fireAt,
  isParalyzedByGas,
  decayGasForPlayer,
  markGasCloudStopped,
  pieceAt,
  spreadGasForPlayer,
  syncGasSupply,
  takeGasOverlapCount,
  takeGasSpreadCount,
} from "./effects";
import {
  MAX_ARTILLERY,
  MAX_POISON,
  canPlacePiece,
  canPlaceRailway,
  collectRailNetwork,
  countPieces,
  getPlaceableCells,
  getRailwayNextCells,
  makeRuleCache,
  sapperBarrierTargets,
  sapperRailTargets,
} from "./rules";
import { computeSupplyCells } from "./supply";
import type { SoundId } from "../audio/engine";
import type { Board, BuildChoice, Coord, Direction8, Orientation, Piece, PieceType, Player } from "./types";

/** 棋子身上可以执行的行动 */
export type ActionKind =
  | "bomb"
  | "expand"
  | "fire"
  | "turn"
  | "move"
  | "turnGas"
  | "upgrade"
  | "demolishRail"
  | "demolishBarrier";

/** 点击棋子后弹出的行动菜单 */
export interface PieceMenu {
  coord: Coord;
  options: ActionKind[];
}

/** 工兵正在挑选的拆除目标 */
export interface DemolishPlan {
  /** 铁路与屏障可以在一次拆除里混选，合计最多 2 格 */
  mode: "rail" | "barrier" | "mixed";
  sapper: Coord;
  cells: Coord[];
}

export interface GameState {
  board: Board;
  currentPlayer: Player;
  /** 本回合是否已经用掉了唯一的行动 */
  turnUsed: boolean;
  /** 本回合工兵是否已经拆过一次（拆除不占行动，但每回合一次） */
  demolitionUsed: boolean;
  /** 本回合已经开过炮的炮兵格（开炮不占行动，但每门每回合一次） */
  firedArtillery: string[];
  /** 本回合已经沿铁路移动过的炮兵落点（移动当回合不能开炮） */
  movedArtillery: string[];
  /** 本回合刚刚部署的炮兵格（部署当回合不能开炮） */
  deployedArtillery: string[];
  /** 本回合已经转向过的炮兵格（转向后不能开炮） */
  turnedArtillery: string[];
  /** 当前失去补给、等重新接上后要锁一回合开炮的炮兵格 */
  outOfSupplyArtillery: string[];
  /** 本回合重新接上补给，因而不能开炮的炮兵格 */
  resupplyLockedArtillery: string[];
  /** 本局回合序号：工兵升级后的下一个己方回合才可爆炸 */
  turnNumber: number;
  /** 悔棋只能回到本回合开始时的局面 */
  historyTurnStart: number;
  /** 开局选择的棋盘行数（导出进度时要带上） */
  boardRows: number;
  /** 候选栏选中的项目（建造模式，铁路也在其中） */
  selectedPiece: BuildChoice | null;
  /** 本回合已点选的铁路格（1..3，进入下一回合时结算） */
  railPlan: Coord[];
  /** 棋子的行动菜单 */
  menu: PieceMenu | null;
  /** 正在选炮击目标的炮兵位置 */
  aiming: Coord | null;
  /** 正在选落点（沿铁路移动）的炮兵位置 */
  moving: Coord | null;
  /** 正在等待选择朝向的落点 */
  placingAt: Coord | null;
  placingType: "artillery" | "poison" | null;
  /** 正在等待选择新朝向的棋子（炮兵转向 / 毒气转向） */
  turning: { coord: Coord; kind: "artillery" | "poison" } | null;
  /** 工兵拆除模式 */
  demolish: DemolishPlan | null;
  /** 状态栏提示 */
  message: string;
  /** 阴影模式下仍要显示在棋盘上的错误提示（建造失败原因） */
  buildNotice?: string | null;
  winner: Player | null;
  /** 双方各自本局要塞计数 */
  serials: Record<Player, number>;
  /** 双方是否已经做过任何实质操作（开局未落子时补给链路才流动） */
  hasPlaced: boolean;
  /** 悔棋栈（序列化的历史局面） */
  history: string[];
  /** 本次操作产生的音效事件（由界面取走播放） */
  events: SoundId[];
}

/** 对手 */
export function otherPlayer(player: Player): Player {
  return player === "red" ? "blue" : "red";
}

/** 深拷贝当前局面（不含历史栈） */
function snapshot(state: GameState): string {
  return JSON.stringify({ ...state, history: [] });
}

/** 压入悔棋栈（本回合内不限制步数，只在换回合时清空可悔范围） */
function pushHistory(state: GameState): void {
  state.history.push(snapshot(state));
}

/** 悔棋一步 */
export function undo(state: GameState): boolean {
  if (state.history.length <= state.historyTurnStart) {
    emit(state, "invalid");
    state.message = "只能悔棋到本回合开始，换回合后不能再悔";
    return false;
  }
  const last = state.history.pop();
  if (!last) {
    emit(state, "invalid");
    state.message = "没有可悔的操作";
    return false;
  }
  const restored = JSON.parse(last) as GameState;
  const stack = state.history;
  Object.assign(state, restored);
  state.history = stack;
  state.events = [];
  state.buildNotice = null;
  state.message = "已悔棋，请继续操作";
  emit(state, "undo");
  return true;
}

/** 开局 */
export function createGame(rows = 10): GameState {
  configureBoard(rows);
  const state: GameState = {
    board: createInitialBoard(),
    currentPlayer: "red",
    turnUsed: false,
    demolitionUsed: false,
    firedArtillery: [],
    movedArtillery: [],
    deployedArtillery: [],
    turnedArtillery: [],
    outOfSupplyArtillery: [],
    resupplyLockedArtillery: [],
    turnNumber: 1,
    historyTurnStart: 0,
    boardRows: Math.max(5, Math.min(20, Math.round(rows))),
    selectedPiece: null,
    railPlan: [],
    menu: null,
    aiming: null,
    moving: null,
    placingAt: null,
    placingType: null,
    turning: null,
    demolish: null,
    message: "红方先行：选中棋子后点击棋盘落子",
    buildNotice: null,
    winner: null,
    serials: { red: 0, blue: 0 },
    hasPlaced: false,
    history: [],
    events: [],
  };
  return state;
}

/** 把一块棋盘上的屏障 owner 统一改成中立 */
function normalizeBarriers(board: Board): void {
  for (const row of board) {
    for (const cell of row) {
      if (cell.piece?.type === "barrier") cell.piece.owner = null;
    }
  }
}

/** 旧存档里的屏障可能带着红/蓝 owner，恢复时统一改回中立（包括悔棋快照） */
export function normalizeBarrierOwners(state: GameState): void {
  normalizeBarriers(state.board);
  for (let index = 0; index < state.history.length; index++) {
    try {
      const saved = JSON.parse(state.history[index]) as GameState;
      if (!saved || !Array.isArray(saved.board)) continue;
      normalizeBarriers(saved.board);
      state.history[index] = JSON.stringify(saved);
    } catch {
      // 坏掉的历史快照交给悔棋时的原有校验处理
    }
  }
}

/** 清空一次操作中的临时选择 */
function clearSelection(state: GameState): void {
  state.menu = null;
  state.aiming = null;
  state.moving = null;
  state.placingAt = null;
  state.placingType = null;
  state.turning = null;
  state.demolish = null;
}

/** 取消当前未完成的点选（等待朝向、开炮、移动等） */
export function cancelPending(state: GameState): void {
  clearSelection(state);
  state.buildNotice = null;
  state.message = "已取消当前操作";
  emit(state, "click");
}

/** 记下「有人动过棋盘了」（补给链路从此停止流动） */
function markPlaced(state: GameState): void {
  state.hasPlaced = true;
}

/** 用掉本回合的行动 */
function useAction(state: GameState): void {
  state.turnUsed = true;
  markPlaced(state);
}

/** 记录一个音效事件 */
function emit(state: GameState, id: SoundId): void {
  state.events.push(id);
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

/** 任何一次棋盘改动之后：毒气与补给对齐、毒气即时效果、胜负 */
function settle(state: GameState): void {
  let gasChanged = false;
  for (const player of ["red", "blue"] as Player[]) {
    if (syncGasSupply(state.board, player)) gasChanged = true;
  }
  applyAllGasEffects(state.board);
  if (takeGasOverlapCount() > 0) gasChanged = true;
  if (gasChanged) emit(state, "gas");
  // 炮兵断补给/重新接上补给：断供给时记下，接上后本回合不能开炮
  syncArtillerySupply(state);
  refreshVictory(state);
}

/**
 * 对齐当前行动方炮兵的补给状态。
 * 断补给时记下坐标；之后重新接上时锁到下一个己方回合才能开炮。
 * 换回合时也要算一次，否则对手回合切断的炮兵会被漏掉。
 */
function syncArtillerySupply(state: GameState): void {
  const supply = computeSupplyCells(state.board, state.currentPlayer);
  const alive = new Set<string>();
  for (let row = 1; row <= state.board.length; row++) {
    for (let col = 1; col <= state.board[row - 1].length; col++) {
      const piece = getCell(state.board, row, col).piece;
      if (!piece || piece.type !== "artillery") continue;
      const key = row + "," + col;
      alive.add(key);
      // 对手的炮兵记录要留着，等他自己的回合再判定，不能按当前行动方清掉
      if (piece.owner !== state.currentPlayer) continue;
      const supplied = supply.has(key);
      const missing = state.outOfSupplyArtillery.indexOf(key);
      if (!supplied && missing < 0) state.outOfSupplyArtillery.push(key);
      if (supplied && missing >= 0) {
        state.outOfSupplyArtillery.splice(missing, 1);
        if (!state.resupplyLockedArtillery.includes(key)) state.resupplyLockedArtillery.push(key);
      }
    }
  }
  // 清掉已经被打掉或已经移走的旧坐标，避免以后套到新炮兵身上
  state.outOfSupplyArtillery = state.outOfSupplyArtillery.filter((key) => alive.has(key));
  state.resupplyLockedArtillery = state.resupplyLockedArtillery.filter((key) => alive.has(key));
}

/** 开始某一方的回合：清空选择 + 已用行动复位 + 毒气蔓延 */
function startTurn(state: GameState, player: Player): void {
  state.currentPlayer = player;
  state.turnUsed = false;
  state.demolitionUsed = false;
  // R12：开炮是每回合一次的免费行动，换手即复位
  state.firedArtillery = [];
  state.movedArtillery = [];
  state.turnedArtillery = [];
  state.resupplyLockedArtillery = [];
  // 上一回合被切断补给的炮兵要在回合开始时就算出来；
  // 否则对手回合被切断、自己回合又接上时会被当成一直有补给。
  syncArtillerySupply(state);
  // 新部署的炮兵只在这一回合内被限制开炮，换手即失效
  state.deployedArtillery = [];
  state.turnNumber += 1;
  state.historyTurnStart = state.history.length;
  state.selectedPiece = null;
  state.railPlan = [];
  clearSelection(state);
  // R11：上一回合就已经停住（满 5 格 / 撞要塞 / 出界）的发生器，
  // 本回合才放开转向；本回合刚停住的要等到下一个己方回合。
  for (const row of state.board) {
    for (const cell of row) {
      const piece = cell.piece;
      if (piece && piece.owner === player && piece.type === "poison" && piece.gasBlocked) {
        piece.gasTurnReady = true;
      }
    }
  }
  const decayLog = decayGasForPlayer(state.board, player);
  // 先清掉直接调用蔓延留下的计数，保证音效只由本回合的改变触发
  takeGasOverlapCount();
  takeGasSpreadCount();
  const logs = spreadGasForPlayer(state.board, player);
  if (decayLog) logs.unshift(decayLog);
  applyAllGasEffects(state.board);
  // 毒气可能刚刚清掉补给链上的单位，这里再对一次炮兵补给状态
  syncArtillerySupply(state);
  // 正常蔓延、毒气重叠、撞墙/被罩住等日志都提示一次；没有变化时静音
  if (takeGasOverlapCount() > 0 || takeGasSpreadCount() > 0 || logs.length > 0) emit(state, "gas");
  refreshVictory(state);
  if (state.winner) return;
  state.message =
    (player === "red" ? "红方" : "蓝方") +
    "回合：请选择棋子建造，或点击己方棋子执行行动" +
    (logs.length > 0 ? "（" + logs.join("；") + "）" : "");
}

/**
 * 只结算铁路，不换手（R28）。
 * 铺铁路与「下一回合」拆成两个按钮后，铺完还能继续开炮 / 拆除 / 操作其他棋子。
 * 返回 true 表示这次铺轨成立；false 表示没有可结算的铁路或计划不合法。
 */
export function settleRailway(state: GameState): boolean {
  if (state.winner) return false;
  state.buildNotice = null;
  if (state.turnUsed) {
    emit(state, "invalid");
    state.message = "本回合已经行动过了，不能再铺铁路";
    return false;
  }
  if (state.railPlan.length === 0) {
    emit(state, "invalid");
    state.message = "还没有点选铁路格";
    return false;
  }
  if (!canPlaceRailway(state.board, state.currentPlayer, state.railPlan)) {
    emit(state, "invalid");
    state.message = "这些铁路格不合法，请重新点选或清空";
    return false;
  }
  pushHistory(state);
  for (const cell of state.railPlan) {
    getCell(state.board, cell.row, cell.col).railway = true;
  }
  state.turnUsed = true;
  markPlaced(state);
  state.railPlan = [];
  state.selectedPiece = null;
  clearSelection(state);
  settle(state);
  emit(state, "rail");
  if (!state.winner) {
    state.message = "铁路已铺设，本回合行动用掉了；仍可开炮 / 拆除，完成后点「下一回合」";
  }
  return true;
}

/** 结算铁路并换手；如果还有没结算的铁路，先按「铺设铁路」处理 */
export function endTurn(state: GameState): void {
  if (state.winner) return;
  state.buildNotice = null;
  if (!state.turnUsed && state.railPlan.length > 0) {
    if (!settleRailway(state)) return;
    emit(state, "endturn");
    if (state.winner) return;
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
  state.buildNotice = null;
  // 再次点击同一个候选栏：退出部署模式（R16）
  if (choice !== null && state.selectedPiece === choice) {
    clearSelection(state);
    state.railPlan = [];
    state.selectedPiece = null;
    state.message = "已取消选择";
    emit(state, "click");
    return;
  }
  if (state.turnUsed) {
    emit(state, "invalid");
    state.message = "本回合已经行动过了，请点「进入下一回合」";
    return;
  }
  // 拆除不占本回合行动（规则），所以拆过一次之后仍然可以正常选棋子建造，
  // 这里不再用 demolitionUsed 拦截，否则「拆完还能建造」的规则就被破坏了。
  clearSelection(state);
  state.railPlan = [];
  state.selectedPiece = choice;
  if (choice) emit(state, "click");
  if (choice === "railway") {
    state.message = "点选 1~3 格铁路，然后点「铺设铁路」结算";
    return;
  }
  state.message = choice ? "请点击棋盘上荧光格落子" : "已取消选择";
}

/** 落子（不含朝向选择） */
function placePiece(state: GameState, type: PieceType, coord: Coord): void {
  const cell = getCell(state.board, coord.row, coord.col);
  // 屏障是中立地形，不属于任何一方；否则会被染色并接出补给支线。
  const owner = type === "barrier" ? null : state.currentPlayer;
  const piece = makePiece(type, owner);
  if (type === "fortress") {
    state.serials[state.currentPlayer] += 1;
    piece.serial = state.serials[state.currentPlayer];
  }
  if (type === "poison") {
    piece.gasCells = [];
    piece.gasPath = [];
    piece.gasBlocked = false;
  }
  cell.piece = piece;
  // 刚部署的炮兵当回合不能开炮（R16）
  if (type === "artillery") state.deployedArtillery.push(coordKey(coord));
}

/** 点「进入下一回合」之外的所有棋盘点击 */
export function handleCellClick(state: GameState, coord: Coord): void {
  if (state.winner) return;
  // 上一次建造失败的文字提示只保留到下一次点击
  state.buildNotice = null;
  if (!inBounds(coord.row, coord.col)) return;
  if (state.placingType || state.turning) return; // 等待选朝向，忽略格子点击

  // 建造模式下点己方已部署的单位：先退出建造模式，再走下面的「点击棋子」逻辑，
  // 这样可以直接对该单位执行转向/展开等指令（R16）。
  if (state.selectedPiece && state.selectedPiece !== "railway") {
    const target = pieceAt(state.board, coord);
    if (target && target.owner === state.currentPlayer) {
      state.selectedPiece = null;
      state.railPlan = [];
      state.message = "已退出建造模式";
    }
  }

  // 0) 工兵拆除模式：点选要拆的格子
  if (state.demolish) {
    const plan = state.demolish;
    const targets = [
      ...sapperRailTargets(state.board, plan.sapper),
      ...sapperBarrierTargets(state.board, plan.sapper),
    ];
    if (plan.cells.some((cell) => sameCoord(cell, coord))) {
      plan.cells = plan.cells.filter((cell) => !sameCoord(cell, coord));
      emit(state, "click");
      state.message = "已取消该格，当前 " + plan.cells.length + "/2 格";
      return;
    }
    if (!targets.some((cell) => sameCoord(cell, coord))) {
      emit(state, "invalid");
      state.message = "该格不是工兵可拆除的铁路或屏障";
      return;
    }
    if (plan.cells.length >= 2) {
      emit(state, "invalid");
      state.message = "一次最多拆 2 格";
      return;
    }
    plan.cells.push(coord);
    emit(state, "click");
    state.message = "已点选 " + plan.cells.length + "/2 格，点「确认拆除」执行";
    return;
  }

  // 1) 正在选炮击目标
  if (state.aiming) {
    const from = state.aiming;
    const piece = pieceAt(state.board, from);
    if (!piece) {
      clearSelection(state);
      return;
    }
    const targets = artilleryTargets(state.board, from, piece.orientation, undefined, piece.owner);
    if (targets.some((cell) => sameCoord(cell, coord))) {
      pushHistory(state);
      fireAt(state.board, coord);
      // R12：开炮不占本回合行动，但同一门炮兵每回合只能开一炮
      state.firedArtillery.push(coordKey(from));
      markPlaced(state);
      clearSelection(state);
      settle(state);
      emit(state, "fire");
      if (!state.winner) state.message = "炮击命中！（开炮不占本回合行动）";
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
      // R12：移动仍占本回合动作，且这一门炮兵当回合不能再开炮
      state.movedArtillery.push(coordKey(coord));
      useAction(state);
      settle(state);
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
    const ruleCache = makeRuleCache(state.board, state.currentPlayer);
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
        // 点到了不可建造的格子：尽量说清原因，阴影模式下这条提示会浮在棋盘上
        const target = getCell(state.board, coord.row, coord.col);
        let reason = "该格不在可铺铁路的范围内";
        if (target.gas) reason = "该格被毒气覆盖，不能铺铁路";
        else if (target.piece && target.piece.owner !== state.currentPlayer) {
          reason = "该格有敌方单位，不能铺铁路";
        } else if (target.railway) {
          reason = "该格已经有铁路了";
        }
        emit(state, "invalid");
        state.message = reason;
        state.buildNotice = reason;
        return;
      }
      state.railPlan.push(coord);
      emit(state, "click");
      state.message = "已点选 " + state.railPlan.length + "/3 格";
      return;
    }
    const type = state.selectedPiece;
    if (!canPlacePiece(state.board, state.currentPlayer, type, coord, ruleCache)) {
      const target = getCell(state.board, coord.row, coord.col);
      let reason = "该格不能放置" + pieceName(type);
      if (target.gas) reason = "该格被毒气覆盖，不能建造";
      else if (target.piece && target.piece.owner !== state.currentPlayer) {
        reason = "该格有敌方单位，不能建造";
      } else if (target.piece) {
        reason = "该格已有单位，不能建造";
      } else if (target.railway && type !== "infantry" && type !== "artillery") {
        reason = "铁路上只能建造步兵或炮兵";
      }
      emit(state, "invalid");
      state.message = reason;
      state.buildNotice = reason;
      return;
    }
    if (type === "artillery" || type === "poison") {
      state.placingAt = coord;
      state.placingType = type;
      state.message = type === "artillery" ? "请选择炮口朝向（横 / 竖）" : "请选择毒气蔓延方向";
      emit(state, "click");
      return;
    }
    pushHistory(state);
    placePiece(state, type, coord);
    useAction(state);
    clearSelection(state);
    state.selectedPiece = null;
    settle(state);
    emit(state, type === "fortress" ? "fortress" : "place");
    if (!state.winner) state.message = "落子完成，请点「进入下一回合」";
    return;
  }

  // 4) 点击棋子：打开行动菜单
  const piece = pieceAt(state.board, coord);
  if (!piece) {
    clearSelection(state);
    emit(state, "click");
    return;
  }
  if (piece.owner !== state.currentPlayer) {
    emit(state, "invalid");
    state.message = "这是对方的棋子";
    return;
  }
  if (!isCellSupplied(state, coord)) {
    emit(state, "invalid");
    state.message = "该单位脱离补给，没有行动能力";
    return;
  }
  const options = availableOptions(state, coord);
  if (options.length === 0) {
    // 炮兵 / 毒气发生器即使本回合不能行动也允许「选中」，用来查看它的火力区或预定路径
    if (piece.type === "artillery" || piece.type === "poison") {
      state.menu = { coord, options: [] };
      state.message = "该单位本回合没有可用行动（已显示它的范围）";
      emit(state, "click");
      return;
    }
    emit(state, "invalid");
    state.message = "这个棋子现在没有可用行动";
    return;
  }
  state.menu = { coord, options };
  emit(state, "click");
  state.message = "选择要执行的行动";
}

/** 棋子中文名 */
function pieceName(type: PieceType): string {
  const names: Record<PieceType, string> = {
    infantry: "步兵",
    sapper: "工兵",
    barrier: "屏障",
    fortress: "要塞",
    artillery: "炮兵",
    poison: "毒气发生器",
  };
  return names[type];
}

/** 该格是否在己方补给范围内 */
function isCellSupplied(state: GameState, coord: Coord): boolean {
  return computeSupplyCells(state.board, state.currentPlayer).has(coordKey(coord));
}

/** 某个己方棋子当前可以执行哪些行动 */
export function availableOptions(state: GameState, coord: Coord): ActionKind[] {
  const cell = getCell(state.board, coord.row, coord.col);
  const piece = cell.piece;
  if (!piece || piece.owner !== state.currentPlayer) return [];
  if (state.winner) return [];
  if (!isCellSupplied(state, coord)) return [];
  const options: ActionKind[] = [];
  if (piece.type === "infantry") {
    if (!state.turnUsed) {
      options.push("bomb");
      options.push("upgrade");
    }
  }
  if (piece.type === "sapper") {
    // 拆除不占本回合行动，但每回合只能拆一次
    if (!state.demolitionUsed) {
      options.push("demolishRail");
      options.push("demolishBarrier");
    }
    // 升级后的下一个己方回合起，工兵可以随时爆炸（不消耗本回合行动）
    if (piece.upgradedAtTurn !== undefined && state.turnNumber > piece.upgradedAtTurn) {
      options.push("bomb");
    }
  }
  if (piece.type === "fortress") {
    if (!state.turnUsed && !piece.expanded) options.push("expand");
  }
  if (piece.type === "artillery") {
    if (isParalyzedByGas(cell)) return [];
    const key = coordKey(coord);
    // R12：开炮不占行动，但每门炮兵每回合只能开一炮；移动过的炮兵当回合不能开炮
    // R16：刚部署的炮兵当回合也不能开炮
    if (
      !state.firedArtillery.includes(key) &&
      !state.movedArtillery.includes(key) &&
      !state.deployedArtillery.includes(key) &&
      !state.turnedArtillery.includes(key) &&
      !state.resupplyLockedArtillery.includes(key)
    ) {
      options.push("fire");
    }
    if (!state.turnUsed) {
      options.push("turn");
      // 只有炮兵自己站在己方铁路上才能沿铁路运输；开过炮的当回合不能移动
      if (
        !state.firedArtillery.includes(key) &&
        !state.turnedArtillery.includes(key) &&
        artilleryMoveTargets(state, coord).length > 0
      ) {
        options.push("move");
      }
    } else if (state.menu && state.menu.coord.row === coord.row && state.menu.coord.col === coord.col) {
      // 刚移动完的炮兵可以免费调整炮口
      options.push("turn");
    }
  }
  if (piece.type === "poison") {
    if (isParalyzedByGas(cell)) return [];
    // R11：只有蔓延停住后的下一个己方回合才能转向
    if (!state.turnUsed && piece.gasTurnReady) options.push("turnGas");
  }
  return options;
}

/** 点菜单里的行动 */
export function chooseAction(state: GameState, kind: ActionKind): void {
  if (!state.menu || state.winner) return;
  state.buildNotice = null;
  // 只能执行菜单里真正给出的行动（防止绕过「每回合一次」等限制）
  if (!state.menu.options.includes(kind)) return;
  const coord = state.menu.coord;
  const cell = getCell(state.board, coord.row, coord.col);
  const piece = cell.piece;
  if (!piece) {
    clearSelection(state);
    return;
  }

  if (kind === "bomb") {
    const isSapperBomb = piece.type === "sapper";
    pushHistory(state);
    bombAt(state.board, coord);
    clearSelection(state);
    // 工兵升级后的爆炸不消耗本回合行动
    if (!isSapperBomb) useAction(state);
    settle(state);
    emit(state, "bomb");
    if (!state.winner) {
      state.message = isSapperBomb
        ? "工兵爆炸完成（不消耗本回合行动）"
        : "爆炸完成，请点「进入下一回合」";
    }
    return;
  }

  if (kind === "expand") {
    pushHistory(state);
    expandFortressAt(state.board, coord);
    clearSelection(state);
    useAction(state);
    settle(state);
    emit(state, "expand");
    if (!state.winner) state.message = "要塞展开完成，请点「进入下一回合」";
    return;
  }

  if (kind === "upgrade") {
    pushHistory(state);
    const sapper = makePiece("sapper", state.currentPlayer);
    sapper.upgradedAtTurn = state.turnNumber;
    cell.piece = sapper;
    clearSelection(state);
    useAction(state);
    settle(state);
    emit(state, "place");
    if (!state.winner) state.message = "步兵已升级为工兵，本回合行动用掉了";
    return;
  }

  if (kind === "demolishRail" || kind === "demolishBarrier") {
    state.menu = null;
    state.aiming = null;
    state.moving = null;
    state.demolish = { mode: "mixed", sapper: coord, cells: [] };
    emit(state, "click");
    state.message =
      "点选要拆的铁路或屏障（合计最多 2 格，可混搭）";
    return;
  }

  if (kind === "fire") {
    state.menu = null;
    state.aiming = coord;
    state.message = "请点击火力区内要攻击的单位";
    emit(state, "click");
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
    emit(state, "click");
    return;
  }
}

/** 工兵确认拆除 */
export function confirmDemolition(state: GameState): void {
  const plan = state.demolish;
  if (!plan || state.winner) return;
  if (plan.cells.length === 0) {
    emit(state, "invalid");
    state.message = "还没有点选要拆除的格子";
    return;
  }
  pushHistory(state);
  // 铁路与屏障混拆：铁路只拆地形，屏障则移除棋子
  for (const cell of plan.cells) {
    const target = getCell(state.board, cell.row, cell.col);
    if (target.railway) target.railway = false;
    if (target.piece && target.piece.type === "barrier") clearPieceAt(state.board, cell);
  }
  state.demolitionUsed = true;
  markPlaced(state);
  clearSelection(state);
  settle(state);
  emit(state, "remove");
  if (!state.winner) state.message = "拆除完成（不消耗本回合行动）";
}

/** 炮兵沿己方铁路能移动到的空格 */
export function artilleryMoveTargets(state: GameState, from: Coord): Coord[] {
  const cell = getCell(state.board, from.row, from.col);
  if (!cell.piece || cell.piece.type !== "artillery" || cell.piece.owner !== state.currentPlayer) {
    return [];
  }
  // R20：炮兵必须自己站在己方铁路上才能沿铁路运输，且不能穿过毒气
  if (!isOwnRailway(cell, state.currentPlayer)) return [];
  const seen = new Set<string>();
  const targets: Coord[] = [];
  for (const candidate of collectRailNetwork(state.board, state.currentPlayer, from, true, true)) {
      const key = coordKey(candidate);
      if (seen.has(key) || sameCoord(candidate, from)) continue;
      seen.add(key);
      const target = getCell(state.board, candidate.row, candidate.col);
      if (target.railway && target.piece === null && !target.gas) targets.push(candidate);
  }
  return targets;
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
      settle(state);
      emit(state, "artillery");
      if (!state.winner) state.message = "炮兵已就位，请点「进入下一回合」";
      return;
    }
    if (type === "poison" && value !== "horizontal" && value !== "vertical") {
      pushHistory(state);
      placePiece(state, "poison", coord);
      const placedGas = getCell(state.board, coord.row, coord.col).piece!;
      placedGas.facing = value;
      // R11：建成当回合不蔓延——标记为「已激活」，让 settle 里的 syncGasSupply
      // 不再触发「首次激活立刻冒一格」，第一格要等下一个己方回合开始。
      placedGas.gasActive = true;
      useAction(state);
      clearSelection(state);
      state.selectedPiece = null;
      settle(state);
      emit(state, "poison");
      if (!state.winner) state.message = "毒气发生器已就位，请点「进入下一回合」";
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
    if (!state.turnedArtillery.includes(coordKey(coord))) {
      state.turnedArtillery.push(coordKey(coord));
    }
    clearSelection(state);
    if (!wasUsed) useAction(state);
    settle(state);
    emit(state, "turn");
    if (!state.winner) state.message = "炮口已转向，本回合不能再开炮";
    return;
  }
  if (kind === "poison" && value !== "horizontal" && value !== "vertical") {
    pushHistory(state);
    const wasUsed = state.turnUsed;
    // R20：转向时旧毒气全部转为「停止蔓延」，从下个己方回合起逐格消散；
    // 新方向的毒气重新开始，旧格仍留在 gasCells 里供记录。
    markGasCloudStopped(state.board, piece);
    piece.facing = value;
    piece.gasPath = [];
    piece.gasBlocked = false;
    // 转向之后要重新从「还没蔓延」开始算，下一次停住才会再次放开转向
    piece.gasTurnReady = false;
    // 保持「已经激活」状态，避免 settle 里的 syncGasSupply 立刻按新方向补一格
    piece.gasActive = true;
    clearSelection(state);
    if (!wasUsed) useAction(state);
    settle(state);
    emit(state, "gas");
    if (!state.winner) state.message = "毒气方向已改变（旧毒气保留），请点「进入下一回合」";
  }
}

/** 当前要荧光标出的格子 */
export function getHighlightCells(state: GameState): Coord[] {
  if (state.winner) return [];
  if (state.demolish) {
    return state.demolish.mode === "rail"
      ? sapperRailTargets(state.board, state.demolish.sapper)
      : sapperBarrierTargets(state.board, state.demolish.sapper);
  }
  if (state.aiming) {
    const piece = pieceAt(state.board, state.aiming);
    if (piece) return artilleryTargets(state.board, state.aiming, piece.orientation, undefined, piece.owner);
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

/** 剩余可建造数量（红蓝双方都要显示） */
export function remainingCounts(state: GameState): Record<Player, { artillery: number; poison: number }> {
  return {
    red: {
      artillery: MAX_ARTILLERY - countPieces(state.board, "red", "artillery"),
      poison: MAX_POISON - countPieces(state.board, "red", "poison"),
    },
    blue: {
      artillery: MAX_ARTILLERY - countPieces(state.board, "blue", "artillery"),
      poison: MAX_POISON - countPieces(state.board, "blue", "poison"),
    },
  };
}

/** 双方补给范围（渲染用，算一次就够） */
export function supplyView(state: GameState): Record<Player, Set<string>> {
  return {
    red: computeSupplyCells(state.board, "red"),
    blue: computeSupplyCells(state.board, "blue"),
  };
}

/** 让某个格子的棋子被毒气/清场后立即刷新胜负（供 UI 在特殊操作后调用） */
export function refreshAfterExternalChange(state: GameState): void {
  applyAllGasEffects(state.board);
  refreshVictory(state);
}

/** 搜索/推演用的一次性上下文：两方补给 + 棋子计数，避免每个候选都重算 BFS 与全盘扫描 */
export interface EvalContext {
  redSupply: Set<string>;
  blueSupply: Set<string>;
  redPieces: Record<PieceType, number>;
  bluePieces: Record<PieceType, number>;
}

/** 预计算评估所需的上下文（两遍 BFS + 一次全盘计数） */
export function makeEvalContext(state: GameState): EvalContext {
  const redPieces: Record<PieceType, number> = {
    infantry: 0,
    sapper: 0,
    barrier: 0,
    fortress: 0,
    artillery: 0,
    poison: 0,
  };
  const bluePieces = { ...redPieces };
  for (const row of state.board) {
    for (const cell of row) {
      const piece = cell.piece;
      if (!piece || piece.owner === null) continue;
      if (piece.owner === "red") redPieces[piece.type] += 1;
      else bluePieces[piece.type] += 1;
    }
  }
  return {
    redSupply: computeSupplyCells(state.board, "red"),
    blueSupply: computeSupplyCells(state.board, "blue"),
    redPieces,
    bluePieces,
  };
}

/** 单个棋子的深拷贝（gasCells / gasPath 是坐标数组，必须独立复制） */
function clonePiece(piece: Piece | null): Piece | null {
  if (!piece) return null;
  const copy: Piece = { ...piece };
  if (piece.gasCells) copy.gasCells = piece.gasCells.map((coord: Coord) => ({ ...coord }));
  if (piece.gasPath) copy.gasPath = piece.gasPath.map((coord: Coord) => ({ ...coord }));
  return copy;
}

/** 棋盘的深拷贝：引擎会原地改 cell，推演必须拿到完全独立的棋盘 */
export function cloneBoard(board: Board): Board {
  return board.map((row) => row.map((cell) => ({ ...cell, piece: clonePiece(cell.piece) })));
}

/** 深拷贝局面：不带走历史栈与音效队列 */
export function fastCloneState(state: GameState): GameState {
  return {
    ...state,
    board: cloneBoard(state.board),
    firedArtillery: state.firedArtillery.slice(),
    movedArtillery: state.movedArtillery.slice(),
    deployedArtillery: state.deployedArtillery.slice(),
    turnedArtillery: state.turnedArtillery.slice(),
    outOfSupplyArtillery: state.outOfSupplyArtillery.slice(),
    resupplyLockedArtillery: state.resupplyLockedArtillery.slice(),
    railPlan: state.railPlan.map((coord: Coord) => ({ ...coord })),
    serials: { ...state.serials },
    history: [],
    events: [],
  };
}

/** 棋盘指纹：用来判断一步操作是否真的改变了局面（比 JSON.stringify 快一个数量级） */
export function boardFingerprint(board: Board): string {
  let text = "";
  for (const row of board) {
    for (const cell of row) {
      const piece = cell.piece;
      text +=
        (cell.railway ? "R" : "-") +
        (cell.gas === "red" ? "g" : cell.gas === "blue" ? "G" : ".") +
        (piece === null
          ? "_"
          : piece.type.slice(0, 2) +
            (piece.owner === "red" ? "r" : piece.owner === "blue" ? "b" : "n") +
            piece.hp +
            (piece.serial ?? "") +
            (piece.orientation ?? "") +
            (piece.gasActive ? "a" : ""));
    }
  }
  return text;
}

