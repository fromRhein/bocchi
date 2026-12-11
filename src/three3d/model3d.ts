/** 把 2D 对局状态翻译成 3D 棋盘模型（只读，不改规则） */
import { DIRECTION_DELTA, baseInfantryCells, getCell } from "../game/board";
import { artilleryZoneCells, gasPathCells, isParalyzedByGas } from "../game/effects";
import { getHighlightCells, supplyView } from "../game/game";
import type { GameState } from "../game/game";
import { fortressProtectionCells } from "../game/rules";
import { computeSupplyCells, computeSupplyLinks } from "../game/supply";
import type { Coord, Direction8, Player } from "../game/types";
import { createModel, keyOf } from "./board3d";
import type { ArrowView, BoardModel, Key, LinkView } from "./board3d";
import {
  ARTILLERY_COOLDOWN,
  FORTRESS_READY_DELAY,
  GAS_INTERVAL,
  SAPPER_BOMB_COOLDOWN,
  artilleryReady,
  clockOf,
  demolishTargets,
  fireTargets,
  gasTurnReady,
  moveTargets,
  pieceAt,
  placeableCells,
} from "../instant/engine";
import type { InstantState } from "../instant/engine";

function keyOfCoord(coord: Coord): Key {
  return keyOf(coord.row, coord.col);
}

function coordListToKeys(list: Coord[]): Key[] {
  return list.map(keyOfCoord);
}

function foggedKeys(
  rows: number,
  cols: number,
  supply: Set<string>,
  viewer: Player,
  pieceAtCell: (key: Key) => { owner: Player | null } | null,
): Key[] {
  const result: Key[] = [];
  for (let row = 1; row <= rows; row += 1) {
    for (let col = 1; col <= cols; col += 1) {
      const key = keyOf(row, col);
      if (supply.has(key)) continue;
      const piece = pieceAtCell(key);
      if (piece !== null && piece.owner === viewer) continue;
      result.push(key);
    }
  }
  return result;
}

const ARTILLERY_ARROWS = (anchor: Key): ArrowView[] => [
  { anchor, dr: 0, dc: -1, value: "horizontal" },
  { anchor, dr: 0, dc: 1, value: "horizontal" },
  { anchor, dr: -1, dc: 0, value: "vertical" },
  { anchor, dr: 1, dc: 0, value: "vertical" },
];

const POISON_ARROWS = (anchor: Key): ArrowView[] =>
  (Object.keys(DIRECTION_DELTA) as Direction8[]).map((name) => ({
    anchor,
    dr: DIRECTION_DELTA[name].dr,
    dc: DIRECTION_DELTA[name].dc,
    value: name,
  }));

const CANCEL_ARROW = (anchor: Key): ArrowView => ({ anchor, dr: 0, dc: 0, value: "cancel" });

function orientationArrows(anchor: Key, kind: "artillery" | "poison"): ArrowView[] {
  return kind === "artillery" ? [...ARTILLERY_ARROWS(anchor), CANCEL_ARROW(anchor)] : [...POISON_ARROWS(anchor), CANCEL_ARROW(anchor)];
}

export interface TutorialHighlight {
  cell: Coord | null;
  arrow: string | null;
}

