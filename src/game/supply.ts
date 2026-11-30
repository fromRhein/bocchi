import { baseInfantryCells, coordKey, getCell, isInfantryLike, isOwnRailway, neighbors8 } from "./board";
import type { Board, Cell, Player } from "./types";
import type { Coord } from "./types";

/**
 * 补给系统（R7 规则 7）：
 * - 起点是大本营里己方步兵所在的格子；
 * - 补给单位 = 己方步兵 / 工兵 / 要塞 / 己方（含共有）铁路；
 * - 一个补给单位只要落在「已被补给的补给单位」的 8 邻域内，它自己也算被补给，
 *   于是把自己的 8 邻域继续点亮（逐层外扩，直到不再变化）；
 * - 敌方棋子不阻断传导；大本营的屏障不算补给源。
 *
 * 返回值是「该方处于补给范围内的格子集合」，用 "row,col" 字符串做键。
 */
export function computeSupplyCells(board: Board, player: Player): Set<string> {
  const lit = new Set<string>();
  const expanded = new Set<string>();
  const queue: Coord[] = [];

  // 1) 起点：大本营两个步兵格上确实站着己方步兵系单位
  for (const coord of baseInfantryCells(player)) {
    const piece = getCell(board, coord.row, coord.col).piece;
    if (!isInfantryLike(piece) || piece === null || piece.owner !== player) continue;
    const key = coordKey(coord);
    if (expanded.has(key)) continue;
    expanded.add(key);
    queue.push(coord);
  }

  // 2) 逐层外扩：每弹出一个补给单位，就点亮它自己和它的 8 邻域
  while (queue.length > 0) {
    const current = queue.shift()!;
    lit.add(coordKey(current));
    for (const near of neighbors8(current)) {
      lit.add(coordKey(near));
      if (expanded.has(coordKey(near))) continue;
      if (!canConductSupply(getCell(board, near.row, near.col), player)) continue;
      expanded.add(coordKey(near));
      queue.push(near);
    }
  }
  return lit;
}

/** 该格上的东西能不能作为补给单位继续往外传导 */
function canConductSupply(cell: Cell, player: Player): boolean {
  if (cell.railway && isOwnRailway(cell, player)) return true;
  const piece = cell.piece;
  if (!piece || piece.owner !== player) return false;
  return isInfantryLike(piece) || piece.type === "fortress";
}

/** 某格是否在补给范围内 */
export function isSupplied(board: Board, player: Player, coord: Coord): boolean {
  return computeSupplyCells(board, player).has(coordKey(coord));
}
/**
 * 补给链路（R8 规则 3/4 + R9）：把「补给是怎么传下去的」画成棋子与铁路之间的连线。
 *
 * 两种链路：
 *  - "supply" 主干：两个「可传导格」（己方步兵/工兵/要塞、己方或共有铁路）之间的连线；
 *  - "feed"   分支：可传导格 → 被它补给到、但自身不能继续传导的己方单位（炮兵、毒气发生器），
 *               颜色相同但更淡、更细，用来表示「这个单位是靠谁补给的」。
 *
 * 线由离大本营近的一端指向远的一端，虚线就朝这个方向流动，视觉上等于补给在往外送。
 */
export type SupplyLinkKind = "supply" | "feed";

export type SupplyLink = {
  /** 这条链路属于哪一方 */
  player: Player;
  from: Coord;
  to: Coord;
  kind: SupplyLinkKind;
};

/** 把 "row,col" 还原成坐标 */
function parseCoord(key: string): Coord {
  const [rowText, colText] = key.split(",");
  return { row: Number(rowText), col: Number(colText) };
}

/**
 * 每个可传导格「离大本营的步数」：从大本营步兵出发，沿 8 邻域在可传导格里做 BFS。
 * 只用来决定链路方向（从近到远），没搜到的格给一个极大值。
 */
