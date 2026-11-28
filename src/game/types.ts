// 游戏基础类型

/** 阵营：红方先手，蓝方后手 */
export type Player = "red" | "blue";

/** 棋子类型（railway 只作为候选栏条目，棋盘上属于地形） */
export type PieceType = "infantry" | "barrier" | "fortress" | "artillery" | "poison" | "railway";

/** 棋盘上的棋子 */
export interface Piece {
  type: PieceType;
  /** 屏障是共用棋子，owner 为 null */
  owner: Player | null;
}

/** 一个格子：可能铺了铁路（地形），也可能站着棋子，两者可共存 */
export interface Cell {
  railway: boolean;
  piece: Piece | null;
}

/** 棋盘：按 [row-1][col-1] 索引的二维格子数组 */
export type Board = Cell[][];

/** 棋盘坐标：row 1..16 从上到下，col 1..10 从左到右 */
export interface Coord {
  row: number;
  col: number;
}
