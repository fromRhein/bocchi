import "./style.css";
import {
  cancelPending,
  chooseAction,
  chooseOrientation,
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

/** 每次改动后重绘 */
function redraw(): void {
  view.render(state);
}

view = mountGame(app, {
  onSelectPalette(choice) {
    selectPiece(state, choice);
    redraw();
  },
  onCellClick(coord) {
    handleCellClick(state, coord);
    redraw();
  },
  onEndTurn() {
    endTurn(state);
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
    redraw();
  },
  onAction(kind) {
    chooseAction(state, kind);
    redraw();
  },
  onOrientation(value) {
    chooseOrientation(state, value);
    redraw();
  },
  onCancel() {
    cancelPending(state);
    redraw();
  },
});

redraw();
