import "./style.css";
import { audio } from "./audio/engine";
import { music } from "./audio/music";
import { runBoot } from "./boot/boot";
import type { SoundId } from "./audio/engine";
import { configureBoard, getCell } from "./game/board";
import { artilleryTargets } from "./game/effects";
import { chooseBotTurnPlan, searchStats } from "./ai/search";
import type { SearchStats } from "./ai/search";
import { clicksForMove, mechanicOf } from "./ai/moves";
import type { BotClick, BotMove, Mechanic } from "./ai/moves";
import { positionKey } from "./game/positionKey";
import {
  cancelPending,
  chooseAction,
  chooseOrientation,
  confirmDemolition,
  createGame,
  endTurn,
  normalizeBarrierOwners,
  handleCellClick,
  selectPiece,
  undo,
} from "./game/game";
import type { GameState } from "./game/game";
import type { Player } from "./game/types";
import { mountGame3D } from "./ui/view3d";
import type { BotCursor, GameHandlers, GameView, MatchView } from "./ui/render";
import { stepInstantBot } from "./instant/bot";
import {
  bomb,
  createInstantState,
  demolish,
  expandFortress,
  fire,
  fireTargets,
  BUILD_COST,
  moveAlongRail,
  pieceAt,
  placeAt,
  placeableCells,
  unitLimitReached,
  setPaused,
  tick,
  turnArtillery,
  turnGas,
  upgrade,
} from "./instant/engine";
import type { ActionResult, InstantState } from "./instant/engine";
import { mountInstant3D } from "./ui/instant3d";
import { openConfirmDialog } from "./ui/confirm";
import type { InstantAction, InstantHandlers, InstantView } from "./instant/ui";
import { openOnlineLobby } from "./online/lobby";
import type { LobbyHandle } from "./online/lobby";
import type { OnlineSession } from "./online/session";
import type { InstantCommand, OnlineEvent, OnlineStart, TurnCommand } from "./online/protocol";
import { applyInstantSnapshot } from "./online/snapshot";
import type { InstantSnapshot } from "./online/snapshot";
import { mountChat } from "./online/chat";
import type { ChatHandle } from "./online/chat";
import { hideLoader, showLoader } from "./ui/loader";
import { RELEASES_URL } from "./version";

const app = document.querySelector<HTMLDivElement>("#app");
if (app === null) {
  throw new Error("找不到挂载点 #app");
}

const params = new URLSearchParams(window.location.search);
// 机器人每次点击前的停顿（毫秒）：按规则默认 1 秒，自动化脚本可用 ?botms=0 关掉
// 注意不能直接 Number(params.get("botms"))：没有参数时 Number(null) === 0，
// 会让默认值失效、机器人瞬移。先判断参数是否存在。
const rawDelay = params.get("botms");
const parsedDelay = rawDelay === null ? Number.NaN : Number(rawDelay);
const BOT_CLICK_DELAY = Number.isFinite(parsedDelay) ? Math.max(0, parsedDelay) : 500;
// 抽签本来是随机的，自动化测试用 ?first=bot / ?first=human 固定先后手
const FORCED_FIRST = params.get("first");
// 从启动器的「教学模式」进入：index.html?tutorial=1
const TUTORIAL_REQUESTED = params.get("tutorial") === "1";

let state: GameState = createGame(10);
let view: GameView;
/** 即时制对局状态与它自己的 DOM 视图、计时器 */
let instant: InstantState | null = null;
let instantView: InstantView | null = null;
let instantTimer = 0;
let instantLastAt = 0;

let match: MatchView = {
  phase: "draw",
  mode: "turn",
  humanSide: null,
  botSide: null,
  locked: true,
  botThinking: false,
  cursor: null,
  thinkMs: 1000,
  boardRows: 10,
  fog: false,
  instantTier: 1,
};

/** 机器人本局用过的机制：覆盖奖励与「所有功能都会用」的验证都用它 */
const usedMechanics = new Set<Mechanic>();

/** 换局时自增，让还在跑的机器人协程自行退出 */
let runToken = 0;

/** 后台搜索任务：Promise 结束时给出计划与它对应的局面指纹 */
interface PlanJob {
  promise: Promise<{ key: string; moves: BotMove[] } | null>;
  cancel: () => void;
}

/** 人类操作期间预先算好的机器人计划（key 用来确认局面没变） */
let cachedPlan: { key: string; moves: BotMove[] } | null = null;
/** 最近一次后台搜索失败的原因（自动化/排查用；不影响对局） */
let lastPlanError: string | null = null;
let prefetchJob: PlanJob | null = null;
let prefetchSeq = 0;
let prefetchTimer = 0;
let planRequestSeq = 0;

/** 联机对局：房主权威，客人只发命令 */
let onlineSession: OnlineSession | null = null;
let lobbyHandle: LobbyHandle | null = null;
let onlineHostSide: Player = "red";
let onlineGuestSide: Player = "blue";
let onlineAwaiting = false;
let onlineUndoPending = false;
let instantPublishAt = 0;
/** 对局内聊天窗与观战标记 */
let chatHandle: ChatHandle | null = null;
let spectatorTag: HTMLDivElement | null = null;
/** 双方红点：按执方各自保留一份，2.6 秒没有新位置就消失 */
const onlinePointers = new Map<Player, { cursor: BotCursor; timer: number }>();

const ONLINE_REQUESTED = params.get("online") === "1";

function oppositeSide(player: Player): Player {
  return player === "red" ? "blue" : "red";
}

function onlineHost(): boolean {
  return onlineSession?.isHost() === true;
}

function onlineGuest(): boolean {
  return onlineSession?.isGuest() === true;
}

/** 观战者是只读的：看得到双方红点，但不能操作 */
function onlineSpectator(): boolean {
  return onlineSession?.isSpectator() === true;
}

/** 房主每次改完棋盘都把完整回合制状态发给客人 */
function publishTurnIfHost(): void {
  if (onlineHost()) onlineSession?.publishTurnState(state);
}

/** 房主立刻发一份即时制快照（操作后马上同步，不等下一次定时广播） */
function publishInstantNow(): void {
  if (!onlineHost() || instant === null) return;
  onlineSession?.publishInstantState(instant);
  instantPublishAt = performance.now();
}

/** 联机模式下把提示写到当前对局的消息栏 */
function noticeOnline(text: string): void {
  if (match.mode === "instant" && instant !== null) {
    instant.message = text;
    instant.messageOwner = match.humanSide;
  } else {
    state.message = text;
  }
  redraw();
}

/** 把残局状态补齐字段，避免旧存档缺项让界面报错 */
function normalizeOnlineTurnState(saved: GameState): void {
  normalizeBarrierOwners(saved);
  saved.events = [];
  saved.buildNotice = null;
  saved.turnedArtillery ??= [];
  saved.outOfSupplyArtillery ??= [];
  saved.resupplyLockedArtillery ??= [];
  saved.history ??= [];
  saved.historyTurnStart = Math.min(
    saved.historyTurnStart ?? saved.history.length,
    saved.history.length,
  );
  saved.turnNumber ??= 1;
  saved.boardRows = saved.board.length;
}

/** 大厅关闭后回到标题页，不重开大厅 */
function leaveOnlineGame(reason: string): void {
  const session = onlineSession;
  onlineSession = null;
  onlineAwaiting = false;
  onlineUndoPending = false;
  if (session !== null) {
    session.setListener(null);
    session.leaveRoom(reason);
    session.close();
  }
  chatHandle?.destroy();
  chatHandle = null;
  spectatorTag?.remove();
  spectatorTag = null;
  for (const entry of onlinePointers.values()) window.clearTimeout(entry.timer);
  onlinePointers.clear();
  hideLoader();
  backToDraw();
  state.message = reason;
  redraw();
}

/** 打开大厅；大厅自己负责连接与发现 */
function openOnlineLobbyNow(): void {
  if (lobbyHandle !== null) return;
  lobbyHandle = openOnlineLobby({
    onStart: (session, start) => {
      lobbyHandle = null;
      startOnlineGame(session, start);
    },
  });
}

