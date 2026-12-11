import { describe, expect, it } from "vitest";
import { CAMPAIGN, finishCampaignStep } from "./campaign";
import type { GameState } from "../game/game";
import { chooseAction, chooseOrientation, confirmDemolition, createGame, handleCellClick, selectPiece } from "../game/game";
import { getCell } from "../game/board";
import { artilleryTargets } from "../game/effects";

/** 与主程序一致：选中炮兵后直接点火力区即开炮 */
function clickCell(state: GameState, row: number, col: number): void {
  if (state.menu !== null && state.menu.options.includes("fire")) {
    const piece = getCell(state.board, state.menu.coord.row, state.menu.coord.col).piece;
    if (piece !== null && piece.type === "artillery" && piece.owner === state.currentPlayer) {
      const targets = artilleryTargets(state.board, state.menu.coord, piece.orientation, undefined, piece.owner);
      if (targets.some((item) => item.row === row && item.col === col)) chooseAction(state, "fire");
    }
  }
  handleCellClick(state, { row, col });
}

/** 用与主程序一致的动作接口执行一步，并返回这一步弹出的提示 */
function applyStep(state: GameState, step: (typeof CAMPAIGN)[number]): string {
  state.message = "";
  const target = step.target;
  if (target?.kind === "palette") selectPiece(state, target.choice);
  else if (target?.kind === "cell") clickCell(state, target.row, target.col);
  else if (target?.kind === "orientation") chooseOrientation(state, target.value);
  else if (target?.kind === "action") {
    if (target.action === "demolishConfirm") confirmDemolition(state);
    else chooseAction(state, target.action as never);
  }
  return state.message;
}

describe("R43 教学战役", () => {
  it("全部步骤都能用真实对局函数完成，并靠实战获胜", () => {
    let state = createGame(10);
    let blueTurn = 0;
    const failures: string[] = [];
    for (let i = 0; i < CAMPAIGN.length; i += 1) {
      const step = CAMPAIGN[i];
      if (step === undefined) break;
      const message = applyStep(state, step);
      if (state.winner === null) blueTurn = finishCampaignStep(state, step, blueTurn);
      // 允许“红方先行”“已取消选择”这类中性提示，但不能出现行动被拒绝
      if (/不能|无法|非法|取消炮击|已经行动过|未选择/.test(message) && !/脱离补给/.test(message)) {
        failures.push(String(i + 1) + " " + step.title + " → " + message);
      }
      if (state.winner !== null) break;
    }
    expect(failures).toEqual([]);
    expect(state.winner).toBe("red");
    expect(getCell(state.board, 9, 16).piece).toBeNull();
    expect(getCell(state.board, 8, 16).piece).toBeNull();
    // 要塞先被蓝炮打到 1 血，再展开：生命不重置
    const fortress = getCell(state.board, 3, 9).piece;
    expect(fortress?.type).toBe("fortress");
    expect(fortress?.hp).toBe(1);
    expect(fortress?.expanded).toBe(true);
  });
});
