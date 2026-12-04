import { describe, expect, it } from "vitest";
import { baseInfantryCells, getCell, inBounds, neighbors4 } from "../game/board";
import type { BuildChoice, Coord } from "../game/types";
import {
  AP_RATE,
  ARTILLERY_COOLDOWN,
  BUILD_TIME,
  EXPAND_TIME,
  FORTRESS_READY_DELAY,
  GAS_INTERVAL,
  MOVE_STEP_MS,
  UPGRADE_COST,
  UPGRADE_TIME,
  apOf,
  artilleryReady,
  bomb,
  clockOf,
  createInstantState,
  expandFortress,
  forfeit,
  moveAlongRail,
  moveTargets,
  placeAt,
  placeableCells,
  isSuppliedAt,
  setPaused,
  syncSupplyClocks,
  tick,
  turnGas,
  upgrade,
} from "./engine";
import type { InstantState } from "./engine";

function start(tier: 0 | 1 | 2 = 1): InstantState {
  const state = createInstantState(10, "red", tier);
  state.ap = 20;
  return state;
}

function firstPlace(state: InstantState, choice: BuildChoice): Coord {
  const cells = placeableCells(state, "red", choice);
  expect(cells.length).toBeGreaterThan(0);
  return cells[0]!;
}

function build(state: InstantState, choice: BuildChoice): Coord {
  const coord = firstPlace(state, choice);
  const result = placeAt(state, "red", choice, coord, "horizontal", "down");
  expect(result.ok).toBe(true);
  tick(state, BUILD_TIME[choice] + 10);
  return coord;
}

describe("即时制：行动点与暂停队列", () => {
  it("三档分别每秒增加 0.3 / 0.6 / 1.0 点，暂停时计时和点数冻结", () => {
    const slow = start(0);
    tick(slow, 1000);
    expect(slow.ap - 20).toBeCloseTo(AP_RATE[0], 5);

    const normal = start(1);
    tick(normal, 1500);
    expect(normal.ap - 20).toBeCloseTo(0.9, 5);

    const fast = start(2);
    tick(fast, 1000);
    expect(fast.ap - 20).toBeCloseTo(AP_RATE[2], 5);

    const before = fast.time;
    const apBefore = fast.ap;
    setPaused(fast, true);
    tick(fast, 5000);
    expect(fast.time).toBe(before);
    expect(fast.ap).toBe(apBefore);
  });

  it("双方行动点各自累积、各自消耗", () => {
    const state = start();
    const botBefore = apOf(state, "blue");
    tick(state, 1000);
    expect(apOf(state, "red")).toBeCloseTo(20.6, 5);
    expect(apOf(state, "blue")).toBeCloseTo(botBefore + 0.6, 5);

    const coord = firstPlace(state, "infantry");
    expect(placeAt(state, "red", "infantry", coord, "horizontal", "up").ok).toBe(true);
    expect(apOf(state, "red")).toBeCloseTo(18.6, 5);
    expect(apOf(state, "blue")).toBeCloseTo(botBefore + 0.6, 5);
  });

  it("暂停时建造立即排入并预扣点数，恢复后按剩余时间完成", () => {
    const state = start();
    const coord = firstPlace(state, "infantry");
    setPaused(state, true);
    const result = placeAt(state, "red", "infantry", coord, "horizontal", "up");
    expect(result.ok).toBe(true);
    expect(state.queue).toHaveLength(0);
    expect(state.message).toContain("已暂停");
    expect(state.jobs).toHaveLength(1);
    expect(state.ap).toBe(18);
    expect(getCell(state.board, coord.row, coord.col).piece).toBeNull();

    setPaused(state, false);
    expect(state.queue).toHaveLength(0);
    expect(state.jobs).toHaveLength(1);
    tick(state, BUILD_TIME.infantry);
    expect(getCell(state.board, coord.row, coord.col).piece?.type).toBe("infantry");
  });

  it("每方最多 3 个炮兵：已建成、建造中和暂停中的建造都计入上限", () => {
    const state = start();
    state.ap = 40;
    const cells = placeableCells(state, "red", "artillery");
    expect(cells.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < 3; i += 1) {
      expect(placeAt(state, "red", "artillery", cells[i]!, "horizontal", "up").ok).toBe(true);
      tick(state, BUILD_TIME.artillery + 10);
    }
    expect(placeAt(state, "red", "artillery", cells[3]!, "horizontal", "up").ok).toBe(false);
    expect(state.message).toContain("上限");

    // 暂停时建造中的炮兵也占名额，不能靠反复点击绕过 3 个的上限
    const queued = start();
    queued.ap = 40;
    setPaused(queued, true);
    const spots = placeableCells(queued, "red", "artillery");
    for (let i = 0; i < 3; i += 1) {
      expect(placeAt(queued, "red", "artillery", spots[i]!, "horizontal", "up").ok).toBe(true);
    }
    expect(placeAt(queued, "red", "artillery", spots[3]!, "horizontal", "up").ok).toBe(false);
    expect(queued.queue).toHaveLength(0);
    setPaused(queued, false);
    expect(queued.queue).toHaveLength(0);
    expect(queued.jobs.filter((job) => job.kind === "build")).toHaveLength(3);
  });

  it("队列里的操作恢复时失效，会退还原先扣掉的行动点", () => {
    const state = start();
    const coord = baseInfantryCells("red")[0]!;
    setPaused(state, true);
    expect(upgrade(state, "red", coord).ok).toBe(true);
    expect(state.queue).toHaveLength(1);
    expect(state.ap).toBe(16);
    // 恢复前这个步兵消失了：队列执行时应当失败并退款
    getCell(state.board, coord.row, coord.col).piece = null;
    setPaused(state, false);
    expect(state.queue).toHaveLength(0);
    expect(state.jobs).toHaveLength(0);
    expect(state.ap).toBe(20);
    expect(state.message).toContain("失效");
  });
});