/** 观战者顶部的只读标记 */
function showSpectatorTag(show: boolean): void {
  if (!show) {
    spectatorTag?.remove();
    spectatorTag = null;
    return;
  }
  if (spectatorTag !== null) return;
  const tag = document.createElement("div");
  tag.className = "online-spectator-tag";
  tag.textContent = "观战中 · 只读";
  document.body.appendChild(tag);
  spectatorTag = tag;
}

/** 把双方红点同步给渲染层；观战者两份都显示 */
function syncOnlineCursors(): void {
  match.cursors = [...onlinePointers.values()].map((entry) => entry.cursor);
}

/** 收到对手/另一方的落点红点 */
function noteOnlinePointer(side: Player, coord: { row: number; col: number }): void {
  if (match.spectator !== true && side === match.humanSide) return;
  const existing = onlinePointers.get(side);
  if (existing !== undefined) window.clearTimeout(existing.timer);
  const timer = window.setTimeout(() => {
    onlinePointers.delete(side);
    syncOnlineCursors();
    redraw();
  }, 2600);
  onlinePointers.set(side, { cursor: { kind: "cell", coord }, timer });
  syncOnlineCursors();
  redraw();
}

let lastPointerSentAt = 0;

/** 鼠标划过棋盘时把落点发给对方，节流到约 8 次/秒 */
function sendOnlinePointer(coord: { row: number; col: number }): void {
  if (onlineSession === null || onlineSpectator()) return;
  const now = performance.now();
  if (now - lastPointerSentAt < 120) return;
  lastPointerSentAt = now;
  onlineSession.sendPointer(coord);
}

/** 大厅协商完成后正式开局（回合制或即时制） */
function startOnlineGame(session: OnlineSession, start: OnlineStart): void {
  runToken += 1;
  cancelPrefetch();
  stopInstant();
  chatHandle?.destroy();
  chatHandle = null;
  spectatorTag?.remove();
  spectatorTag = null;
  for (const entry of onlinePointers.values()) window.clearTimeout(entry.timer);
  onlinePointers.clear();
  onlineSession = session;
  session.setListener((event) => {
    void handleOnlineEvent(event);
  });
  onlineHostSide = start.hostSide;
  onlineGuestSide = start.guestSide;
  const spectator = start.spectator === true || session.isSpectator();
  onlineAwaiting = !spectator && session.isGuest();
  onlineUndoPending = false;
  const mySide = spectator ? start.guestSide : session.isHost() ? start.hostSide : start.guestSide;
  const firstText = start.firstPlayer === "red" ? "红方" : "蓝方";
  match = {
    phase: "playing",
    mode: start.settings.mode,
    humanSide: mySide,
    botSide: oppositeSide(mySide),
    locked: spectator || start.settings.mode === "instant",
    botThinking: false,
    cursor: null,
    thinkMs: match.thinkMs,
    boardRows: start.settings.boardRows,
    // 观战不启用战争迷雾，否则看不到双方行动
    fog: spectator ? false : start.settings.fog,
    instantTier: start.settings.tier,
    online: true,
    spectator,
    cursors: [],
  };
  showLoader("正在进入对局");
  chatHandle = mountChat(session);
  if (spectator) showSpectatorTag(true);
  if (start.settings.mode === "turn") {
    const initial = start.turnState;
    if (initial === null) {
      hideLoader();
      leaveOnlineGame("联机开局失败：没有拿到初始局面");
      return;
    }
    configureBoard(initial.board.length);
    state = initial;
    normalizeOnlineTurnState(state);
    state.currentPlayer = start.firstPlayer;
    state.message = spectator ? "观战中 · 只读" : "联机对局开始：" + firstText + "先手";
    match.locked = spectator;
    mountTurnView();
    redraw();
    hideLoader(420);
    if (!spectator) publishTurnIfHost();
    return;
  }
  instant = createInstantState(start.settings.boardRows, mySide, start.settings.tier, spectator ? false : start.settings.fog);
  instant.botSide = oppositeSide(mySide);
  // 联机模式没有机器人，置成无穷大让机器人推进器不再触发
  instant.botNext = Number.POSITIVE_INFINITY;
  instant.message = spectator ? "观战中 · 只读" : "";
  instant.messageOwner = null;
  // 中途加入的观战者要用房主最近的快照补全局面
  if (start.instantState !== undefined && start.instantState !== null) {
    applyInstantSnapshot(instant, start.instantState as InstantSnapshot, start.guestSide);
    instant.message = "观战中 · 只读";
    instant.messageOwner = null;
  }
  instantView = mountInstant3D(app!, instant, instantHandlers);
  instantLastAt = performance.now();
  instantTimer = window.setInterval(instantLoop, 100);
  instantPublishAt = 0;
  redraw();
  hideLoader(420);
  if (onlineHost()) publishInstantNow();
}

/** 客人收到房主的回合制完整状态 */
function applyOnlineTurnState(incoming: GameState): void {
  if (!onlineGuest() && !onlineSpectator()) return;
  configureBoard(incoming.board.length);
  state = incoming;
  normalizeOnlineTurnState(state);
  onlineAwaiting = false;
  finishIfWon();
  redraw();
}

/** 客人收到房主的即时制快照（原地改，视图持有这个对象） */
function applyOnlineInstantState(snapshot: InstantSnapshot): void {
  const current = instant;
  if ((!onlineGuest() && !onlineSpectator()) || current === null) return;
  applyInstantSnapshot(current, snapshot, onlineGuestSide);
  onlineAwaiting = false;
  if (current.winner !== null) {
    match.phase = "over";
    match.locked = true;
  }
  redraw();
}

/** 房主执行客人发来的回合制命令 */
function applyOnlineTurnCommand(command: TurnCommand): void {
  if (!onlineHost() || match.mode !== "turn" || state.winner !== null) return;
  if (state.currentPlayer !== onlineGuestSide) return;
  switch (command.type) {
    case "select":
      if (command.choice !== undefined) selectPiece(state, command.choice);
      break;
    case "cell":
      if (command.coord !== undefined) handleCellClick(state, command.coord);
      break;
    case "end":
      endTurn(state);
      break;
    case "action":
      if (command.action !== undefined) chooseAction(state, command.action);
      break;
    case "orientation":
      if (command.value !== undefined) chooseOrientation(state, command.value);
      break;
    case "demolish":
      confirmDemolition(state);
      break;
    case "cancel":
      cancelPending(state);
      break;
    case "fire-at":
      if (command.coord !== undefined) {
        chooseAction(state, "fire");
        handleCellClick(state, command.coord);
      }
      break;
    default:
      return;
  }
  flushSounds();
  finishIfWon();
  redraw();
  publishTurnIfHost();
}

/** 客人把即时制操作发给房主；等下一份快照回来再解锁 */
function sendInstantCommand(command: InstantCommand): void {
  if (!onlineGuest() || onlineSession === null || onlineAwaiting) return;
  onlineAwaiting = true;
  onlineSession.sendInstantCommand(command);
}

/** 房主执行客人发来的即时制命令 */
function applyOnlineInstantCommand(command: InstantCommand): void {
  const current = instant;
  if (!onlineHost() || current === null || current.winner !== null) return;
  const guest = onlineGuestSide;
  let result: ActionResult | null = null;
  switch (command.type) {
    case "place":
      result = placeAt(current, guest, command.choice, command.coord, command.orientation, command.facing);
      break;
    case "fire":
      result = fire(current, guest, command.from, command.target);
      break;
    case "move":
      result = moveAlongRail(current, guest, command.from, command.target);
      break;
    case "demolish":
      result = demolish(current, guest, command.from, command.target);
      break;
    case "turn":
      result = turnArtillery(current, guest, command.coord);
      break;
    case "upgrade":
      result = upgrade(current, guest, command.coord);
      break;
    case "bomb":
      result = bomb(current, guest, command.coord);
      break;
    case "expand":
      result = expandFortress(current, guest, command.coord);
      break;
    case "turn-gas":
      result = turnGas(current, guest, command.coord, command.facing);
      break;
    case "pause":
      setPaused(current, !current.paused);
      audio.playPauseNote();
      if (!current.paused) flushInstantSounds();
      redraw();
      publishInstantNow();
      return;
    case "speed": {
      const next = Math.min(2, Math.max(0, current.tier + command.delta)) as 0 | 1 | 2;
      if (next !== current.tier) setInstantTier(current, next);
      redraw();
      publishInstantNow();
      return;
    }
    default:
      return;
  }
  finishInstantAction(result);
  publishInstantNow();
}