/** 回合制：迷雾观察者为人类方（未开迷雾时 null，双方全亮） */
export function buildTurnModel(
  state: GameState,
  fogViewer: Player | null,
  tutorial: TutorialHighlight | null = null,
): BoardModel {
  const rows = state.board.length;
  const cols = state.board[0]?.length ?? 8;
  const model = createModel(rows, cols);
  const supply = supplyView(state);
  const baseKeys = new Set(
    [...baseInfantryCells("red"), ...baseInfantryCells("blue")].map((coord) => keyOf(coord.row, coord.col)),
  );
  const viewer = fogViewer;
  const pieceAtKey = (key: Key): { owner: Player | null } | null => {
    const parts = key.split(",");
    const cell = getCell(state.board, Number(parts[0]), Number(parts[1]));
    return cell.piece === null ? null : { owner: cell.piece.owner };
  };
  const fogged = viewer === null ? [] : foggedKeys(rows, cols, supply[viewer], viewer, pieceAtKey);
  const foggedSet = new Set(fogged);
  model.fog = viewer !== null;
  model.viewer = viewer;
  model.fogged = fogged;

  for (let row = 1; row <= rows; row += 1) {
    for (let col = 1; col <= cols; col += 1) {
      const key = keyOf(row, col);
      if (foggedSet.has(key)) continue;
      const cell = getCell(state.board, row, col);
      if (cell.railway) model.railway.push(key);
      if (cell.gas) model.gasFilled.push(key);
      const piece = cell.piece;
      if (piece === null) continue;
      model.pieces.push({
        key,
        type: piece.type,
        owner: piece.owner,
        orientation: piece.orientation,
        facing: piece.facing,
        hp: piece.hp,
        serial: piece.serial === undefined ? undefined : String(piece.serial),
        expanded: piece.expanded === true,
        base: baseKeys.has(key),
        cutoff:
          piece.type !== "barrier" &&
          piece.owner !== null &&
          !supply[piece.owner].has(key),
      });
    }
  }

  const highlights = state.winner ? [] : getHighlightCells(state);
  if (state.aiming) model.targets = coordListToKeys(highlights);
  else model.hints = coordListToKeys(highlights);
  if (state.demolish) model.picked = state.demolish.cells.length > 0 ? keyOfCoord(state.demolish.cells[0]) : null;
  model.selected = state.menu === null ? null : keyOfCoord(state.menu.coord);
  model.aim = state.aiming === null ? null : keyOfCoord(state.aiming);
  model.moving = state.moving === null ? null : keyOfCoord(state.moving);
  model.placing = state.placingAt === null ? null : keyOfCoord(state.placingAt);
  model.placingType = state.placingType;
  model.turning = state.turning === null ? null : { key: keyOfCoord(state.turning.coord), kind: state.turning.kind };

  const unitCoord =
    state.aiming ?? state.menu?.coord ?? state.turning?.coord ?? state.moving ?? null;
  if (unitCoord !== null) {
    const unit = getCell(state.board, unitCoord.row, unitCoord.col).piece;
    if (unit !== null) {
      const key = keyOfCoord(unitCoord);
      if (unit.type === "artillery") {
        const zone = coordListToKeys(artilleryZoneCells(state.board, unitCoord, unit.orientation));
        if (unit.owner === "red") model.fireRed = zone;
        else if (unit.owner === "blue") model.fireBlue = zone;
      } else if (unit.type === "poison") {
        const cell = getCell(state.board, unitCoord.row, unitCoord.col);
        const lit = unit.owner === null ? false : supply[unit.owner].has(key);
        if (lit && !isParalyzedByGas(cell)) {
          model.gasZone = coordListToKeys(gasPathCells(state.board, unitCoord, unit));
        }
      }
    }
  }

  model.protectionRed = [...fortressProtectionCells(state.board, "red", supply.red)];
  model.protectionBlue = [...fortressProtectionCells(state.board, "blue", supply.blue)];

  // 黄点：本回合立刻能行动的单位（与 2D readyActionCells 同一套条件）
  if (!state.winner) {
    const lit = supply[state.currentPlayer];
    for (let row = 1; row <= rows; row += 1) {
      for (let col = 1; col <= cols; col += 1) {
        const cell = getCell(state.board, row, col);
        const piece = cell.piece;
        if (piece === null || piece.owner !== state.currentPlayer) continue;
        const key = keyOf(row, col);
        if (!lit.has(key) || isParalyzedByGas(cell)) continue;
        if (piece.type === "artillery") {
          if (
            state.firedArtillery.includes(key) ||
            state.movedArtillery.includes(key) ||
            state.deployedArtillery.includes(key) ||
            state.turnedArtillery.includes(key) ||
            state.resupplyLockedArtillery.includes(key)
          ) {
            continue;
          }
          if (artilleryZoneCells(state.board, { row, col }, piece.orientation).length > 0) model.ready.push(key);
          continue;
        }
        if (state.turnUsed) continue;
        if (piece.type === "poison" && piece.gasTurnReady) model.ready.push(key);
      }
    }
  }

  const links: LinkView[] = [];
  for (const link of computeSupplyLinks(state.board)) {
    if (viewer !== null && link.player !== viewer) continue;
    links.push({ player: link.player, from: keyOfCoord(link.from), to: keyOfCoord(link.to), kind: link.kind });
  }
  model.links = links;

  if (state.turning !== null) model.arrows = orientationArrows(keyOfCoord(state.turning.coord), state.turning.kind);
  else if (state.placingAt !== null && state.placingType !== null) {
    model.arrows = orientationArrows(keyOfCoord(state.placingAt), state.placingType);
  }

  if (tutorial !== null) {
    model.tutorialCell = tutorial.cell === null ? null : keyOfCoord(tutorial.cell);
    model.tutorialArrow = tutorial.arrow;
  }
  model.winner = state.winner;
  return model;
}