describe("即时制：建造时间与冷却", () => {
  it("步兵 1 秒后落地；炮兵建成后要等 5 秒才能开炮", () => {
    const state = start();
    const coord = build(state, "infantry");
    expect(getCell(state.board, coord.row, coord.col).piece?.type).toBe("infantry");

    const gun = build(state, "artillery");
    expect(artilleryReady(state, gun)).toBe(false);
    tick(state, ARTILLERY_COOLDOWN - 1);
    expect(artilleryReady(state, gun)).toBe(false);
    tick(state, 1);
    expect(artilleryReady(state, gun)).toBe(true);
  });

  it("要塞建成 10 秒内不能展开，之后展开消耗 2 点并需要 2 秒", () => {
    const state = start();
    const coord = build(state, "fortress");
    const piece = getCell(state.board, coord.row, coord.col).piece!;

    expect(expandFortress(state, "red", coord).ok).toBe(false);
    tick(state, FORTRESS_READY_DELAY);
    expect(clockOf(state, piece).builtAt + FORTRESS_READY_DELAY).toBeLessThanOrEqual(state.time);

    const apBefore = state.ap;
    const result = expandFortress(state, "red", coord);
    expect(result.ok).toBe(true);
    expect(state.ap).toBeCloseTo(apBefore - 2, 5);
    tick(state, EXPAND_TIME);
    expect(piece.expanded).toBe(true);
  });
});