/** 房主同意悔棋：回退一步并广播 */
function performOnlineUndo(): void {
  if (!onlineHost() || match.mode !== "turn") return;
  const ok = undo(state);
  if (ok) {
    state.message = "悔棋成功（对手同意）";
    flushSounds();
    finishIfWon();
    redraw();
    publishTurnIfHost();
  }
  onlineUndoPending = false;
}

/** 任意一方点悔棋：先征求对方同意 */
function requestOnlineUndo(): void {
  if (onlineSession === null) return;
  onlineUndoPending = true;
  onlineSession.requestUndo();
  noticeOnline("已请求悔棋，等待对方同意…");
}

async function handleOnlineEvent(event: OnlineEvent): Promise<void> {
  if (onlineSession === null) return;
  switch (event.type) {
    case "state":
      if (onlineGuest() || onlineSpectator()) {
        if (match.mode === "turn") applyOnlineTurnState(event.state as GameState);
        else applyOnlineInstantState(event.state as InstantSnapshot);
      }
      return;
    case "chat":
      chatHandle?.addMessage(event.name, event.text, event.fromSelf);
      return;
    case "pointer":
      noteOnlinePointer(event.side, event.coord);
      return;
    case "command":
      if (match.mode === "turn") applyOnlineTurnCommand(event.command as TurnCommand);
      else applyOnlineInstantCommand(event.command as InstantCommand);
      return;
    case "undo-request": {
      const ok = await openConfirmDialog(event.from + " 请求悔棋，是否同意？");
      if (onlineSession === null) return;
      onlineSession.answerUndo(ok);
      if (!ok) {
        noticeOnline("已拒绝对方的悔棋请求");
        return;
      }
      if (onlineHost()) performOnlineUndo();
      return;
    }
    case "undo-answer":
      if (event.ok) {
        if (onlineHost()) performOnlineUndo();
      } else {
        onlineUndoPending = false;
        noticeOnline("对方拒绝了悔棋请求");
      }
      return;
    case "left":
      leaveOnlineGame(event.reason || "对手离开了对局");
      return;
    case "notice":
      noticeOnline(event.text);
      return;
    case "version":
      noticeOnline("对方版本与你不一致（" + event.peerVersion + "），请更新后再联机");
      window.open(RELEASES_URL, "_blank", "noopener,noreferrer");
      return;
    case "status":
      if (event.status === "reconnecting") noticeOnline("网络连接中断，正在重连…");
      else if (
        event.status === "connected" &&
        (onlineSession.isGuest() || onlineSession.isSpectator()) &&
        onlineAwaiting
      ) {
        noticeOnline("已重新连接，等待房主同步…");
      }
      return;
    default:
      return;
  }
}

/** 进入对局后，按钮/棋盘点击与落子统一用音符盒，音高每次随机；其余动作保留自己的音效 */
// R31：落子与按钮仍用音符盒；毒气/炮兵/要塞恢复各自音效，避免「步兵听起来像毒气」
import { setInstantTier } from "./instant/engine";
const NOTE_EVENTS: ReadonlySet<SoundId> = new Set(["click", "place"]);

/** 把队列里的音效事件播放掉 */
function flushSounds(): void {
  const events = state.events.splice(0, state.events.length);
  for (const event of events) {
    if (NOTE_EVENTS.has(event)) {
      audio.playNote();
      continue;
    }
    audio.play(event);
  }
}

/** 每次改动后重绘：即时制走自己的视图 */
function redraw(): void {
  if (match.mode === "instant" && instantView !== null) {
    instantView.render();
    return;
  }
  view.render(state, match);
}

/** 等一会儿（机器人点一下的时间间隔） */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * 浏览器要求「先有用户手势」才允许出声，所以每次手势都试着解锁，
 * 直到 AudioContext 真正 running（这时起播的配乐才有声音）才把监听摘掉。
 * iPad / iOS Safari 只认 touchend 一类触摸事件，桌面用 pointerdown/click，
 * 键盘走 keydown，四种都挂上，成功后再一起摘掉。
 */
const UNLOCK_EVENTS = ["pointerdown", "touchend", "click", "keydown"] as const;

function unlockAudio(): void {
  audio.unlock();
  // 同一手势里起播配乐，否则自动播放策略会把音乐挡掉
  music.start();
  if (!audio.isRunning()) return;
  for (const name of UNLOCK_EVENTS) window.removeEventListener(name, unlockAudio);
}

for (const name of UNLOCK_EVENTS) window.addEventListener(name, unlockAudio);

/**
 * 开始交互界面的按钮用普通咔哒；进入对局后，按钮与棋盘点击也改用音符盒。
 * 若规则层已经为这一下产生了音符事件，就不再补一次，避免同一次点击双响。
 * 机器人回合（locked）的无效点击不发声。
 */
document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof Element)) return;
  if (match.phase === "draw") {
    if (target.closest("button, [data-ui-sound]")) audio.play("click");
    return;
  }
  if (match.mode === "instant") return;
  if (match.locked) return;
  if (!target.closest("button, .board")) return;
  if (state.events.some((id) => NOTE_EVENTS.has(id))) return;
  audio.playNote();
});

/** 滑块、复选框、载入文件这类不是点击触发的控件也在操作完成时响一声 */
document.addEventListener("change", (event) => {
  if (match.phase !== "draw") return;
  const target = event.target;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.type === "range" || target.type === "checkbox" || target.type === "file") {
    audio.play("click");
  }
});

/** 人类现在能否操作：必须是自己的回合、没被锁、棋局没结束 */
function humanCanAct(): boolean {
  if (match.phase !== "playing" || match.locked || state.winner !== null) return false;
  // 即时制由 instantHandlers 判定，不走回合制的人工输入锁
  if (match.mode !== "turn") return false;
  // 联机客人正在等房主同步时，先锁住输入，避免重复发命令
  if (onlineGuest() && onlineAwaiting) return false;
  return state.currentPlayer === match.humanSide;
}

/** 棋局刚结束时切到结束界面 */
function finishIfWon(): void {
  if (state.winner === null) return;
  match.phase = "over";
  match.locked = true;
  match.botThinking = false;
  match.cursor = null;
}

/** 抽签：随机决定谁先手（先手执红方），然后开局 */
function startMatch(): void {
  runToken += 1;
  lastPlanError = null;
  cancelPrefetch();
  const { thinkMs, boardRows, fog, mode, instantTier } = match;
  if (mode === "instant") {
    startInstantMatch(thinkMs, boardRows, fog, instantTier);
    return;
  }
  stopInstant();
  state = createGame(boardRows);
  usedMechanics.clear();
  const botFirst =
    FORCED_FIRST === "bot" ? true : FORCED_FIRST === "human" ? false : Math.random() < 0.5;
  match = {
    phase: "playing",
    mode: "turn",
    humanSide: botFirst ? "blue" : "red",
    botSide: botFirst ? "red" : "blue",
    locked: false,
    botThinking: false,
    cursor: null,
    thinkMs,
    boardRows,
    fog,
    instantTier,
  };
  mountTurnView();
  redraw();
  if (botFirst) {
    runToken += 1;
    void runBotTurn(runToken);
  }
}

/** 再来一局：回到抽签界面（即时制会先停掉计时器并销毁自己的视图） */
function backToDraw(): void {
  runToken += 1;
  lastPlanError = null;
  cancelPrefetch();
  stopInstant();
  const { thinkMs, boardRows, fog, mode, instantTier } = match;
  state = createGame(boardRows);
  usedMechanics.clear();
  match = {
    phase: "draw",
    mode,
    online: false,
    humanSide: null,
    botSide: null,
    locked: true,
    botThinking: false,
    cursor: null,
    thinkMs,
    boardRows,
    fog,
    instantTier,
  };
  mountTurnView();
  redraw();
}

/** 如果现在轮到机器人，就让机器人开始操作 */
function maybeBotTurn(): void {
  // 联机对局没有机器人，双方都由真人操作
  if (onlineSession !== null) return;
  if (match.mode !== "turn") return;
  if (match.phase !== "playing" || state.winner !== null) return;
  if (state.currentPlayer !== match.botSide) return;
  runToken += 1;
  void runBotTurn(runToken);
}