function conductorDepths(board: Board, player: Player): Map<string, number> {
  const depth = new Map<string, number>();
  const queue: Coord[] = [];
  for (const coord of baseInfantryCells(player)) {
    if (!canConductSupply(getCell(board, coord.row, coord.col), player)) continue;
    depth.set(coordKey(coord), 0);
    queue.push(coord);
  }
  while (queue.length > 0) {
    const current = queue.shift()!;
    const nextDepth = (depth.get(coordKey(current)) ?? 0) + 1;
    for (const near of neighbors8(current)) {
      const key = coordKey(near);
      if (depth.has(key)) continue;
      if (!canConductSupply(getCell(board, near.row, near.col), player)) continue;
      depth.set(key, nextDepth);
      queue.push(near);
    }
  }
  return depth;
}

/** 无序的格子对，用来给边去重（同一条边只画一次） */
function pairKey(player: Player, a: Coord, b: Coord): string {
  const left = coordKey(a);
  const right = coordKey(b);
  return player + "|" + (left <= right ? left + "|" + right : right + "|" + left);
}

/** 按「离大本营的步数」决定方向：近的一端当起点，虚线从这里朝外流 */
function orientLink(depth: Map<string, number>, a: Coord, b: Coord): { from: Coord; to: Coord } {
  const depthA = depth.get(coordKey(a)) ?? Number.MAX_SAFE_INTEGER;
  const depthB = depth.get(coordKey(b)) ?? Number.MAX_SAFE_INTEGER;
  if (depthA === depthB) {
    // 同层时用固定顺序，保证每次渲染方向一致（虚线不会来回跳）
    return coordKey(a) <= coordKey(b) ? { from: a, to: b } : { from: b, to: a };
  }
  return depthA < depthB ? { from: a, to: b } : { from: b, to: a };
}

export function computeSupplyLinks(board: Board): SupplyLink[] {
  const links: SupplyLink[] = [];
  for (const player of ["red", "blue"] as Player[]) {
    const lit = computeSupplyCells(board, player);
    const depth = conductorDepths(board, player);

    // 主干节点：被补给到的可传导格
    const conductors: Coord[] = [];
    for (const key of lit) {
      const coord = parseCoord(key);
      if (canConductSupply(getCell(board, coord.row, coord.col), player)) conductors.push(coord);
    }
    const conductorKeys = new Set(conductors.map((coord) => coordKey(coord)));

    // 主干链路：两个可传导格的 8 邻接，每条边只画一次
    const seen = new Set<string>();
    for (const a of conductors) {
      for (const b of neighbors8(a)) {
        if (!conductorKeys.has(coordKey(b))) continue;
        const key = pairKey(player, a, b);
        if (seen.has(key)) continue;
        seen.add(key);
        const ordered = orientLink(depth, a, b);
        links.push({ player, from: ordered.from, to: ordered.to, kind: "supply" });
      }
    }

    // 分支链路：可传导格 → 被补给但自身不传导的己方单位（炮兵、毒气发生器）
    // 只连「最近」的那一个补给单位（离大本营步数最小；同深度按坐标定序），
    // 这样一个单位只会有一条支线，指的就是真正给它补给的那一格。
    for (const key of lit) {
      const coord = parseCoord(key);
      const cell = getCell(board, coord.row, coord.col);
      const piece = cell.piece;
      if (!piece || piece.owner !== player) continue;
      // 屏障不分阵营，也不该有补给支线；旧存档可能残留 owner。
      if (piece.type === "barrier") continue;
      if (canConductSupply(cell, player)) continue;
      let nearest: Coord | null = null;
      let nearestDepth = Number.MAX_SAFE_INTEGER;
      for (const near of neighbors8(coord)) {
        if (!conductorKeys.has(coordKey(near))) continue;
        const nearDepth = depth.get(coordKey(near)) ?? Number.MAX_SAFE_INTEGER;
        const better =
          nearDepth < nearestDepth ||
          (nearDepth === nearestDepth && nearest !== null && coordKey(near) < coordKey(nearest));
        if (!better) continue;
        nearest = near;
        nearestDepth = nearDepth;
      }
      if (nearest !== null) links.push({ player, from: nearest, to: coord, kind: "feed" });
    }
  }
  return links;
}