describe("即时制：毒气与铁路", () => {
  it("铁路点一格立即落成并扣 1 点行动点，不进入建造计时", () => {
    const state = start();
    const coord = firstPlace(state, "railway");
    const apBefore = state.ap;
    expect(placeAt(state, "red", "railway", coord, "horizontal", "up").ok).toBe(true);
    expect(getCell(state.board, coord.row, coord.col).railway).toBe(true);
    expect(state.ap).toBeCloseTo(apBefore - 1, 5);
    expect(state.jobs).toHaveLength(0);
    expect(state.queue).toHaveLength(0);
    expect(state.message).toContain("铁路");
  });
  it("毒气第一次在 3 秒后蔓延；停住后转向，旧毒气开始逐格消散", () => {
    const state = start();
    const coord = build(state, "poison");
    const piece = getCell(state.board, coord.row, coord.col).piece!;
    expect((piece.gasCells ?? []).length).toBe(0);

    tick(state, GAS_INTERVAL);
    const firstGas = piece.gasCells?.[0];
    expect(firstGas).toBeDefined();
    expect(getCell(state.board, firstGas!.row, firstGas!.col).gas).toBe("red");

    // 模拟已经蔓延停住：转向后旧毒气应被标成「停止」，并在下一个 3 秒消散 1 格
    piece.gasBlocked = true;
    clockOf(state, piece).gasTurnAt = state.time;
    expect(turnGas(state, "red", coord, "right").ok).toBe(true);
    tick(state, GAS_INTERVAL);
    expect(getCell(state.board, firstGas!.row, firstGas!.col).gas).toBeNull();
  });

  it("铁路上的步兵每 0.5 秒移动 1 格，不消耗行动点", () => {
    const state = start();
    const from = baseInfantryCells("red")[0]!;
    const piece = getCell(state.board, from.row, from.col).piece;
    expect(piece).not.toBeNull();
    const target = neighbors4(from).find((coord) => {
      if (!inBounds(coord.row, coord.col)) return false;
      const cell = getCell(state.board, coord.row, coord.col);
      return cell.piece === null && !cell.gas;
    });
    expect(target).toBeDefined();
    getCell(state.board, from.row, from.col).railway = true;
    getCell(state.board, target!.row, target!.col).railway = true;

    const apBefore = state.ap;
    expect(moveAlongRail(state, "red", from, target!).ok).toBe(true);
    expect(state.ap).toBeCloseTo(apBefore, 5);
    tick(state, MOVE_STEP_MS - 1);
    expect(getCell(state.board, from.row, from.col).piece).toBe(piece);
    tick(state, 1);
    expect(getCell(state.board, target!.row, target!.col).piece).toBe(piece);
  });

  it("刚开炮的炮兵在冷却期间不能沿铁路移动", () => {
    const state = start();
    const gunCoord = build(state, "artillery");
    const gun = getCell(state.board, gunCoord.row, gunCoord.col).piece!;
    const near = neighbors4(gunCoord).find((coord) => {
      if (!inBounds(coord.row, coord.col)) return false;
      const cell = getCell(state.board, coord.row, coord.col);
      return cell.piece === null && !cell.gas;
    });
    expect(near).toBeDefined();
    getCell(state.board, gunCoord.row, gunCoord.col).railway = true;
    getCell(state.board, near!.row, near!.col).railway = true;
    // 刚开过炮：冷却还没结束
    clockOf(state, gun).readyAt = state.time + ARTILLERY_COOLDOWN;
    expect(moveTargets(state, gunCoord)).toHaveLength(0);
    tick(state, ARTILLERY_COOLDOWN);
    expect(moveTargets(state, gunCoord).length).toBeGreaterThan(0);
  });

  it("失去补给的单位不能升级/爆炸；重新连上补给后冷却重新计时", () => {
    const state = start();
    const gunCoord = build(state, "artillery");
    const gun = getCell(state.board, gunCoord.row, gunCoord.col).piece!;
    tick(state, ARTILLERY_COOLDOWN);
    expect(artilleryReady(state, gunCoord)).toBe(true);

    // 临时把炮兵挪到远离大本营、没有补给的格子，模拟补给被切断
    let found: Coord | null = null;
    for (let row = 1; row <= state.rows && !found; row++) {
      for (let col = 1; col <= state.board[0].length; col++) {
        const cell = getCell(state.board, row, col);
        if (!cell.piece && !isSuppliedAt(state, "red", { row, col })) {
          found = { row, col };
          break;
        }
      }
    }
    expect(found).not.toBeNull();
    const far = found!;
    const farCell = getCell(state.board, far.row, far.col);
    getCell(state.board, gunCoord.row, gunCoord.col).piece = null;
    farCell.piece = gun;
    syncSupplyClocks(state);
    expect(isSuppliedAt(state, "red", far)).toBe(false);
    expect(artilleryReady(state, far)).toBe(false);

    // 回到补给范围后，炮兵按规则重新等 5 秒
    farCell.piece = null;
    getCell(state.board, gunCoord.row, gunCoord.col).piece = gun;
    syncSupplyClocks(state);
    expect(isSuppliedAt(state, "red", gunCoord)).toBe(true);
    expect(clockOf(state, gun).readyAt).toBeGreaterThan(state.time);
    expect(artilleryReady(state, gunCoord)).toBe(false);
    tick(state, ARTILLERY_COOLDOWN);
    expect(artilleryReady(state, gunCoord)).toBe(true);

    // 补给出问题的步兵不能升级或爆炸
    const footCoord = build(state, "infantry");
    const foot = getCell(state.board, footCoord.row, footCoord.col).piece!;
    getCell(state.board, footCoord.row, footCoord.col).piece = null;
    farCell.piece = foot;
    syncSupplyClocks(state);
    expect(isSuppliedAt(state, "red", far)).toBe(false);
    expect(upgrade(state, "red", far).ok).toBe(false);
    expect(bomb(state, "red", far).ok).toBe(false);
    expect(getCell(state.board, far.row, far.col).piece).toBe(foot);
  });

  it("步兵升工兵消耗 4 点、耗时 2 秒，升级后永久不能沿铁路移动", () => {
    const state = start();
    const coord = build(state, "infantry");
    const apBefore = state.ap;
    expect(upgrade(state, "red", coord).ok).toBe(true);
    expect(state.ap).toBeCloseTo(apBefore - UPGRADE_COST, 5);

    tick(state, UPGRADE_TIME - 1);
    expect(getCell(state.board, coord.row, coord.col).piece?.type).toBe("infantry");
    tick(state, 1);
    const piece = getCell(state.board, coord.row, coord.col).piece!;
    expect(piece.type).toBe("sapper");
    expect(piece.upgradedAtTurn).toBeDefined();
    expect(moveTargets(state, coord)).toHaveLength(0);
  });
});