/**
 * 在后台线程里算一个整回合计划。
 * preview=true 时先在这个副本上结束人类回合，再替机器人算——这就是「人类还没点结束，
 * 机器人已经开始想」的来源；主线程局面完全不受影响。
 */
function runPlanWorker(preview: boolean, thinkMs: number): PlanJob | null {
  if (typeof Worker === "undefined") return null;
  const id = ++planRequestSeq;
  const worker = new Worker(new URL("./ai/botWorker.ts", import.meta.url), { type: "module" });
  let settled = false;
  let resolveOuter: (value: { key: string; moves: BotMove[] } | null) => void = () => {};
  let timer = 0;
  const promise = new Promise<{ key: string; moves: BotMove[] } | null>((resolve) => {
    resolveOuter = resolve;
  });
  const finish = (value: { key: string; moves: BotMove[] } | null): void => {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    worker.terminate();
    resolveOuter(value);
  };
  worker.onmessage = (event: MessageEvent<{ key?: string; moves?: BotMove[]; stats?: SearchStats; error?: string }>) => {
    const data = event.data;
    if (!data || typeof data.key !== "string" || !Array.isArray(data.moves)) {
      finish(null);
      return;
    }
    if (data.stats) Object.assign(searchStats, data.stats);
    if (data.error) lastPlanError = data.error;
    finish({ key: data.key, moves: data.moves });
  };
  worker.onerror = () => finish(null);
  timer = window.setTimeout(() => finish(null), thinkMs + 1500);
  worker.postMessage({
    id,
    state,
    used: [...usedMechanics],
    thinkMs,
    seed: Math.floor(Math.random() * 4294967296),
    preview,
  });
  return {
    promise,
    cancel: () => finish(null),
  };
}

/** 当前局面是否适合「假设结束回合」来做后台预计算（有未完成的点选时先不猜） */
function canPreviewNextTurn(): boolean {
  return (
    state.placingAt === null &&
    state.turning === null &&
    state.aiming === null &&
    state.moving === null &&
    state.demolish === null &&
    state.selectedPiece === null
  );
}

/** 人类每走一步就安排一次后台预计算；连续操作会取消上一份，只保留最新局面 */
function schedulePrefetch(): void {
  // 联机对局没有机器人可算
  if (onlineSession !== null) return;
  if (match.mode !== "turn" || match.phase !== "playing" || match.locked) return;
  if (state.winner !== null || state.currentPlayer !== match.humanSide) return;
  if (!canPreviewNextTurn()) return;
  window.clearTimeout(prefetchTimer);
  prefetchTimer = window.setTimeout(() => {
    if (match.mode !== "turn" || match.phase !== "playing" || match.locked) return;
    if (state.winner !== null || state.currentPlayer !== match.humanSide) return;
    if (!canPreviewNextTurn()) return;
    const job = runPlanWorker(true, match.thinkMs);
    if (!job) return;
    prefetchJob?.cancel();
    const seq = ++prefetchSeq;
    prefetchJob = job;
    void job.promise.then((result) => {
      if (seq !== prefetchSeq) return;
      prefetchJob = null;
      if (result) cachedPlan = result;
    });
  }, 80);
}

/** 换局、悔棋、导入时丢掉不再有效的预计算结果 */
function cancelPrefetch(): void {
  prefetchSeq += 1;
  prefetchJob?.cancel();
  prefetchJob = null;
  cachedPlan = null;
  window.clearTimeout(prefetchTimer);
}

/**
 * 轮到机器人时取计划：优先用人类回合里算好的；局面指纹对不上就重新算。
 * 先把「思考中」画面刷出去，再等 Worker，界面不会被同步搜索卡住。
 */
async function obtainBotPlan(): Promise<BotMove[]> {
  const key = positionKey(state);
  if (cachedPlan !== null && cachedPlan.key === key) {
    const moves = cachedPlan.moves;
    cachedPlan = null;
    return moves;
  }
  if (prefetchJob !== null) {
    const job = prefetchJob;
    prefetchJob = null;
    const result = await job.promise;
    if (result !== null && result.key === key) return result.moves;
  }
  await delay(0);
  const job = runPlanWorker(false, match.thinkMs);
  if (job !== null) {
    const result = await job.promise;
    if (result !== null) return result.moves;
  }
  // 浏览器不支持 Worker 或线程失败时，退回主线程同步搜索
  return chooseBotTurnPlan(state, usedMechanics, match.thinkMs, Math.random);
}

/** 执行机器人的一次点击（直接调引擎，和人类点按钮走同一条路） */
function executeBotClick(click: BotClick): void {
  switch (click.kind) {
    case "palette":
      selectPiece(state, click.choice);
      break;
    case "cell":
      handleCellClick(state, click.coord, true);
      break;
    case "action":
      chooseAction(state, click.option);
      break;
    case "orientation":
      chooseOrientation(state, click.value);
      break;
    case "demolishConfirm":
      confirmDemolition(state);
      break;
    case "endTurn":
      endTurn(state);
      break;
  }
}

/** 点击对应的红点位置（棋盘格子 / 侧栏按钮） */
function cursorFor(click: BotClick): BotCursor {
  switch (click.kind) {
    case "cell":
      return { kind: "cell", coord: click.coord };
    case "palette":
      return { kind: "element", selector: '[data-choice="' + click.choice + '"]' };
    case "action":
      return { kind: "element", selector: '[data-action="' + click.option + '"]' };
    case "orientation":
      return { kind: "element", selector: '[data-orientation="' + click.value + '"]' };
    case "demolishConfirm":
      return { kind: "element", selector: '[data-action="demolishConfirm"]' };
    case "endTurn":
      return { kind: "element", selector: ".end-turn" };
  }
}

/**
 * 机器人走完自己的整个回合：不断做决策 → 红点移过去 → 停一下 → 点击，
 * 直到把回合交还给人类或分出胜负。
 */
async function runBotTurn(token: number): Promise<void> {
  if (match.mode !== "turn" || match.phase !== "playing" || state.winner !== null) return;
  match.locked = true;
  match.botThinking = true;
  redraw();
  let steps = 0;
  // 一回合只思考一次：整回合计划算好后依次执行；局面意外偏离时再重新规划
  let queue: BotMove[] = [];
  while (token === runToken && state.winner === null && state.currentPlayer === match.botSide) {
    steps += 1;
    if (steps > 80) break;
    if (queue.length === 0) {
      // 先让「思考中」的画面刷出来，再开始占用主线程
      await delay(0);
      if (token !== runToken) return;
      queue = await obtainBotPlan();
      if (token !== runToken) return;
      if (queue.length === 0) queue = [{ kind: "endTurn" }];
    }
    const move = queue.shift()!;
    const mechanic = mechanicOf(move);
    if (mechanic !== null) usedMechanics.add(mechanic);
    for (const click of clicksForMove(move)) {
      if (token !== runToken || state.winner !== null) break;
      match.cursor = cursorFor(click);
      redraw();
      if (BOT_CLICK_DELAY > 0) await delay(BOT_CLICK_DELAY);
      if (token !== runToken) return;
      executeBotClick(click);
      flushSounds();
      redraw();
    }
  }
  if (token !== runToken) return;
  match.cursor = null;
  match.locked = false;
  match.botThinking = false;
  if (state.winner !== null) {
    match.phase = "over";
    match.locked = true;
  }
  redraw();
}

/** 导出文件的版本信息（对局状态直接存 GameState 的 JSON） */
interface ProgressFile {
  format?: string;
  version?: number;
  mode?: string;
  thinkMs?: number;
  fog?: boolean;
  humanSide?: string | null;
  boardRows?: number;
  state?: GameState;
}

