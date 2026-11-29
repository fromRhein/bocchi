import "./style.css";
import { audio } from "./audio/engine";
import type { SoundId } from "./audio/engine";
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
import { mountGame } from "./ui/render";
import type { GameView } from "./ui/render";

const app = document.querySelector<HTMLDivElement>("#app");
if (app === null) {
  throw new Error("找不到挂载点 #app");
}

const state = createGame();

let view: GameView;

/** 把队列里的音效事件播放掉 */
function flushSounds(): void {
  const events = state.events.splice(0, state.events.length);
  for (const event of events) audio.play(event as SoundId);
}

/** 每次改动后重绘 */
function redraw(): void {
  view.render(state);
}

/**
 * 浏览器要求「先有用户手势」才允许出声，所以每次手势都试着解锁，
 * 直到 AudioContext 真正 running（这时起播的配乐才有声音）才把监听摘掉。
 *
 * iPad / iOS Safari 只认 touchend 一类触摸事件，桌面浏览器用 pointerdown/click，
 * 键盘操作走 keydown，所以四种都挂上，成功后再一起摘掉。
 */
const UNLOCK_EVENTS = ["pointerdown", "touchend", "click", "keydown"] as const;

function unlockAudio(): void {
  audio.unlock();
  if (!audio.isRunning()) return;
  for (const name of UNLOCK_EVENTS) window.removeEventListener(name, unlockAudio);
}

for (const name of UNLOCK_EVENTS) window.addEventListener(name, unlockAudio);

view = mountGame(app, {
  onSelectPalette(choice) {
    selectPiece(state, choice);
    flushSounds();
    redraw();
  },
  onCellClick(coord) {
    handleCellClick(state, coord);
    flushSounds();
    redraw();
  },
  onEndTurn() {
    endTurn(state);
    flushSounds();
    redraw();
  },
  onUndo() {
    if (state.history.length === 0) {
      state.message = "当前没有可以悔棋的操作";
      redraw();
      return;
    }
    // 规则：悔棋需要征得敌方同意（热座用一个确认框代表敌方同意）
    if (!window.confirm("悔棋需要征得敌方同意，已征得同意？")) return;
    undo(state);
    flushSounds();
    redraw();
  },
  onAction(kind) {
    chooseAction(state, kind);
    flushSounds();
    redraw();
  },
  onOrientation(value) {
    chooseOrientation(state, value);
    flushSounds();
    redraw();
  },
  onDemolishConfirm() {
    confirmDemolition(state);
    flushSounds();
    redraw();
  },
  onCancel() {
    cancelPending(state);
    flushSounds();
    redraw();
  },
});

redraw();
