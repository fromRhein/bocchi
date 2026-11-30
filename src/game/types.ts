/** 阵营 */
export type Player = "red" | "blue";

/** 棋子种类（铁路是地形，不在此列）；工兵由步兵升级而来 */
export type PieceType = "infantry" | "sapper" | "barrier" | "fortress" | "artillery" | "poison";

/** 候选栏里可以选择的东西：棋子或铁路 */
export type BuildChoice = "infantry" | "barrier" | "fortress" | "artillery" | "poison" | "railway";

/** 炮兵朝向：horizontal = 两条平行线横向、开口朝左右；vertical = 竖向、开口朝上下 */
export type Orientation = "horizontal" | "vertical";

/** 毒气发生器的八个蔓延方向 */
export type Direction8 =
  | "up"
  | "down"
  | "left"
  | "right"
  | "upLeft"
  | "upRight"
  | "downLeft"
  | "downRight";

/** 一个棋子 */
export interface Piece {
  type: PieceType;
  /** 屏障为 null（双方共用），其余为所属阵营 */
  owner: Player | null;
  /** 血量：要塞 2 点，其余 1 点 */
  hp: number;
  /** 要塞编号：本局己方第几个要塞（从 1 开始） */
  serial?: number;
  /** 炮兵开口朝向 */
  orientation?: Orientation;
  /** 毒气发生器开口朝向 */
  facing?: Direction8;
  /** 要塞是否已经展开过（只能展开一次） */
  expanded?: boolean;
  /** 该发生器已经生成的全部毒气格（按生成顺序；转向后旧方向仍保留在这里） */
  gasCells?: Coord[];
  /** 当前开口方向已经蔓延过的格子（转向时清空，旧方向的毒气不受影响） */
  gasPath?: Coord[];
  /** 蔓延被要塞挡住或已达 5 格 */
  gasBlocked?: boolean;
  /** 上一时刻是否处于「能蔓延」状态（用于识别「重新获得补给」的瞬间） */
  gasActive?: boolean;
  /** 蔓延已经停住（满格 / 撞要塞 / 出界）后的下一个己方回合才为真：此时才允许转向 */
  gasTurnReady?: boolean;
  /** 工兵升级发生的回合数：升级后的下一个己方回合才能随时爆炸 */
  upgradedAtTurn?: number;
}

/** 棋盘格：铁路是地形，可与棋子共存；毒气也是地形层 */
export interface Cell {
  railway: boolean;
  piece: Piece | null;
  /** 该格毒气由谁释放；null 表示没有毒气 */
  gas: Player | null;
  /** 毒气来自哪个发生器（"行,列"），用于转向/被毁后单独老化 */
  gasSource?: string;
  /** 毒气生成的全局顺序，越大越新；消散时先清最小的 */
  gasOrder?: number;
  /** 这团毒气已经「停止蔓延」（发生器转向、瘫痪或被毁），会按回合逐格消散 */
  gasStopped?: boolean;
}

export interface Coord {
  row: number;
  col: number;
}

export type Board = Cell[][];