/** 把当前对局下载成 JSON 文件 */
function exportProgress(): void {
  const payload: ProgressFile = {
    format: "bocchi-progress",
    version: 1,
    mode: match.mode,
    thinkMs: match.thinkMs,
    fog: match.fog,
    humanSide: match.humanSide,
    boardRows: state.board.length,
    state,
  };
  const blob = new Blob([JSON.stringify(payload)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  link.href = url;
  link.download = "bocchi-progress-" + stamp + ".json";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  state.message = "进度已导出";
  redraw();
}

/** 从导出的 JSON 恢复对局；即时制与旧版存档直接拒绝，坏文件只提示 */
async function importProgress(file: File): Promise<void> {
  try {
    const parsed = JSON.parse(await file.text()) as ProgressFile;
    const saved = parsed.state;
    if (!saved || !Array.isArray(saved.board) || saved.board.length < 5) {
      throw new Error("文件里没有有效的对局");
    }
    // R28：本地双人已删除，即时制是实时对局，旧存档不带即时制字段，一律不载入
    if (parsed.mode !== "turn") throw new Error("旧版或即时制存档不能载入");
    cancelPrefetch();
    configureBoard(saved.board.length);
    state = saved;
    normalizeBarrierOwners(state);
    state.events = [];
    state.buildNotice = null;
    lastPlanError = null;
    state.turnedArtillery ??= [];
    state.outOfSupplyArtillery ??= [];
    state.resupplyLockedArtillery ??= [];
    state.history ??= [];
    state.events ??= [];
    state.historyTurnStart = Math.min(
      state.historyTurnStart ?? state.history.length,
      state.history.length,
    );
    state.turnNumber ??= 1;
    state.boardRows = state.board.length;
    usedMechanics.clear();

    const savedSide = parsed.humanSide;
    const humanSide: Player = savedSide === "red" || savedSide === "blue" ? savedSide : "blue";
    match = {
      phase: state.winner !== null ? "over" : "playing",
      mode: "turn",
      humanSide,
      botSide: humanSide === "red" ? "blue" : "red",
      locked: state.winner !== null,
      botThinking: false,
      cursor: null,
      thinkMs: Math.max(1000, Math.min(5000, Math.round(parsed.thinkMs ?? 1000))),
      boardRows: state.board.length,
      fog: Boolean(parsed.fog),
      instantTier: match.instantTier,
    };
    state.message = "已载入进度";
    mountTurnView();
    redraw();
    maybeBotTurn();
  } catch (error) {
    audio.play("invalid");
    state.message = "载入失败：" + (error instanceof Error ? error.message : "文件格式不对");
    redraw();
  }
}

const turnHandlers: GameHandlers = {
  onSelectPalette(choice) {
    if (tutorialActive || onlineSpectator() || !humanCanAct()) return;
    if (onlineGuest()) {
      onlineAwaiting = true;
      onlineSession?.sendTurnCommand({ type: "select", choice });
      return;
    }
    selectPiece(state, choice);
    flushSounds();
    redraw();
    publishTurnIfHost();
  },
  onHoverCell(coord) {
    if (onlineSession !== null && !onlineSpectator()) sendOnlinePointer(coord);
  },
  onCellClick(coord) {
    if (tutorialActive) {
      tutorialCellClick(coord);
      return;
    }
    if (onlineSpectator() || !humanCanAct()) return;
    if (onlineGuest()) {
      // 客人的点击先转成命令；炮兵火力区内点击直接表示开炮
      let command: TurnCommand = { type: "cell", coord };
      if (state.menu !== null && state.menu.options.includes("fire")) {
        const piece = getCell(state.board, state.menu.coord.row, state.menu.coord.col).piece;
        if (piece !== null && piece.type === "artillery" && piece.owner === state.currentPlayer) {
          const targets = artilleryTargets(state.board, state.menu.coord, piece.orientation, undefined, piece.owner);
          if (targets.some((cell) => cell.row === coord.row && cell.col === coord.col)) {
            command = { type: "fire-at", coord };
          }
        }
      }
      onlineAwaiting = true;
      onlineSession?.sendTurnCommand(command);
      return;
    }
    // R34：选中己方炮兵后，直接点它火力区内的格子即开炮
    if (state.menu !== null && state.menu.options.includes("fire")) {
      const piece = getCell(state.board, state.menu.coord.row, state.menu.coord.col).piece;
      if (piece !== null && piece.type === "artillery" && piece.owner === state.currentPlayer) {
        const targets = artilleryTargets(state.board, state.menu.coord, piece.orientation, undefined, piece.owner);
        if (targets.some((cell) => cell.row === coord.row && cell.col === coord.col)) {
          chooseAction(state, "fire");
        }
      }
    }
    handleCellClick(state, coord);
    flushSounds();
    finishIfWon();
    redraw();
    publishTurnIfHost();
    schedulePrefetch();
  },
  onEndTurn() {
    if (tutorialActive || onlineSpectator() || !humanCanAct()) return;
    if (onlineGuest()) {
      onlineAwaiting = true;
      onlineSession?.sendTurnCommand({ type: "end" });
      return;
    }
    endTurn(state);
    flushSounds();
    finishIfWon();
    redraw();
    publishTurnIfHost();
    maybeBotTurn();
  },
  onUndo() {
    if (tutorialActive || onlineSpectator() || !humanCanAct()) return;
    // 联机悔棋要对方同意，任何一方都不能直接回退
    if (onlineSession !== null) {
      requestOnlineUndo();
      return;
    }
    const ok = undo(state);
    if (ok && match.mode === "turn") state.message = "悔棋成功（机器人同意）";
    flushSounds();
    redraw();
    if (ok) {
      cancelPrefetch();
      schedulePrefetch();
    }
  },
  onAction(kind) {
    if (tutorialActive || onlineSpectator() || !humanCanAct()) return;
    if (onlineGuest()) {
      onlineAwaiting = true;
      onlineSession?.sendTurnCommand({ type: "action", action: kind });
      return;
    }
    chooseAction(state, kind);
    flushSounds();
    finishIfWon();
    redraw();
    publishTurnIfHost();
    schedulePrefetch();
  },
  onOrientation(value) {
    if (tutorialActive || onlineSpectator() || !humanCanAct()) return;
    if (onlineGuest()) {
      onlineAwaiting = true;
      onlineSession?.sendTurnCommand({ type: "orientation", value });
      return;
    }
    chooseOrientation(state, value);
    flushSounds();
    finishIfWon();
    redraw();
    publishTurnIfHost();
    schedulePrefetch();
  },
  onDemolishConfirm() {
    if (tutorialActive || onlineSpectator() || !humanCanAct()) return;
    if (onlineGuest()) {
      onlineAwaiting = true;
      onlineSession?.sendTurnCommand({ type: "demolish" });
      return;
    }
    confirmDemolition(state);
    flushSounds();
    finishIfWon();
    redraw();
    publishTurnIfHost();
    schedulePrefetch();
  },
  onCancel() {
    if (tutorialActive || onlineSpectator() || !humanCanAct()) return;
    if (onlineGuest()) {
      onlineAwaiting = true;
      onlineSession?.sendTurnCommand({ type: "cancel" });
      return;
    }
    cancelPending(state);
    flushSounds();
    redraw();
    publishTurnIfHost();
  },
  onDraw() {
    showLoader("正在布置棋盘");
    startMatch();
    hideLoader(650);
  },
  onHome() {
    window.location.assign(new URL("launcher.html", window.location.href).href);
  },
  async onRestart() {
    audio.playNote();
    if (tutorialActive) {
      tutorialActive = false;
      clearTutorialTip();
      backToDraw();
      redraw();
      return;
    }
    const ok = await openConfirmDialog("确定要退出对局吗？当前进度会丢失。");
    if (!ok) return;
    if (onlineSession !== null) leaveOnlineGame("已离开联机对局");
    else backToDraw();
  },
  onThinkChange(ms) {
    if (match.phase !== "draw") return;
    match.thinkMs = Math.max(1000, Math.min(5000, Math.round(ms)));
  },
  onBoardRowsChange(rows) {
    if (match.phase !== "draw") return;
    const value = Math.max(5, Math.min(20, Math.round(rows)));
    match.boardRows = value;
    state = createGame(value);
  },
  onFogChange(enabled) {
    if (match.phase !== "draw") return;
    match.fog = enabled;
    redraw();
  },
  onExport() {
    exportProgress();
  },
  onImport(file) {
    void importProgress(file);
  },
  onModeChange(mode) {
    if (match.phase !== "draw") return;
    match.mode = mode;
    redraw();
  },
  onInstantTierChange(tier) {
    if (match.phase !== "draw") return;
    match.instantTier = tier;
    redraw();
  },
};

/** 回合制视图：即时制会清空 #app，回到抽签时重新挂载 */
function mountTurnView(): void {
  view?.destroy?.();
  view = mountGame3D(app!, turnHandlers);
}

/** 把即时制引擎里排队的音效放掉（和回合制共用 NOTE_EVENTS） */
function flushInstantSounds(): void {
  if (instant === null) return;
  const events = instant.events.splice(0, instant.events.length);
  for (const event of events) {
    if (NOTE_EVENTS.has(event)) {
      audio.playNote();
      continue;
    }
    audio.play(event);
  }
}

/** 即时制操作结束后的统一反馈：暂停中也立刻出声，建造成功后保持连续建造模式 */
function finishInstantAction(result: ActionResult | null): void {
  const current = instant;
  if (current === null) return;
  if (result !== null && result.ok) {
    flushInstantSounds();
    if (current.winner !== null) {
      match.phase = "over";
      match.locked = true;
    }
    if (current.mode === "place" && current.placeChoice !== null) {
      // 连续建造：数量到上限才退出放置模式，否则可以继续点空格
      if (unitLimitReached(current, current.humanSide, current.placeChoice, true)) {
        current.mode = "idle";
        current.placeChoice = null;
        current.pendingPlace = null;
        current.messageOwner = current.humanSide;
        current.message = "这种棋子的数量已达上限，已退出建造";
      }
    } else {
      current.mode = "idle";
    }
  } else if (result !== null) {
    audio.play("invalid");
    current.messageOwner = current.humanSide;
    current.message = result.reason ?? "现在不能这样做";
    // 点下去才发现点数不够或到上限：退出已经无效的建造模式，避免继续误点
    if (
      current.mode === "place" &&
      current.placeChoice !== null &&
      (current.message.includes("行动点不够") || current.message.includes("数量已达上限"))
    ) {
      current.mode = "idle";
      current.placeChoice = null;
      current.pendingPlace = null;
    }
  }
  redraw();
  publishInstantNow();
}

const instantHandlers: InstantHandlers = {
  onPalette(choice) {
    if (onlineSpectator()) return;
    const current = instant;
    if (current === null || current.winner !== null) return;
    if (current.mode === "place" && current.placeChoice === choice) {
      current.mode = "idle";
      current.placeChoice = null;
      current.pendingPlace = null;
      current.message = "";
      current.messageOwner = null;
      audio.playNote();
      redraw();
      return;
    }
    current.messageOwner = current.humanSide;
    if (unitLimitReached(current, current.humanSide, choice, true)) {
      current.message = "这种棋子的数量已达上限";
      audio.play("invalid");
      redraw();
      return;
    }
    const cost = BUILD_COST[choice];
    if (current.ap + 1e-9 < cost) {
      current.message = "行动点不够（需要 " + cost + " 点，现在 " + current.ap.toFixed(1) + " 点）";
      audio.play("invalid");
      redraw();
      return;
    }
    current.selected = null;
    current.mode = "place";
    current.placeChoice = choice;
    current.pendingPlace = null;
    audio.playNote();
    redraw();
  },
  onCellClick(coord) {
    if (onlineSpectator()) return;
    const current = instant;
    if (current === null || current.winner !== null) return;
    let result: ActionResult | null = null;
    const sameSelected =
      current.selected !== null && current.selected.row === coord.row && current.selected.col === coord.col;
    if (sameSelected && current.mode !== "idle" && current.pendingPlace === null) {
      current.mode = "idle";
      current.placeChoice = null;
      audio.playNote();
      redraw();
      return;
    }
    if (current.mode === "place" && current.placeChoice !== null) {
      const choice = current.placeChoice;
      if (choice === "artillery" || choice === "poison") {
        if (current.pendingPlace !== null && current.pendingPlace.row === coord.row && current.pendingPlace.col === coord.col) {
          current.pendingPlace = null;
          audio.playNote();
          redraw();
          return;
        }
        const legal = placeableCells(current, current.humanSide, choice).some(
          (cell) => cell.row === coord.row && cell.col === coord.col,
        );
        if (current.ap + 1e-9 < BUILD_COST[choice] || !legal) {
          current.messageOwner = current.humanSide;
          current.message = current.ap + 1e-9 < BUILD_COST[choice] ? "行动点不够" : "这里不能放置";
          audio.play("invalid");
          redraw();
          return;
        }
        current.selected = null;
        current.pendingPlace = coord;
        audio.playNote();
        redraw();
        return;
      }
      if (onlineGuest()) {
        sendInstantCommand({
          type: "place",
          choice,
          coord,
          orientation: current.orientation,
          facing: current.facing,
        });
        current.mode = "idle";
        current.placeChoice = null;
        current.pendingPlace = null;
        redraw();
        return;
      }
      result = placeAt(current, current.humanSide, choice, coord, current.orientation, current.facing);
    } else if (current.mode === "fire" && current.selected !== null) {
      if (onlineGuest()) {
        sendInstantCommand({ type: "fire", from: current.selected, target: coord });
        current.mode = "idle";
        redraw();
        return;
      }
      result = fire(current, current.humanSide, current.selected, coord);
    } else if (current.mode === "move" && current.selected !== null) {
      if (onlineGuest()) {
        sendInstantCommand({ type: "move", from: current.selected, target: coord });
        current.mode = "idle";
        redraw();
        return;
      }
      result = moveAlongRail(current, current.humanSide, current.selected, coord);
    } else if (current.mode === "demolish" && current.selected !== null) {
      if (onlineGuest()) {
        sendInstantCommand({ type: "demolish", from: current.selected, target: coord });
        current.mode = "idle";
        redraw();
        return;
      }
      result = demolish(current, current.humanSide, current.selected, coord);
    } else {
      // R34：已选中己方就绪炮兵时，直接点火力区内的格子开炮
      const selectedCoord = current.selected;
      if (selectedCoord !== null && current.mode === "idle") {
        const selectedPiece = pieceAt(current, selectedCoord);
        if (
          selectedPiece !== null &&
          selectedPiece.type === "artillery" &&
          selectedPiece.owner === current.humanSide &&
          fireTargets(current, selectedCoord).some((cell) => cell.row === coord.row && cell.col === coord.col)
        ) {
          if (onlineGuest()) {
            sendInstantCommand({ type: "fire", from: selectedCoord, target: coord });
            current.mode = "idle";
            redraw();
            return;
          }
          finishInstantAction(fire(current, current.humanSide, selectedCoord, coord));
          return;
        }
      }
      const piece = pieceAt(current, coord);
      if (piece !== null && piece.owner === current.humanSide) {
        const same =
          current.selected !== null &&
          current.selected.row === coord.row &&
          current.selected.col === coord.col;
        if (same) {
          current.selected = null;
          current.mode = "idle";
          current.placeChoice = null;
        } else {
          current.selected = coord;
          current.mode = "idle";
        }
        audio.playNote();
      } else {
        audio.play("invalid");
      }
      redraw();
      return;
    }
    finishInstantAction(result);
  },
  onAction(action: InstantAction) {
    if (onlineSpectator()) return;
    const current = instant;
    if (current === null || current.winner !== null) return;
    if (action === "cancel") {
      current.selected = null;
      current.mode = "idle";
      current.placeChoice = null;
      current.pendingPlace = null;
      audio.playNote();
      redraw();
      return;
    }
    if (action === "fire" || action === "move" || action === "demolish") {
      if (current.selected === null) {
        audio.play("invalid");
        return;
      }
      current.mode = action;
      audio.playNote();
      redraw();
      return;
    }
    if (current.selected === null) {
      audio.play("invalid");
      return;
    }
    const coord = current.selected;
    if (onlineGuest()) {
      if (action === "turn") sendInstantCommand({ type: "turn", coord });
      else if (action === "upgrade") sendInstantCommand({ type: "upgrade", coord });
      else if (action === "bomb") sendInstantCommand({ type: "bomb", coord });
      else if (action === "expand") sendInstantCommand({ type: "expand", coord });
      redraw();
      return;
    }
    let result: ActionResult | null = null;
    if (action === "turn") result = turnArtillery(current, current.humanSide, coord);
    else if (action === "upgrade") result = upgrade(current, current.humanSide, coord);
    else if (action === "bomb") result = bomb(current, current.humanSide, coord);
    else if (action === "expand") result = expandFortress(current, current.humanSide, coord);
    finishInstantAction(result);
  },
  onOrientation(value) {
    if (onlineSpectator()) return;
    const current = instant;
    if (current === null) return;
    if (current.mode === "place" && current.pendingPlace !== null && current.placeChoice !== null) {
      const coord = current.pendingPlace;
      const choice = current.placeChoice;
      if (choice === "artillery" && (value === "horizontal" || value === "vertical")) {
        current.orientation = value;
      } else if (choice === "poison" && value !== "horizontal" && value !== "vertical") {
        current.facing = value;
      } else {
        return;
      }
      current.pendingPlace = null;
      if (onlineGuest()) {
        const orientation = current.orientation;
        const facing = current.facing;
        if (choice === "artillery" && (value === "horizontal" || value === "vertical")) {
          sendInstantCommand({ type: "place", choice, coord, orientation: value, facing });
        } else if (choice === "poison" && value !== "horizontal" && value !== "vertical") {
          sendInstantCommand({ type: "place", choice, coord, orientation, facing: value });
        }
        current.mode = "idle";
        current.placeChoice = null;
        redraw();
        return;
      }
      const result = placeAt(current, current.humanSide, choice, coord, current.orientation, current.facing);
      finishInstantAction(result);
      return;
    }
    if (value === "horizontal" || value === "vertical") current.orientation = value;
    else current.facing = value;
    audio.playNote();
    redraw();
  },
  onGasTurn(facing) {
    if (onlineSpectator()) return;
    const current = instant;
    if (current === null || current.selected === null) return;
    if (onlineGuest()) {
      sendInstantCommand({ type: "turn-gas", coord: current.selected, facing });
      redraw();
      return;
    }
    finishInstantAction(turnGas(current, current.humanSide, current.selected, facing));
  },
  onPause() {
    if (onlineSpectator()) return;
    const current = instant;
    if (current === null) return;
    if (onlineGuest()) {
      sendInstantCommand({ type: "pause" });
      return;
    }
    setPaused(current, !current.paused);
    audio.playPauseNote();
    // 取消暂停：引擎会按入队顺序执行，音效在这里一起发出
    if (!current.paused) flushInstantSounds();
    redraw();
    publishInstantNow();
  },
  // R31：时间流逝控制器——减速 / 加速切换行动点档位
  onSpeed(delta) {
    if (onlineSpectator()) return;
    const current = instant;
    if (current === null) return;
    if (onlineGuest()) {
      sendInstantCommand({ type: "speed", delta });
      return;
    }
    const next = Math.min(2, Math.max(0, current.tier + delta)) as 0 | 1 | 2;
    if (next === current.tier) return;
    setInstantTier(current, next);
    audio.playNote();
    redraw();
    publishInstantNow();
  },
  async onRestart() {
    audio.playNote();
    if (tutorialActive) {
      tutorialActive = false;
      clearTutorialTip();
      backToDraw();
      redraw();
      return;
    }
    const ok = await openConfirmDialog("确定要退出对局吗？当前进度会丢失。");
    if (!ok) return;
    if (onlineSession !== null) leaveOnlineGame("已离开联机对局");
    else backToDraw();
  },
};

/** 即时制主循环：推进时间、跑机器人、统一播放音效、重绘 */
function instantLoop(): void {
  const current = instant;
  if (current === null || instantView === null) return;
  const now = performance.now();
  const delta = Math.min(250, Math.max(0, now - instantLastAt));
  instantLastAt = now;
  if (onlineHost()) {
    // 房主权威推进时间，并把快照按约 4Hz 广播给客人
    tick(current, delta);
    flushInstantSounds();
    if (now - instantPublishAt >= 250) publishInstantNow();
  } else if (onlineGuest()) {
    // 客人不推进引擎，只按房主快照重绘
  } else {
    tick(current, delta);
    stepInstantBot(current);
    flushInstantSounds();
  }
  if (current.winner !== null && match.phase === "playing") {
    match.phase = "over";
    match.locked = true;
  }
  instantView.render();
}

/** 开始即时制：抽签决定执方；双方各有独立行动点池 */
function startInstantMatch(
  thinkMs: number,
  boardRows: number,
  fog: boolean,
  instantTier: 0 | 1 | 2,
): void {
  runToken += 1;
  lastPlanError = null;
  cancelPrefetch();
  stopInstant();
  const botFirst =
    FORCED_FIRST === "bot" ? true : FORCED_FIRST === "human" ? false : Math.random() < 0.5;
  const humanSide: Player = botFirst ? "blue" : "red";
  const botSide: Player = botFirst ? "red" : "blue";
  match = {
    phase: "playing",
    mode: "instant",
    humanSide,
    botSide,
    locked: true,
    botThinking: false,
    cursor: null,
    thinkMs,
    boardRows,
    fog,
    instantTier,
  };
  instant = createInstantState(boardRows, humanSide, instantTier, fog);
  instant.botNext = 0;
  instant.message = "";
  instant.messageOwner = null;
  instantView = mountInstant3D(app!, instant, instantHandlers);
  instantLastAt = performance.now();
  instantTimer = window.setInterval(instantLoop, 100);
  redraw();
}

/** 停掉即时制计时器并销毁视图（切回抽签 / 重开时调用） */
function stopInstant(): void {
  if (instantTimer !== 0) window.clearInterval(instantTimer);
  instantTimer = 0;
  instantView?.destroy();
  instantView = null;
  instant = null;
}

// 空格暂停 / 继续（只在即时制对局中生效）
window.addEventListener("keydown", (event) => {
  if (event.code !== "Space") return;
  if (match.mode !== "instant" || match.phase !== "playing") return;
  event.preventDefault();
  instantHandlers.onPause();
});

/**
 * 教学模式：10×16、无迷雾、玩家执红。每一步只开放一个高亮格，
 * 对手（蓝方）的应手也写成固定脚本，保证新手看到的局面永远一致。
 */
interface TutorialStep {
  title: string;
  text: string;
  /** 需要玩家点的格子；为 null 时用「继续」按钮推进 */
  target: { row: number; col: number } | null;
  /** 点击后要执行的固定棋步 */
  run?: () => void;
}

let tutorialActive = false;
let tutorialIndex = 0;
let tutorialTip: HTMLElement | null = null;
let tutorialBusy = false;

const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: "建造第一个步兵",
    text: "棋盘左边的大本营是你的家。步兵周围的浅色格子处于补给范围，可以在这里建造。点击高亮格。",
    target: { row: 2, col: 2 },
    run: () => {
      selectPiece(state, "infantry");
      handleCellClick(state, { row: 2, col: 2 });
    },
  },
  {
    title: "一个回合一个动作",
    text: "刚才的建造已经用掉了这一回合。点「继续」结束回合，让对手也走一步。",
    target: null,
    run: () => {
      endTurn(state);
      window.setTimeout(() => {
        // 蓝方的固定应手：在自家大本营旁建一个步兵
        selectPiece(state, "infantry");
        handleCellClick(state, { row: 8, col: 15 });
        flushSounds();
        redraw();
        window.setTimeout(() => {
          endTurn(state);
          flushSounds();
          redraw();
          advanceTutorial();
        }, 900);
      }, 700);
    },
  },
  {
    title: "铺一段铁路",
    text: "铁路能从己方步兵或已有铁路延伸出去，补给也会沿着铁路走。点击高亮格铺一段铁路。",
    target: { row: 2, col: 3 },
    run: () => {
      selectPiece(state, "railway");
      handleCellClick(state, { row: 2, col: 3 });
    },
  },
  {
    title: "铁路让补给延伸",
    text: "铁路铺好后，补给线会沿着铁路向前推进。点「继续」结束回合。",
    target: null,
    run: () => {
      endTurn(state);
      window.setTimeout(() => {
        selectPiece(state, "railway");
        handleCellClick(state, { row: 8, col: 14 });
        flushSounds();
        redraw();
        window.setTimeout(() => {
          endTurn(state);
          flushSounds();
          redraw();
          advanceTutorial();
        }, 900);
      }, 700);
    },
  },
  {
    title: "建造一门炮兵",
    text: "炮兵能隔着障碍打三格宽的火力区，是破防的主力。点击高亮格建造炮兵。",
    target: { row: 3, col: 2 },
    run: () => {
      selectPiece(state, "artillery");
      handleCellClick(state, { row: 3, col: 2 });
      // 炮兵落位要先定炮口；教学固定朝右，免得卡在朝向步骤
      chooseOrientation(state, "horizontal");
    },
  },
  {
    title: "查看火力区",
    text: "选中炮兵后，红色斜线就是它的火力区。开炮不占本回合行动，所以可以先开炮再落子。",
    target: { row: 3, col: 2 },
    run: () => {
      // 这里不是建造，而是点选已经落位的炮兵
      selectPiece(state, null);
      handleCellClick(state, { row: 3, col: 2 });
    },
  },
  {
    title: "教学完成",
    text: "你已经学会建造、回合、铁路、补给与炮兵。剩下的兵种和胜负条件可以在对局里慢慢摸索。",
    target: null,
  },
];