/** 即时制模型 */
export function buildInstantModel(state: InstantState): BoardModel {
  const rows = state.rows;
  const cols = state.board[0]?.length ?? 8;
  const model = createModel(rows, cols);
  const supply = computeSupplyCells(state.board, state.humanSide);
  const viewer = state.fog ? state.humanSide : null;
  const pieceAtKey = (key: Key): { owner: Player | null } | null => {
    const parts = key.split(",");
    const cell = getCell(state.board, Number(parts[0]), Number(parts[1]));
    return cell.piece === null ? null : { owner: cell.piece.owner };
  };
  const fogged = viewer === null ? [] : foggedKeys(rows, cols, supply, viewer, pieceAtKey);
  const foggedSet = new Set(fogged);
  model.fog = viewer !== null;
  model.viewer = viewer;
  model.fogged = fogged;

  for (let row = 1; row <= rows; row += 1) {
    for (let col = 1; col <= cols; col += 1) {
      const key = keyOf(row, col);
      if (foggedSet.has(key)) continue;
      const cell = getCell(state.board, row, col);
      if (cell.railway) model.railway.push(key);
      if (cell.gas) model.gasFilled.push(key);
      const piece = cell.piece;
      if (piece === null) continue;
      model.pieces.push({
        key,
        type: piece.type,
        owner: piece.owner,
        orientation: piece.orientation,
        facing: piece.facing,
        hp: piece.hp,
        serial: piece.serial === undefined ? undefined : String(piece.serial),
        expanded: piece.expanded === true,
        cutoff:
          piece.type !== "barrier" &&
          piece.owner !== null &&
          piece.owner === state.humanSide &&
          !supply.has(key),
      });
    }
  }

  const highlights = new Set<Key>();
  if (state.selected === null) {
    if (state.mode === "place" && state.placeChoice !== null) {
      for (const coord of placeableCells(state, state.humanSide, state.placeChoice)) highlights.add(keyOfCoord(coord));
    }
  } else if (state.mode === "fire") {
    for (const coord of fireTargets(state, state.selected)) highlights.add(keyOfCoord(coord));
  } else if (state.mode === "move") {
    for (const coord of moveTargets(state, state.selected)) highlights.add(keyOfCoord(coord));
  } else if (state.mode === "demolish") {
    for (const coord of demolishTargets(state, state.selected)) highlights.add(keyOfCoord(coord));
  }
  const highlightList = [...highlights];
  if (state.mode === "place") model.hints = highlightList;
  else model.targets = highlightList;

  model.selected = state.selected === null ? null : keyOfCoord(state.selected);
  model.placing = state.pendingPlace === null ? null : keyOfCoord(state.pendingPlace);
  model.placingType =
    state.pendingPlace !== null && (state.placeChoice === "artillery" || state.placeChoice === "poison")
      ? state.placeChoice
      : null;
  if (state.pendingPlace !== null) model.picked = keyOfCoord(state.pendingPlace);
  else if (state.selected !== null) model.picked = keyOfCoord(state.selected);

  const selectedCoord = state.selected;
  if (selectedCoord !== null) {
    const piece = pieceAt(state, selectedCoord);
    if (piece !== null && piece.type === "poison") {
      const cell = getCell(state.board, selectedCoord.row, selectedCoord.col);
      const lit = piece.owner !== null && computeSupplyCells(state.board, piece.owner).has(keyOfCoord(selectedCoord));
      if (lit && !isParalyzedByGas(cell)) {
        model.gasZone = coordListToKeys(gasPathCells(state.board, selectedCoord, piece));
      }
    }
  }

  for (const job of state.jobs) {
    if (job.choice === undefined || job.choice === "railway") continue;
    if (job.kind !== "build" && job.kind !== "upgrade") continue;
    const span = Math.max(1, job.finish - job.start);
    model.jobs.push({
      key: keyOfCoord(job.coord),
      type: job.choice,
      owner: job.owner,
      ratio: Math.max(0, Math.min(1, (state.time - job.start) / span)),
      orientation: job.orientation,
      facing: job.facing,
    });
  }

  for (let row = 1; row <= rows; row += 1) {
    for (let col = 1; col <= cols; col += 1) {
      const key = keyOf(row, col);
      if (foggedSet.has(key)) continue;
      const piece = getCell(state.board, row, col).piece;
      if (piece === null) continue;
      const coord = { row, col };
      if (artilleryReady(state, coord) || gasTurnReady(state, coord)) model.ready.push(key);
      const clock = clockOf(state, piece);
      let remain = 0;
      let total = 0;
      if (piece.type === "artillery") {
        remain = clock.readyAt - state.time;
        total = ARTILLERY_COOLDOWN;
      } else if (piece.type === "poison") {
        remain = (piece.gasBlocked ? clock.gasTurnAt : clock.nextGasAt) - state.time;
        total = GAS_INTERVAL;
      } else if (piece.type === "sapper" && piece.upgradedAtTurn !== undefined) {
        remain = clock.readyAt - state.time;
        total = SAPPER_BOMB_COOLDOWN;
      } else if (piece.type === "fortress" && !piece.expanded) {
        remain = clock.builtAt + FORTRESS_READY_DELAY - state.time;
        total = FORTRESS_READY_DELAY;
      }
      if (Number.isFinite(remain) && remain > 0 && total > 0) {
        model.cooldowns[key] = Math.max(0, Math.min(1, 1 - remain / total));
      }
    }
  }

  const links: LinkView[] = [];
  for (const link of computeSupplyLinks(state.board)) {
    if (viewer !== null && link.player !== viewer) continue;
    links.push({ player: link.player, from: keyOfCoord(link.from), to: keyOfCoord(link.to), kind: link.kind });
  }
  model.links = links;

  if (state.pendingPlace !== null && model.placingType !== null) {
    model.arrows = orientationArrows(keyOfCoord(state.pendingPlace), model.placingType);
  } else if (state.selected !== null && state.mode === "idle") {
    const piece = pieceAt(state, state.selected);
    if (piece !== null && piece.type === "poison" && gasTurnReady(state, state.selected)) {
      model.arrows = POISON_ARROWS(keyOfCoord(state.selected)).map((arrow) => ({ ...arrow, value: "gas:" + arrow.value }));
    }
  }

  model.winner = state.winner;
  return model;
}
