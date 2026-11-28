import "./style.css";
import { clickCell, createGame, selectPiece } from "./game/game";
import { mountGame } from "./ui/render";
import type { GameView } from "./ui/render";

const app = document.querySelector<HTMLDivElement>("#app");
if (app === null) {
  throw new Error("找不到挂载点 #app");
}

const state = createGame();

let view: GameView;
view = mountGame(app, {
  onSelectPiece(type) {
    selectPiece(state, type);
    view.render(state);
  },
  onCellClick(row, col) {
    if (clickCell(state, row, col)) view.render(state);
  },
});

view.render(state);