function clearTutorialTip(): void {
  tutorialTip?.remove();
  tutorialTip = null;
}

function paintTutorialTarget(step: TutorialStep): void {
  if (step.target === null) return;
  const cell = app!.querySelector<HTMLElement>(
    '.cell[data-row="' + step.target.row + '"][data-col="' + step.target.col + '"]',
  );
  cell?.classList.add("tutorial-target");
}

function renderTutorialStep(): void {
  clearTutorialTip();
  const step = TUTORIAL_STEPS[tutorialIndex];
  if (step === undefined) {
    finishTutorial();
    return;
  }
  const box = document.createElement("section");
  box.className = "tutorial-tip";
  const head = document.createElement("div");
  head.className = "tutorial-tip-head";
  const stepLabel = document.createElement("span");
  stepLabel.className = "tutorial-tip-step";
  stepLabel.textContent = "教学模式 · " + (tutorialIndex + 1) + " / " + TUTORIAL_STEPS.length;
  const title = document.createElement("h3");
  title.className = "tutorial-tip-title";
  title.textContent = step.title;
  head.append(stepLabel, title);
  const text = document.createElement("p");
  text.className = "tutorial-tip-text";
  text.textContent = step.text;
  box.append(head, text);
  if (step.target === null) {
    const next = document.createElement("button");
    next.className = "action-button primary tutorial-next";
    next.textContent = "继续";
    next.dataset.action = "tutorial-next";
    next.addEventListener("click", () => runTutorialStep());
    box.append(next);
  } else {
    const hint = document.createElement("p");
    hint.className = "tutorial-tip-hint";
    hint.textContent = "点击棋盘上闪动的格子";
    box.append(hint);
  }
  document.body.append(box);
  tutorialTip = box;
  paintTutorialTarget(step);
}

