/**
 * 即时制机器人：代价场与影响力场。
 *
 * 这一层把「走到某个格子要花多少代价、站在某个格子上有多危险」预先算成逐格数组，
 * 上层（killTime / evaluate / planner）只需要查表，不必反复做 BFS。
 *
 * 三个关键场：
 *  - railCost   在该格铺好己方铁路要花多少行动点（铁路是唯一能扩大补给的东西，规则 7 + R29）；
 *  - supplyCost 让该格进入己方补给要花多少行动点（= 附近最便宜的一格铁路，己方补给内为 0）；
 *  - fireDanger 敌方炮兵火力覆盖次数；allyFire 己方炮兵覆盖次数；gasArrival 敌方毒气预计到达时间。
 *
 * 铺路链为什么按 8 邻走：补给是从「已补给的铁路」向 8 邻域逐层外扩的（src/game/supply.ts），
 * 所以铺完一格后它的 8 邻立刻进入补给，下一格铁路可以斜着铺 —— 这与 collectRailNetwork 的
 * 4 连通只约束「已有铁路之间的连通性」，不约束新铺的格子。构想里这条假设写在 agent.md 的 R30 小节。
 */
import { DIRECTION_DELTA } from "../../game/board";
import { artilleryZoneCells } from "../../game/effects";
import { MAX_GAS_CELLS, fortressProtectionCells } from "../../game/rules";
import type { Player } from "../../game/types";
import { GAS_INTERVAL } from "../engine";
import {
  cellIndex,
  insideWorld,
  ownRailAt,
  suppliedAt,
  type World,
} from "./world";

/** 某一方的逐格代价/影响力场 */
export interface FieldSet {
  player: Player;
  /** 在该格铺好己方铁路所需行动点；Infinity = 铺不到（毒气/敌方棋子） */
  railCost: Float64Array;
  /** 让该格进入己方补给所需行动点；已在补给内为 0 */
  supplyCost: Float64Array;
  /** 己方炮兵火力覆盖次数 */
  allyFire: Uint16Array;
  /** 敌方炮兵火力覆盖次数 */
  fireDanger: Uint16Array;
  /** 敌方毒气预计覆盖该格的时间（毫秒）；Infinity = 不会 */
  gasArrival: Float64Array;
  /** 己方要塞保护圈（1 = 圈内） */
  shielded: Uint8Array;
}

/** 双方视角一起算（评估里既要算自己推进的代价，也要算对手推进的代价） */
export function computeFieldPair(world: World): { mine: FieldSet; theirs: FieldSet } {
  return { mine: computeFields(world, world.me), theirs: computeFields(world, world.foe) };
}

