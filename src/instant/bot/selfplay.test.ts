import { describe, expect, it } from "vitest";
import type { Player } from "../../game/types";
import { createInstantState, tick, type InstantState } from "../engine";
import { resetBotRuntime, stepInstantBot } from "./index";

/**
 * 自对弈：两个机器人用同一套算法对打。
 * 默认跳过（会跑几十秒），需要时用 BOT_SELFPLAY=1 启动：
 *   BOT_SELFPLAY=1 npx vitest run src/instant/bot/selfplay.test.ts
 */
const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const ENABLED = env.BOT_SELFPLAY === "1";

interface Aps {
  red: number;
  blue: number;
}

function playout(rows: number, tier: 0 | 1 | 2, maxSeconds: number): { winner: Player | null; time: number; frames: number } {
  const state: InstantState = createInstantState(rows, "red", tier);
  const aps: Aps = { red: 0, blue: 0 };
  const sides: Player[] = ["red", "blue"];
  let frames = 0;
  while (state.winner === null && state.time < maxSeconds * 1000) {
    state.ap = aps.red;
    state.botAp = aps.blue;
    tick(state, 100);
    aps.red = state.ap;
    aps.blue = state.botAp;
    for (const side of sides) {
      if (state.winner !== null) break;
      const other: Player = side === "red" ? "blue" : "red";
      state.botSide = side;
      state.humanSide = other;
      state.botAp = aps[side];
      resetBotRuntime(state);
      stepInstantBot(state);
      aps[side] = state.botAp;
    }
    frames++;
  }
  return { winner: state.winner, time: state.time, frames };
}

describe.skipIf(!ENABLED)("机器人：自对弈", () => {
  it("10 行棋盘能打完一局，不会卡死或报错", () => {
    const result = playout(10, 1, 300);
    expect(result.frames).toBeGreaterThan(0);
    expect(result.winner === null ? result.time >= 299000 : true).toBe(true);
    console.log(
      `自对弈 10 行：胜者 ${result.winner ?? "未决"}，用时 ${(result.time / 1000).toFixed(1)}s，帧数 ${result.frames}`,
    );
  }, 320000);
});