function runTutorialStep(): void {
  if (!tutorialActive || tutorialBusy) return;
  const step = TUTORIAL_STEPS[tutorialIndex];
  if (step === undefined || step.target !== null) return;
  if (tutorialIndex === TUTORIAL_STEPS.length - 1) {
    finishTutorial();
    return;
  }
  tutorialBusy = true;
  clearTutorialTip();
  step.run?.();
  flushSounds();
  redraw();
  if (step.run === undefined) {
    tutorialBusy = false;
    advanceTutorial();
    return;
  }
  // run 里的对手应手结束后会自己调用 advanceTutorial 解锁
  window.setTimeout(() => {
    tutorialBusy = false;
  }, 2400);
}

function advanceTutorial(): void {
  tutorialBusy = false;
  tutorialIndex += 1;
  renderTutorialStep();
}

/** 教学模式下点棋盘：只认当前高亮格，其余点击一律忽略 */
function tutorialCellClick(coord: { row: number; col: number }): void {
  if (!tutorialActive || tutorialBusy) return;
  const step = TUTORIAL_STEPS[tutorialIndex];
  if (step === undefined || step.target === null) return;
  if (coord.row !== step.target.row || coord.col !== step.target.col) return;
  tutorialBusy = true;
  clearTutorialTip();
  step.run?.();
  flushSounds();
  finishIfWon();
  redraw();
  window.setTimeout(() => {
    tutorialBusy = false;
    advanceTutorial();
  }, 650);
}

