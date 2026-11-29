import "./style.css";
import { audio } from "./audio/engine";
import type { SoundId } from "./audio/engine";
import { chooseBotTurnPlan, searchStats } from "./ai/search";
import { clicksForMove, mechanicOf } from "./ai/moves";
import type { BotClick, BotMove, Mechanic } from "./ai/moves";
import {
  cancelPending,
  chooseAction,
  chooseOrientation,
  confirmDemolition,
  createGame,
  endTurn,
  handleCellClick,
  selectPiece,
  undo,
} from "./game/game";
import type { GameState } from "./game/game";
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
const BOT_CLICK_DELAY = Number.isFinite(parsedDelay) ? Math.max(0, parsedDelay) : 1000;
// 抽签本来是随机的，自动化测试用 ?first=bot / ?first=human 固定先后手
const FORCED_FIRST = params.get("first");

let state: GameState = createGame();
let view: GameView;

let match: MatchView = {
  phase: "draw",
  mode: "bot",
  humanSide: null,
  botSide: null,
  locked: true,
  botThinking: false,
  cursor: null,
  depth: 12,
};

/** 机器人本局用过的机制：覆盖奖励与「所有功能都会用」的验证都用它 */
const usedMechanics = new Set<Mechanic>();

/** 换局时自增，让还在跑的机器人协程自行退出 */
let runToken = 0;

/** 人类能悔到的最早位置：机器人的操作不允许被人类悔掉 */
let humanUndoFloor = 0;

/** 把队列里的音效事件播放掉 */
function flushSounds(): void {
  const events = state.events.splice(0, state.events.length);
  for (const event of events) audio.play(event as SoundId);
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
  state = createGame();
  usedMechanics.clear();
  // 滑块选好的搜索深度带进本局，再来一局也沿用
  const depth = match.depth;
  const mode = match.mode;
  humanUndoFloor = 0;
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
      depth,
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
    depth,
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
  state = createGame();
  usedMechanics.clear();
  const depth = match.depth;
  const mode = match.mode;
  match = {
    phase: "draw",
    mode,
    humanSide: null,
    botSide: null,
    locked: true,
    botThinking: false,
    cursor: null,
    depth,
  };
  humanUndoFloor = 0;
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
      queue = chooseBotTurnPlan(state, usedMechanics, match.depth, Math.random);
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
  humanUndoFloor = state.history.length;
  redraw();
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
    // 人机对决：只能悔自己的操作，不能把机器人的棋悔掉；本地双人没有这个限制
    if (match.mode === "bot" && state.history.length <= humanUndoFloor) {
      state.message = "没有可以悔棋的己方操作";
      redraw();
      return;
    }
    // 规则：悔棋需要征得敌方同意（人机对局用一个确认框代表机器人同意）
    if (!window.confirm("悔棋需要征得敌方同意，已征得同意？")) return;
    undo(state);
    flushSounds();
    redraw();
  },
  onAction(kind) {
    if (!humanCanAct()) return;
    chooseAction(state, kind);
    flushSounds();
    finishIfWon();
    redraw();
  },
  onOrientation(value) {
    if (!humanCanAct()) return;
    chooseOrientation(state, value);
    flushSounds();
    finishIfWon();
    redraw();
  },
  onDemolishConfirm() {
    if (!humanCanAct()) return;
    confirmDemolition(state);
    flushSounds();
    finishIfWon();
    redraw();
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
  onDepthChange(value) {
    // 只改数据，不重绘：滑块还在拖动，重建遮罩会打断操作
    match.depth = Math.max(10, Math.min(20, Math.round(value)));
  },
  onModeChange(mode) {
    if (match.phase !== "draw") return;
    match.mode = mode;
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
};

redraw();