describe("即时制：消息归属", () => {
  it("人类操作与暂停带人类归属，机器人操作不顶掉", () => {
    const state = start();
    expect(state.messageOwner).toBeNull();
    setPaused(state, true);
    expect(state.messageOwner).toBe("red");
    expect(state.message).toContain("暂停");
    const occupied = baseInfantryCells("red")[0]!;
    const failed = placeAt(state, "red", "infantry", occupied, "horizontal", "up");
    expect(failed.ok).toBe(false);
    expect(state.messageOwner).toBe("red");
    setPaused(state, false);
    state.botAp = 20;
    const blueCoord = placeableCells(state, "blue", "infantry")[0]!;
    expect(placeAt(state, "blue", "infantry", blueCoord, "horizontal", "up").ok).toBe(true);
    expect(state.messageOwner).toBe("blue");
    tick(state, BUILD_TIME.infantry + 10);
    expect(state.messageOwner).toBe("blue");
  });
});

describe("即时制：胜负与旧存档", () => {
  it("战争迷雾是可选开关，默认关闭", () => {
    expect(createInstantState(10, "red", 1).fog).toBe(false);
    expect(createInstantState(10, "red", 1, true).fog).toBe(true);
  });

  it("结束后时间冻结，不再增长行动点", () => {
    const state = start();
    forfeit(state, "red");
    expect(state.winner).toBe("red");
    const time = state.time;
    const ap = state.ap;
    tick(state, 5000);
    expect(state.time).toBe(time);
    expect(state.ap).toBe(ap);
  });
});
