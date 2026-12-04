/**
 * 即时制机器人：铁路高速路（F8）。
 *
 * 规则里步兵只能沿铁路移动（engine.moveTargets 只认己方铁路网络），所以「把铁路铺到对方大本营旁边」
 * 是唯一的进攻手段。influence.railCost 已经能算出「铺到某格要几格铁路」，但没有前驱指针，
 * 上层拿不到「这一帧该铺哪一格」。这里补的就是这条链：
 *
 *   种子 = 己方铁路格（代价 0）、己方补给内可落铁路的格子（代价 1）；
 *   扩展 = 8 邻（补给从铁路向 8 邻外扩，见 src/game/supply.ts，所以斜着铺合法）；
 *   可通行 = 界内、无毒气、空或己方步兵/工兵。
 *
 * 输出的 nextRail 就是这个 BFS 树在 anchor 方向上的「树梢」——按它铺一格，链条就前进一格。
 */
import type { Coord } from "../../game/types";
import type { FieldSet } from "./influence";
import { cellIndex, insideWorld, ownRailAt, suppliedAt, type World } from "./world";

export interface Route {
  /** 目标落点（killTime 选出的终结位置） */
  anchor: Coord;
  /** 从种子到 anchor 的整条链（含已铺好的格子） */
  path: Coord[];
  /** 这一帧该铺的那一格；null = 链条已通或不可达 */
  nextRail: Coord | null;
  /** 链上还需要新铺几格 */
  remaining: number;
  /** 需要花掉的行动点，等于 remaining */
  cost: number;
}

/** 两格之间的切比雪夫距离（八方向步数） */
export function railDistance(from: Coord, to: Coord): number {
  return Math.max(Math.abs(from.row - to.row), Math.abs(from.col - to.col));
}

function unreachable(anchor: Coord): Route {
  return { anchor, path: [], nextRail: null, remaining: Number.POSITIVE_INFINITY, cost: Number.POSITIVE_INFINITY };
}

/** 算一条从己方铁路网铺到 anchor 的最短链 */
export function computeRoute(world: World, fields: FieldSet, anchor: Coord): Route {
  if (!insideWorld(world, anchor.row, anchor.col)) return unreachable(anchor);
  const size = world.cells.length;
  const dist = new Float64Array(size).fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(size).fill(-1);
  const queue: number[] = [];

  const hostable = (index: number): boolean => {
    const cell = world.cells[index];
    if (cell.gas) return false;
    if (cell.owner === null) return true;
    if (cell.owner !== world.me) return false;
    return cell.type === "infantry" || cell.type === "sapper";
  };

  // R31：新建铁路必须有源（己方步兵本身 / 8 邻己方已补给步兵 / 4 邻己方铁路），且只能接在铁路的 4 邻上。
  const hasSource = (index: number): boolean => {
    const cell = world.cells[index];
    if (cell.owner === world.me && (cell.type === "infantry" || cell.type === "sapper")) return true;
    for (const near of world.adj8[index]) {
      const other = world.cells[near];
      if (other.owner !== world.me) continue;
      if (other.type !== "infantry" && other.type !== "sapper") continue;
      if (suppliedAt(world, world.me, near)) return true;
    }
    for (const near of world.adj4[index]) {
      if (ownRailAt(world, world.me, near)) return true;
    }
    return false;
  };
  // 种子分两层：已有铁路（0）在前、有源的己方补给格（1）在后，FIFO 即可得到最短路
  for (let index = 0; index < size; index++) {
    if (!ownRailAt(world, world.me, index)) continue;
    if (!hostable(index)) continue;
    dist[index] = 0;
    queue.push(index);
  }
  for (let index = 0; index < size; index++) {
    if (dist[index] === 0) continue;
    if (!hostable(index)) continue;
    if (!suppliedAt(world, world.me, index)) continue;
    if (!hasSource(index)) continue;
    dist[index] = 1;
    queue.push(index);
  }
  for (let head = 0; head < queue.length; head++) {
    const from = queue[head];
    const step = dist[from] + 1;
    for (const next of world.adj4[from]) {
      if (dist[next] !== Number.POSITIVE_INFINITY) continue;
      if (!hostable(next)) continue;
      dist[next] = step;
      prev[next] = from;
      queue.push(next);
    }
  }

  const target = cellIndex(world, anchor.row, anchor.col);
  if (target < 0) return unreachable(anchor);
  // railCost 与这里的 BFS 用同一套种子与通行规则（influence.ts），先拿它挡掉明显不可达的落点
  if (!Number.isFinite(fields.railCost[target])) return unreachable(anchor);
  if (!Number.isFinite(dist[target])) return unreachable(anchor);

  const chain: number[] = [];
  let cursor = target;
  let guard = 0;
  while (cursor >= 0 && guard < size + 4) {
    chain.push(cursor);
    if (dist[cursor] === 0) break;
    cursor = prev[cursor];
    guard++;
  }
  chain.reverse();

  const path: Coord[] = [];
  let nextRail: Coord | null = null;
  let remaining = 0;
  for (const index of chain) {
    const cell = world.cells[index];
    path.push({ row: cell.row, col: cell.col });
    if (cell.railway) continue;
    remaining++;
    if (nextRail === null) nextRail = { row: cell.row, col: cell.col };
  }
  // 目标格自己若已是铁路（链条已通），没有可铺的格子
  if (remaining === 0) nextRail = null;
  return { anchor, path, nextRail, remaining, cost: remaining };
}
