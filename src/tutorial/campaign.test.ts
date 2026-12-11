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

describe("R44 教学战役", () => {
  it("全部步骤都能用真实对局函数完成，并按顺序演示转向、毒气与实战胜利", () => {
    let state = createGame(10);
    let blueTurn = 0;
    const failures: string[] = [];
    let sawBlueCannon = false;
    let sawFortressHit = false;
    let sawFortressGuard = false;
    let sawVerticalTurn = false;
    let sawGasOnRail = false;

    for (let i = 0; i < CAMPAIGN.length; i += 1) {
      const step = CAMPAIGN[i];
      if (step === undefined) break;
      const message = applyStep(state, step);
      if (state.winner === null) blueTurn = finishCampaignStep(state, step, blueTurn);

      // 第 20 步换手后蓝方架炮；第 21 步换手后蓝方开火，要塞从 2 血变 1 血
      if (i === 19) {
        expect(getCell(state.board, 2, 11).piece?.type).toBe("artillery");
        sawBlueCannon = true;
      }
      if (i === 20) {
        expect(getCell(state.board, 3, 9).piece?.hp).toBe(1);
        sawFortressHit = true;
      }
      // 第 24 步建第二座要塞后蓝方再打第一座：后建要塞编号更大，第一座不掉血
      if (i === 23) {
        const guard = getCell(state.board, 3, 8).piece;
        const target = getCell(state.board, 3, 9).piece;
        expect(guard?.type).toBe("fortress");
        expect(guard?.serial ?? 0).toBeGreaterThan(target?.serial ?? 0);
        expect(target?.hp).toBe(1);
        sawFortressGuard = true;
      }
      // 第 35 步把炮口转成纵向，下一回合才恢复开火
      if (i === 34) {
        expect(getCell(state.board, 2, 8).piece?.orientation).toBe("vertical");
        sawVerticalTurn = true;
      }
      // 第 56 步：毒气已沿蓝方铁路前进一格，铁路本身仍在、补给不被切断
      if (i === 55) {
        const railCell = getCell(state.board, 2, 11);
        expect(railCell.railway).toBe(true);
        expect(railCell.gas).toBe("red");
        sawGasOnRail = true;
      }

      // 允许“红方先行”“已取消选择”“炮口已转向”这类中性提示，但不能出现行动被拒绝
      if (
        /不能|无法|非法|取消炮击|已经行动过|未选择/.test(message) &&
        !/脱离补给|炮口已转向/.test(message)
      ) {
        failures.push(String(i + 1) + " " + step.title + " → " + message);
      }
      if (state.winner !== null) break;
    }

    expect(CAMPAIGN.length).toBe(88);
    expect(failures).toEqual([]);
    expect(sawBlueCannon).toBe(true);
    expect(sawFortressHit).toBe(true);
    expect(sawFortressGuard).toBe(true);
    expect(sawVerticalTurn).toBe(true);
    expect(sawGasOnRail).toBe(true);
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