function finishTutorial(): void {
  tutorialActive = false;
  tutorialBusy = false;
  clearTutorialTip();
  const overlay = document.createElement("div");
  overlay.className = "tutorial-done";
  const card = document.createElement("div");
  card.className = "tutorial-done-card";
  const title = document.createElement("h2");
  title.textContent = "教学完成";
  const text = document.createElement("p");
  text.textContent = "去联机大厅找一位对手，或者在本地模式里继续练习吧。";
  const button = document.createElement("button");
  button.className = "action-button primary";
  button.textContent = "返回启动器";
  button.addEventListener("click", () => {
    window.location.assign(new URL("launcher.html", window.location.href).href);
  });
  card.append(title, text, button);
  overlay.append(card);
  document.body.append(overlay);
}

/** 从启动器带 ?tutorial=1 进来时，直接进入教学局 */
function startTutorial(): void {
  runToken += 1;
  stopInstant();
  configureBoard(10);
  state = createGame(10);
  state.currentPlayer = "red";
  match = {
    phase: "playing",
    mode: "turn",
    humanSide: "red",
    botSide: "blue",
    locked: false,
    botThinking: false,
    cursor: null,
    thinkMs: 1000,
    boardRows: 10,
    fog: false,
    instantTier: 1,
  };
  tutorialActive = true;
  tutorialIndex = 0;
  tutorialBusy = false;
  mountTurnView();
  redraw();
  renderTutorialStep();
}

/** 预载结束后才挂标题页，避免 2D 棋盘先闪出来 */
function startApp(): void {
  // 标题页 / 联机大厅的共享背景，运行时解析路径，兼容网页子路径与桌面本地服务
  document.body.style.setProperty(
    "--game-bg",
    'url("' + new URL("launcher/beautiful-everyday.jpg", document.baseURI).href + '")',
  );
  music.init();
  mountTurnView();
  redraw();
  // 鼠标划过棋盘格时把落点发给对方；观战者与本地对局不发送
  app!.addEventListener("pointerover", (event) => {
    if (onlineSession === null || onlineSpectator()) return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    const cell = target.closest<HTMLElement>(".cell[data-row][data-col]");
    if (cell === null) return;
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    if (!Number.isFinite(row) || !Number.isFinite(col)) return;
    sendOnlinePointer({ row, col });
  });
  // 从启动器点「联机模式」会带 ?online=1 进来，直接打开大厅
  if (ONLINE_REQUESTED) openOnlineLobbyNow();
  if (TUTORIAL_REQUESTED) startTutorial();
}

runBoot(startApp);

// 给自动化脚本留一个只读-ish 的观测口（不含任何作弊入口）
declare global {
  interface Window {
    __bocchi?: {
      getState: () => GameState;
      getMatch: () => MatchView;
      getInstant: () => InstantState | null;
      redraw: () => void;
      startMatch: () => void;
      finishIfWon: () => void;
      usedMechanics: Set<Mechanic>;
      getSearchStats: () => { lastDepth: number; nodes: number; elapsedMs: number };
      getLastPlanError: () => string | null;
      getOnline: () => {
        role: "host" | "guest" | "spectator" | null;
        hostSide: Player;
        guestSide: Player;
        awaiting: boolean;
        undoPending: boolean;
      };
    };
  }
}

window.__bocchi = {
  getState: () => state,
  getMatch: () => match,
  getInstant: () => instant,
  redraw,
  startMatch,
  finishIfWon,
  usedMechanics,
  getSearchStats: () => ({ ...searchStats }),
  getLastPlanError: () => lastPlanError,
  getOnline: () => ({
    role: onlineSession?.getRole() ?? null,
    hostSide: onlineHostSide,
    guestSide: onlineGuestSide,
    awaiting: onlineAwaiting,
    undoPending: onlineUndoPending,
  }),
};