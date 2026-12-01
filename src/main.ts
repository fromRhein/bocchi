import "./style.css";
import { audio } from "./audio/engine";
import type { SoundId } from "./audio/engine";
import { configureBoard } from "./game/board";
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
import { mountGame } from "./ui/render";
import type { BotCursor, GameView, MatchView } from "./ui/render";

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

let state: GameState = createGame(10);
let view: GameView;

let match: MatchView = {
  phase: "draw",
  mode: "bot",
  humanSide: null,
  botSide: null,
  locked: true,
  botThinking: false,
  cursor: null,
  thinkMs: 1000,
  boardRows: 10,
  fog: false,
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

/** 进入对局后，按钮/棋盘点击与落子统一用音符盒，音高每次随机；其余动作保留自己的音效 */
const NOTE_EVENTS: ReadonlySet<SoundId> = new Set(["click", "place", "fortress", "artillery", "poison"]);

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

/** 每次改动后重绘 */
function redraw(): void {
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
  // 本地双人：轮到谁谁就能操作；人机对决：只有人类自己的回合能操作
  if (match.mode === "local") return true;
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
  // 对局前的设置带进本局，再来一局也沿用
  const { thinkMs, boardRows, fog, mode } = match;
  state = createGame(boardRows);
  usedMechanics.clear();
  // 本地双人：不抽签、不跑机器人，红方先手直接开始
  if (mode === "local") {
    match = {
      phase: "playing",
      mode,
      humanSide: null,
      botSide: null,
      locked: false,
      botThinking: false,
      cursor: null,
      thinkMs,
      boardRows,
      // 本地双人没有阴影模式
      fog: false,
    };
    redraw();
    return;
  }
  const botFirst =
    FORCED_FIRST === "bot" ? true : FORCED_FIRST === "human" ? false : Math.random() < 0.5;
  match = {
    phase: "playing",
    mode,
    humanSide: botFirst ? "blue" : "red",
    botSide: botFirst ? "red" : "blue",
    locked: false,
    botThinking: false,
    cursor: null,
    thinkMs,
    boardRows,
    fog,
  };
  redraw();
  if (botFirst) {
    runToken += 1;
    void runBotTurn(runToken);
  }
}

/** 再来一局：回到抽签界面 */
function backToDraw(): void {
  runToken += 1;
  lastPlanError = null;
  cancelPrefetch();
  const { thinkMs, boardRows, fog, mode } = match;
  state = createGame(boardRows);
  usedMechanics.clear();
  match = {
    phase: "draw",
    mode,
    humanSide: null,
    botSide: null,
    locked: true,
    botThinking: false,
    cursor: null,
    thinkMs,
    boardRows,
    // 本地双人没有阴影模式；人机模式沿用设置
    fog: mode === "local" ? false : fog,
  };
  redraw();
}

/** 如果现在轮到机器人，就让机器人开始操作 */
function maybeBotTurn(): void {
  if (match.mode !== "bot") return;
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
  if (match.mode !== "bot" || match.phase !== "playing" || match.locked) return;
  if (state.winner !== null || state.currentPlayer !== match.humanSide) return;
  if (!canPreviewNextTurn()) return;
  window.clearTimeout(prefetchTimer);
  prefetchTimer = window.setTimeout(() => {
    if (match.mode !== "bot" || match.phase !== "playing" || match.locked) return;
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
      handleCellClick(state, click.coord);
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
  if (match.mode !== "bot" || match.phase !== "playing" || state.winner !== null) return;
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

/** 从导出的 JSON 恢复对局；坏文件只提示，不改当前局面 */
async function importProgress(file: File): Promise<void> {
  try {
    const parsed = JSON.parse(await file.text()) as ProgressFile;
    const saved = parsed.state;
    if (!saved || !Array.isArray(saved.board) || saved.board.length < 5) {
      throw new Error("文件里没有有效的对局");
    }
    cancelPrefetch();
    // 规则函数和渲染都读模块级棋盘尺寸，先按存档同步
    configureBoard(saved.board.length);
    state = saved;
    normalizeBarrierOwners(state);
    // 存档里可能残留着尚未播放的音效/错误提示，载入时一律清掉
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

    const mode = parsed.mode === "local" ? "local" : "bot";
    const savedSide = parsed.humanSide;
    const humanSide: Player | null =
      mode === "local"
        ? null
        : savedSide === "red" || savedSide === "blue"
          ? savedSide
          : "blue";
    const botSide: Player | null =
      mode === "local" || humanSide === null ? null : humanSide === "red" ? "blue" : "red";
    match = {
      phase: state.winner !== null ? "over" : "playing",
      mode,
      humanSide,
      botSide,
      locked: state.winner !== null,
      botThinking: false,
      cursor: null,
      thinkMs: Math.max(1000, Math.min(5000, Math.round(parsed.thinkMs ?? 1000))),
      boardRows: state.board.length,
      // 旧存档可能带着本地模式 + 迷雾，载入时按本地无阴影处理
      fog: mode === "bot" && Boolean(parsed.fog),
    };
    state.message = "已载入进度";
    redraw();
    maybeBotTurn();
  } catch (error) {
    audio.play("invalid");
    state.message = "载入失败：" + (error instanceof Error ? error.message : "文件格式不对");
    redraw();
  }
}

view = mountGame(app, {
  onSelectPalette(choice) {
    if (!humanCanAct()) return;
    selectPiece(state, choice);
    flushSounds();
    redraw();
  },
  onCellClick(coord) {
    if (!humanCanAct()) return;
    handleCellClick(state, coord);
    flushSounds();
    finishIfWon();
    redraw();
    schedulePrefetch();
  },
  onEndTurn() {
    if (!humanCanAct()) return;
    endTurn(state);
    flushSounds();
    finishIfWon();
    redraw();
    maybeBotTurn();
  },
  onUndo() {
    if (!humanCanAct()) return;
    // 悔棋只限本回合（引擎里按 historyTurnStart 拦住换回合），步数不限。
    // 人机模式机器人自动同意，不再弹确认框，只回一条成功提示。
    const ok = undo(state);
    if (ok && match.mode === "bot") state.message = "悔棋成功（机器人同意）";
    flushSounds();
    redraw();
    if (ok) {
      cancelPrefetch();
      schedulePrefetch();
    }
  },
  onAction(kind) {
    if (!humanCanAct()) return;
    chooseAction(state, kind);
    flushSounds();
    finishIfWon();
    redraw();
    schedulePrefetch();
  },
  onOrientation(value) {
    if (!humanCanAct()) return;
    chooseOrientation(state, value);
    flushSounds();
    finishIfWon();
    redraw();
    schedulePrefetch();
  },
  onDemolishConfirm() {
    if (!humanCanAct()) return;
    confirmDemolition(state);
    flushSounds();
    finishIfWon();
    redraw();
    schedulePrefetch();
  },
  onCancel() {
    if (!humanCanAct()) return;
    cancelPending(state);
    flushSounds();
    redraw();
  },
  onDraw() {
    startMatch();
  },
  onRestart() {
    backToDraw();
  },
  onThinkChange(ms) {
    if (match.phase !== "draw") return;
    match.thinkMs = Math.max(1000, Math.min(5000, Math.round(ms)));
  },
  onBoardRowsChange(rows) {
    if (match.phase !== "draw") return;
    // 只改数据，不重绘：滑块还在拖动，重建遮罩会打断操作
    const value = Math.max(5, Math.min(20, Math.round(rows)));
    match.boardRows = value;
    state = createGame(value);
  },
  onFogChange(enabled) {
    if (match.mode !== "bot") return;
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
    // 切到本地双人时关掉阴影，切回人机不自动打开
    if (mode === "local") match.fog = false;
    redraw();
  },
});

// 给自动化脚本留一个只读-ish 的观测口（不含任何作弊入口）
declare global {
  interface Window {
    __bocchi?: {
      getState: () => GameState;
      getMatch: () => MatchView;
      redraw: () => void;
      startMatch: () => void;
      finishIfWon: () => void;
      usedMechanics: Set<Mechanic>;
      getSearchStats: () => { lastDepth: number; nodes: number; elapsedMs: number };
      getLastPlanError: () => string | null;
    };
  }
}

window.__bocchi = {
  getState: () => state,
  getMatch: () => match,
  redraw,
  startMatch,
  finishIfWon,
  usedMechanics,
  getSearchStats: () => ({ ...searchStats }),
  getLastPlanError: () => lastPlanError,
};

redraw();
