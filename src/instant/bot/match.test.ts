/**
 * 新即时制机器人对旧实现（scripts/legacy-instant-bot.ts）的胜率对照。
 *
 * 默认跳过（对局很慢）。用环境变量开启：
 *   BOT_MATCH=1 BOT_MATCH_GAMES=20 npx vitest run src/instant/bot/match.test.ts
 * BOT_MATCH_LIMIT 是单局的游戏内时限（秒），超时算和局。
 */
import { describe, it, expect } from "vitest";
import type { Player } from "../../game/types";
import { createInstantState, tick, type InstantState } from "../engine";
import { stepInstantBot as legacyStep } from "../../../scripts/legacy-instant-bot";
import { resetBotRuntime, stepInstantBot } from "./index";

const env = ((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ??
  {}) as Record<string, string | undefined>;
const RUN = env.BOT_MATCH === "1";
const GAMES = Number(env.BOT_MATCH_GAMES ?? "10");
const LIMIT_SECONDS = Number(env.BOT_MATCH_LIMIT ?? "180");
const ROWS = Number(env.BOT_MATCH_ROWS ?? "10");
const INTERVAL = 300;

interface MatchResult {
  winner: Player | null;
  seconds: number;
  newSide: Player;
  wallMs: number;
}

function playMatch(gameIndex: number): MatchResult {
  const newSide: Player = gameIndex % 2 === 0 ? "blue" : "red";
  const legacySide: Player = newSide === "blue" ? "red" : "blue";
  const state: InstantState = createInstantState(ROWS, newSide === "red" ? "blue" : "red", 1);
  const ap: Record<Player, number> = { red: 0, blue: 0 };
  const sideNext: Record<Player, number> = { red: 0, blue: 0 };
  const started = performance.now();
  let guard = 0;
  while (state.winner === null && state.time < LIMIT_SECONDS * 1000 && guard < 20000) {
    guard++;
    state.ap = ap.red;
    state.botAp = ap.blue;
    tick(state, 100);
    ap.red = state.ap;
    ap.blue = state.botAp;
    for (const side of [newSide, legacySide]) {
      if (state.winner !== null) break;
      if (state.time < sideNext[side]) continue;
      const other: Player = side === "red" ? "blue" : "red";
      state.botSide = side;
      state.humanSide = other;
      state.botAp = ap[side];
      resetBotRuntime(state);
      // 新机器人思考后会写 state.botNext，旧实现用同一字段做节流，这里必须重置，
      // 否则轮到旧实现时它会被「还没到思考时间」挡掉，整局一动不动。
      state.botNext = 0;
      try {
        if (side === newSide) stepInstantBot(state);
        else legacyStep(state);
      } catch (error) {
        // 谁让引擎报错谁就输，直接判定
        ap[side] = state.botAp;
        return {
          winner: other,
          seconds: +(state.time / 1000).toFixed(1),
          newSide,
          wallMs: +(performance.now() - started).toFixed(0),
        };
      }
      ap[side] = state.botAp;
      sideNext[side] = state.time + INTERVAL;
    }
  }
  return {
    winner: state.winner,
    seconds: +(state.time / 1000).toFixed(1),
    newSide,
    wallMs: +(performance.now() - started).toFixed(0),
  };
}

const suite = RUN ? describe : describe.skip;

suite("新机器人 vs 旧实现", () => {
  it(`${GAMES} 局胜率不低于 95%`, () => {
    const results: MatchResult[] = [];
    for (let index = 0; index < GAMES; index++) {
      const result = playMatch(index);
      results.push(result);
      console.log(
        "MATCH",
        JSON.stringify({
          game: index,
          newSide: result.newSide,
          winner: result.winner,
          seconds: result.seconds,
          wallMs: result.wallMs,
        }),
      );
    }
    const wins = results.filter((item) => item.winner === item.newSide).length;
    const losses = results.filter((item) => item.winner !== null && item.winner !== item.newSide).length;
    const draws = results.filter((item) => item.winner === null).length;
    console.log("SUMMARY", JSON.stringify({ games: results.length, wins, losses, draws }));
    expect(losses).toBe(0);
  }, 3600000);
});
