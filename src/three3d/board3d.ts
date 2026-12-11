/** 3D 棋盘模型：2D 状态转换后的统一中间层 */
export const CELL = 3.0;

export type Owner = "red" | "blue";
export type Key = string;

export interface PieceView {
  key: Key;
  type: "infantry" | "sapper" | "barrier" | "fortress" | "artillery" | "poison";
  owner: Owner | null;
  orientation?: "horizontal" | "vertical";
  facing?: string;
  hp: number;
  serial?: string;
  cutoff?: boolean;
  expanded?: boolean;
  /** 大本营步兵 */
  base?: boolean;
}

export interface JobView {
  key: Key;
  type: "infantry" | "sapper" | "barrier" | "fortress" | "artillery" | "poison";
  owner: Owner;
  ratio: number;
  orientation?: "horizontal" | "vertical";
  facing?: string;
}

export interface LinkView {
  player: Owner;
  from: Key;
  to: Key;
  kind: "supply" | "feed";
}

export interface ArrowView {
  anchor: Key;
  dr: number;
  dc: number;
  value: string;
}

export interface BoardModel {
  rows: number;
  cols: number;
  fog: boolean;
  viewer: Owner | null;
  pieces: PieceView[];
  railway: Key[];
  gasFilled: Key[];
  fogged: Key[];
  hints: Key[];
  targets: Key[];
  picked: Key | null;
  selected: Key | null;
  aim: Key | null;
  moving: Key | null;
  placing: Key | null;
  placingType: "artillery" | "poison" | null;
  turning: { key: Key; kind: "artillery" | "poison" } | null;
  fireRed: Key[];
  fireBlue: Key[];
  gasZone: Key[];
  protectionRed: Key[];
  protectionBlue: Key[];
  ready: Key[];
  links: LinkView[];
  jobs: JobView[];
  cooldowns: Record<Key, number>;
  arrows: ArrowView[];
  winner: Owner | null;
  /** 教学模式：要高亮的棋盘格与朝向按钮值 */
  tutorialCell: Key | null;
  tutorialArrow: string | null;
}

export function createModel(rows: number, cols: number): BoardModel {
  return {
    rows,
    cols,
    fog: false,
    viewer: null,
    pieces: [],
    railway: [],
    gasFilled: [],
    fogged: [],
    hints: [],
    targets: [],
    picked: null,
    selected: null,
    aim: null,
    moving: null,
    placing: null,
    placingType: null,
    turning: null,
    fireRed: [],
    fireBlue: [],
    gasZone: [],
    protectionRed: [],
    protectionBlue: [],
    ready: [],
    links: [],
    jobs: [],
    cooldowns: {},
    arrows: [],
    winner: null,
    tutorialCell: null,
    tutorialArrow: null,
  };
}

export function keyOf(row: number, col: number): Key {
  return row + "," + col;
}

export function parseKey(key: Key): { row: number; col: number } {
  const parts = key.split(",");
  return { row: Number(parts[0]), col: Number(parts[1]) };
}

export function worldOf(rows: number, cols: number, key: Key): { x: number; z: number } {
  const cell = parseKey(key);
  return {
    x: (cell.col - (cols + 1) / 2) * CELL,
    z: (cell.row - (rows + 1) / 2) * CELL,
  };
}

export function cellAt(rows: number, cols: number, x: number, z: number): Key | null {
  const col = Math.round(x / CELL + (cols + 1) / 2);
  const row = Math.round(z / CELL + (rows + 1) / 2);
  if (row < 1 || row > rows || col < 1 || col > cols) return null;
  return keyOf(row, col);
}