/** 算出某一方的逐格场 */
export function computeFields(world: World, player: Player): FieldSet {
  const size = world.cells.length;
  const fields: FieldSet = {
    player,
    railCost: new Float64Array(size).fill(Number.POSITIVE_INFINITY),
    supplyCost: new Float64Array(size).fill(Number.POSITIVE_INFINITY),
    allyFire: new Uint16Array(size),
    fireDanger: new Uint16Array(size),
    gasArrival: new Float64Array(size).fill(Number.POSITIVE_INFINITY),
    shielded: new Uint8Array(size),
  };

  // 1) 铁路铺设代价（R31 收紧）：己方铁路 = 0；新建一格必须「有源」，且接在铁路链的 4 邻上逐格 +1。
  //    有源 = 目标格上是己方步兵/工兵、8 邻有己方已补给步兵/工兵、或 4 邻有己方（含共有）铁路。
  const canHostRail = (index: number): boolean => {
    const cell = world.cells[index];
    if (cell.gas) return false;
    if (cell.owner === null) return true;
    if (cell.owner !== player) return false;
    return cell.type === "infantry" || cell.type === "sapper";
  };
  const hasRailSource = (index: number): boolean => {
    const cell = world.cells[index];
    if (cell.owner === player && (cell.type === "infantry" || cell.type === "sapper")) return true;
    for (const near of world.adj8[index]) {
      const other = world.cells[near];
      if (other.owner !== player) continue;
      if (other.type !== "infantry" && other.type !== "sapper") continue;
      if (suppliedAt(world, player, near)) return true;
    }
    for (const near of world.adj4[index]) {
      if (ownRailAt(world, player, near)) return true;
    }
    return false;
  };
  const queue: number[] = [];
  for (let index = 0; index < size; index++) {
    if (ownRailAt(world, player, index)) {
      fields.railCost[index] = 0;
      queue.push(index);
      continue;
    }
    if (canHostRail(index) && suppliedAt(world, player, index) && hasRailSource(index)) {
      fields.railCost[index] = 1;
      queue.push(index);
    }
  }
  // 边权都是 +1 且种子按 0/1 分层，用普通 BFS 即可得到最短铺路链；新铁路只能接在已有铁路的 4 邻（R31）
  for (let head = 0; head < queue.length; head++) {
    const from = queue[head];
    const reached = fields.railCost[from];
    for (const next of world.adj4[from]) {
      if (fields.railCost[next] !== Number.POSITIVE_INFINITY) continue;
      if (!canHostRail(next)) continue;
      fields.railCost[next] = reached + 1;
      queue.push(next);
    }
  }

  // 2) 补给落点代价：己方补给内 0，否则「自己铺一格」或「8 邻里最近的一格铁路」
  for (let index = 0; index < size; index++) {
    if (suppliedAt(world, player, index)) {
      fields.supplyCost[index] = 0;
      continue;
    }
    let best = fields.railCost[index];
    for (const near of world.adj8[index]) {
      if (fields.railCost[near] < best) best = fields.railCost[near];
    }
    fields.supplyCost[index] = best;
  }

  // 3) 炮兵火力覆盖：自己的算机会，对手的算危险
  for (const unit of world.pieces) {
    if (unit.piece.type !== "artillery") continue;
    const sink = unit.owner === player ? fields.allyFire : fields.fireDanger;
    const zone = artilleryZoneCells(world.board, unit.coord, unit.piece.orientation);
    for (const coord of zone) {
      const index = cellIndex(world, coord.row, coord.col);
      if (index < 0) continue;
      sink[index] += 1;
    }
  }

  // 4) 敌方毒气的预计到达时间：从「下一次蔓延时间」开始每 3 秒一格，撞要塞或出界就停
  for (const unit of world.pieces) {
    if (unit.owner === player) continue;
    if (unit.piece.type !== "poison") continue;
    if (unit.piece.gasBlocked) continue;
    const facing = unit.piece.facing ?? "up";
    const delta = DIRECTION_DELTA[facing];
    if (!delta) continue;
    const spread = unit.piece.gasPath ? unit.piece.gasPath.length : 0;
    const firstAt = world.cells[unit.index].nextGasAt;
    for (let step = spread + 1; step <= MAX_GAS_CELLS; step++) {
      const row = unit.coord.row + delta.dr * step;
      const col = unit.coord.col + delta.dc * step;
      if (!insideWorld(world, row, col)) break;
      const index = cellIndex(world, row, col);
      const arrival = firstAt + (step - spread - 1) * GAS_INTERVAL;
      if (arrival < fields.gasArrival[index]) fields.gasArrival[index] = arrival;
      if (world.cells[index].type === "fortress") break;
    }
  }

  // 5) 己方要塞保护圈：圈内单位不会被敌方炮兵打中
  const protection = fortressProtectionCells(world.board, player, world.supplyKeys[player]);
  for (const key of protection) {
    const [rowText, colText] = key.split(",");
    const shieldedIndex = cellIndex(world, Number(rowText), Number(colText));
    if (shieldedIndex >= 0) fields.shielded[shieldedIndex] = 1;
  }

  return fields;
}
