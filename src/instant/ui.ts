import {
  baseInfantryCells,
  coordKey,
  DIRECTION_DELTA,
  getCell,
  inBounds,
  isInfantryLike,
  makePiece,
} from "../game/board";
import { artilleryZoneCells, gasPathCells, isParalyzedByGas } from "../game/effects";
import { audio } from "../audio/engine";
import { music } from "../audio/music";
import { computeSupplyCells } from "../game/supply";
import type { BuildChoice, Coord, Direction8, Orientation, Piece, PieceType, Player } from "../game/types";
import { createPaletteIcon, createPieceIcon } from "../ui/icons";
import { renderMarkdown } from "../ui/markdown";
import rulesText from "../../rules.md?raw";
import {
  AP_RATE,
  ARTILLERY_COOLDOWN,
  BUILD_COST,
  BUILD_TIME,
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
  unitLimitReached,
} from "./engine";
import type { InstantState } from "./engine";

/** 即时制里可由侧栏触发的操作 */
export type InstantAction =
  | "fire"
  | "move"
  | "turn"
  | "upgrade"
  | "bomb"
  | "expand"
  | "demolish"
  | "cancel";

export interface InstantHandlers {
  onPalette: (choice: BuildChoice) => void;
  onCellClick: (coord: Coord) => void;
  onAction: (action: InstantAction) => void;
  onOrientation: (value: Orientation | Direction8) => void;
  onGasTurn: (facing: Direction8) => void;
  onPause: () => void;
  /** R31：时间流逝控制器，-1 减速 / +1 加速 */
  onSpeed: (delta: -1 | 1) => void;
  onRestart: () => void;
  /** R42：返回启动器主页 */
  onHome: () => void;
}

export interface InstantView {
  render: () => void;
  destroy: () => void;
}

const PALETTE: { choice: BuildChoice; label: string }[] = [
  { choice: "infantry", label: "步兵" },
  { choice: "barrier", label: "屏障" },
  { choice: "fortress", label: "要塞" },
  { choice: "artillery", label: "炮兵" },
  { choice: "poison", label: "毒气" },
  { choice: "railway", label: "铁路" },
];

const DIRECTION_LABEL: Record<Direction8, string> = {
  up: "↑",
  upRight: "↗",
  right: "→",
  downRight: "↘",
  down: "↓",
  downLeft: "↙",
  left: "←",
  upLeft: "↖",
};

interface ZoneView {
  fire: Set<string>;
  gas: Set<string>;
  firePlayer: Player | null;
}

const RAIL_SIDES: { name: "up" | "down" | "left" | "right"; dr: number; dc: number }[] = [
  { name: "up", dr: -1, dc: 0 },
  { name: "down", dr: 1, dc: 0 },
  { name: "left", dr: 0, dc: -1 },
  { name: "right", dr: 0, dc: 1 },
];

const JOB_LABEL: Record<string, string> = {
  build: "建造",
  upgrade: "升级",
  expand: "展开",
  demolish: "拆除",
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function sameCoord(a: Coord, b: Coord): boolean {
  return a.row === b.row && a.col === b.col;
}

function sideName(player: Player): string {
  return player === "red" ? "红方" : "蓝方";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 单位冷却条：返回剩余比例（0 表示已就绪） */
function cooldownOf(
  state: InstantState,
  _coord: Coord,
  piece: Piece,
): { fraction: number; label: string } | null {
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
  if (!Number.isFinite(remain) || remain <= 0 || total <= 0) return null;
  const ratio = clamp(1 - remain / total, 0, 1);
  const seconds = Math.ceil(remain / 100) / 10;
  return { fraction: ratio, label: seconds.toFixed(1) + "s" };
}

export function mountInstant(
  root: HTMLElement,
  state: InstantState,
  handlers: InstantHandlers,
): InstantView {
  root.innerHTML = "";
  const wrapper = el("div", "app instant");
  const layout = el("div", "layout");
  const viewport = el("div", "board-viewport");
  const boardEl = el("div", "board instant-board");
  const side = el("aside", "side instant-side");
  // R42：侧栏每 100ms 重绘会让鼠标下的按钮闪烁，这里缓存结构签名，只原地更新数字
  let sideSignature = "";
  let selectionNoteEl: HTMLElement | null = null;
  let apValueEl: HTMLElement | null = null;
  let apFillEl: HTMLElement | null = null;
  let pauseEl: HTMLButtonElement | null = null;
  let speedEl: HTMLElement | null = null;
  let slowerEl: HTMLButtonElement | null = null;
  let fasterEl: HTMLButtonElement | null = null;
  let infoEl: HTMLElement | null = null;
  viewport.append(boardEl);
  layout.append(viewport, side);
  wrapper.append(layout);
  root.append(wrapper);

  // 缩放：和回合制共用同一套滚轮 / 双指逻辑
  const MIN_ZOOM = 0.6;
  const MAX_ZOOM = 2.5;
  let zoom = 1;
  let pinchStartDistance = 0;
  let pinchStartZoom = 1;
  let pinching = false;
  let suppressClick = false;
  let suppressTimer = 0;
  const touchPoints = new Map<number, { x: number; y: number }>();
  boardEl.dataset.zoom = "1";
  let alive = true;

  function applyZoom(next: number, clientX?: number, clientY?: number): void {
    const target = clamp(next, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(target - zoom) < 0.001) return;
    const oldZoom = zoom;
    const boardRect = boardEl.getBoundingClientRect();
    const viewportRect = viewport.getBoundingClientRect();
    const anchorX =
      clientX !== undefined && clientX >= boardRect.left && clientX <= boardRect.right
        ? clientX
        : viewportRect.left + viewportRect.width / 2;
    const anchorY =
      clientY !== undefined && clientY >= boardRect.top && clientY <= boardRect.bottom
        ? clientY
        : viewportRect.top + viewportRect.height / 2;
    const relativeX = anchorX - boardRect.left;
    const relativeY = anchorY - boardRect.top;
    zoom = target;
    boardEl.style.setProperty("--zoom", target.toFixed(3));
    boardEl.dataset.zoom = target.toFixed(2);
    requestAnimationFrame(() => {
      if (!alive) return;
      const nextRect = boardEl.getBoundingClientRect();
      const scale = target / oldZoom;
      viewport.scrollLeft += nextRect.left + relativeX * scale - anchorX;
      viewport.scrollTop += nextRect.top + relativeY * scale - anchorY;
    });
  }

  viewport.addEventListener(
    "wheel",
    (event) => {
      // 3D 模式下滚轮由 WebGL 场景接管
      if (viewport.closest(".app.use-3d") !== null) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      applyZoom(zoom * Math.exp(-delta * 0.0015), event.clientX, event.clientY);
    },
    { passive: false },
  );

  function pinchInfo(): { distance: number; centerX: number; centerY: number } {
    const points = [...touchPoints.values()];
    if (points.length < 2) return { distance: 0, centerX: 0, centerY: 0 };
    const a = points[0]!;
    const b = points[1]!;
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      centerX: (a.x + b.x) / 2,
      centerY: (a.y + b.y) / 2,
    };
  }

  viewport.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    // 3D 模式下双指由 WebGL 场景接管
    if (viewport.closest(".app.use-3d") !== null) return;
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.size === 2) {
      pinching = true;
      suppressClick = true;
      const info = pinchInfo();
      pinchStartDistance = Math.max(1, info.distance);
      pinchStartZoom = zoom;
    }
  });
  const onWindowPointerMove = (event: PointerEvent): void => {
    if (!touchPoints.has(event.pointerId)) return;
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!pinching || touchPoints.size !== 2) return;
    const info = pinchInfo();
    applyZoom(pinchStartZoom * (info.distance / pinchStartDistance), info.centerX, info.centerY);
  };
  window.addEventListener("pointermove", onWindowPointerMove);
  const endPointer = (event: PointerEvent): void => {
    if (!touchPoints.delete(event.pointerId)) return;
    if (touchPoints.size < 2) pinching = false;
    if (!suppressClick) return;
    window.clearTimeout(suppressTimer);
    suppressTimer = window.setTimeout(() => {
      suppressClick = false;
    }, 350);
  };
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);
  viewport.addEventListener(
    "click",
    (event) => {
      if (!suppressClick) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

  // R31：真人按压通常持续 80–150ms，而 render() 每帧都会把 boardEl / side 整棵重建；
  // 按下与抬起落在两个已经移除的不同节点上时，浏览器不再派发 click，界面看起来毫无反应。
  // 这里在稳定容器 wrapper 上加一层手势补偿：把一次按压翻译成一次正常的 click 派发，
  // 并吞掉原生 click，保证一次手势只触发一次动作。
  let tapStart: { pointerId: number; x: number; y: number; at: number } | null = null;
  let swallowNativeClick = false;
  let replayingClick = false;
  wrapper.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      tapStart = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, at: performance.now() };
      swallowNativeClick = false;
    },
    true,
  );
  wrapper.addEventListener(
    "pointerup",
    (event) => {
      const start = tapStart;
      tapStart = null;
      if (start === null || start.pointerId !== event.pointerId) return;
      if (pinching || suppressClick) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
      if (performance.now() - start.at > 700) return;
      // 抬起时取「当帧」的节点：按下时的节点已经随上一帧 render() 被移除
      const node = document.elementFromPoint(event.clientX, event.clientY);
      if (node === null) return;
      if (node.closest(".cell") === null && node.closest("button") === null) return;
      swallowNativeClick = true;
      replayingClick = true;
      node.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          clientX: event.clientX,
          clientY: event.clientY,
        }),
      );
      replayingClick = false;
    },
    true,
  );
  wrapper.addEventListener(
    "pointercancel",
    () => {
      tapStart = null;
      swallowNativeClick = false;
    },
    true,
  );
  wrapper.addEventListener(
    "click",
    (event) => {
      if (!swallowNativeClick || replayingClick) return;
      swallowNativeClick = false;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );

  // 毒气消散动画：记住上一帧的毒气格，消失后在原格淡出 0.5 秒
  let previousGas = new Set<string>();
  // 迷雾消散：上一帧被盖住、这一帧露出来的格子淡出 0.5 秒
  let previousFog = new Set<string>();
  const fogFadeUntil = new Map<string, number>();
  const fadeUntil = new Map<string, number>();

  let rulesOverlay: HTMLElement | null = null;
  function openRules(): void {
    if (rulesOverlay !== null) return;
    audio.playNote();
    const overlay = el("div", "rules-overlay");
    overlay.dataset.uiSound = "true";
    const card = el("div", "rules-card");
    const head = el("div", "rules-head");
    head.append(el("div", "rules-title", "游戏规则"));
    const close = el("button", "rules-close", "×");
    close.addEventListener("click", () => {
      audio.playNote();
      overlay.remove();
      rulesOverlay = null;
    });
    head.append(close);
    const body = el("div", "rules-body");
    body.append(renderMarkdown(rulesText));
    card.append(head, body);
    overlay.append(card);
    overlay.addEventListener("click", (event) => {
      if (event.target !== overlay) return;
      audio.playNote();
      overlay.remove();
      rulesOverlay = null;
    });
    wrapper.append(overlay);
    rulesOverlay = overlay;
  }

  /** 当前操作模式下要标出来的目标格 */
  function highlightKeys(): Set<string> {
    const result = new Set<string>();
    if (state.selected === null) {
      if (state.mode === "place" && state.placeChoice !== null) {
        for (const coord of placeableCells(state, state.humanSide, state.placeChoice)) {
          result.add(coordKey(coord));
        }
      }
      return result;
    }
    if (state.mode === "fire") {
      for (const coord of fireTargets(state, state.selected)) result.add(coordKey(coord));
    } else if (state.mode === "move") {
      for (const coord of moveTargets(state, state.selected)) result.add(coordKey(coord));
    } else if (state.mode === "demolish") {
      for (const coord of demolishTargets(state, state.selected)) result.add(coordKey(coord));
    }
    return result;
  }

  function renderCell(
    state: InstantState,
    coord: Coord,
    supply: Set<string>,
    targets: Set<string>,
    zones: ZoneView,
    now: number,
  ): HTMLElement {
    const cell = getCell(state.board, coord.row, coord.col);
    const key = coordKey(coord);
    const node = el("div", "cell");
    node.dataset.row = String(coord.row);
    node.dataset.col = String(coord.col);

    const fogged =
      state.fog &&
      !supply.has(key) &&
      !(cell.piece !== null && cell.piece.owner !== null && cell.piece.owner === state.humanSide);
    if (fogged) {
      node.classList.add("fog");
      node.append(el("div", "fog-cover"));
      return node;
    }

    const fogFadeEnd = fogFadeUntil.get(key);
    if (fogFadeEnd !== undefined && fogFadeEnd > now) {
      const overlay = el("div", "fog-fade");
      overlay.style.opacity = String(Math.max(0, Math.min(1, (fogFadeEnd - now) / 500)));
      node.append(overlay);
    }

    if (cell.gas) node.classList.add("gas-filled");
    if (zones.gas.has(key)) node.classList.add("zone-gas");
    if (zones.firePlayer !== null && zones.fire.has(key)) node.classList.add("fire-" + zones.firePlayer);
    // 毒气刚消失的格子：按剩余时间做透明度，避免每帧重建时动画重新开始
    const fadeEnd = fadeUntil.get(key);
    if (!cell.gas && fadeEnd !== undefined && fadeEnd > now) {
      const overlay = el("div", "gas-fade");
      overlay.style.opacity = String(clamp((fadeEnd - now) / 500, 0, 1));
      node.append(overlay);
    }

    if (cell.railway) {
      node.classList.add("railway");
      let linked = 0;
      for (const info of RAIL_SIDES) {
        const nr = coord.row + info.dr;
        const nc = coord.col + info.dc;
        if (!inBounds(nr, nc)) continue;
        if (!getCell(state.board, nr, nc).railway) continue;
        node.append(el("div", "rail-seg rail-" + info.name));
        linked += 1;
      }
      if (linked === 0) {
        node.append(el("div", "rail-seg rail-left"));
        node.append(el("div", "rail-seg rail-right"));
      }
      node.append(el("div", "rail-dot"));
    }

    if (targets.has(key)) node.classList.add(state.mode === "place" ? "hint" : "target");
    if (
      (state.selected !== null && sameCoord(state.selected, coord)) ||
      (state.pendingPlace !== null && sameCoord(state.pendingPlace, coord))
    ) {
      node.classList.add("picked");
    }

    // 正在进行的建造 / 升级 / 展开 / 拆除：画进度条，单位完成前不出现
    const job = state.jobs.find((item) => coordKey(item.coord) === key);
    if (job) {
      const total = Math.max(1, job.finish - job.start);
      const ratio = clamp((state.time - job.start) / total, 0, 1);
      const box = el("div", "job");
      box.append(el("div", "job-label", JOB_LABEL[job.kind] ?? "作业"));
      const track = el("div", "job-track");
      const fill = el("div", "job-fill");
      fill.style.width = (ratio * 100).toFixed(0) + "%";
      track.append(fill);
      box.append(track);
      node.append(box);
      // 建造中的格子：显示半透明棋子，暂停时进度停在 0%
      if (job.kind === "build" && job.choice && job.choice !== "railway" && !cell.piece) {
        const ghostPiece = makePiece(job.choice as PieceType, job.owner);
        if (job.choice === "artillery") ghostPiece.orientation = job.orientation ?? "horizontal";
        if (job.choice === "poison") ghostPiece.facing = job.facing ?? "up";
        const ghostNode = el("span", "piece job-ghost " + job.owner);
        ghostNode.append(createPieceIcon(ghostPiece));
        node.append(ghostNode);
      }
    }

    if (cell.piece) {
      const piece = cell.piece;
      const holder = el("span", "piece");
      holder.classList.add(piece.type === "barrier" || piece.owner === null ? "neutral" : piece.owner);
      if (isParalyzedByGas(cell)) holder.classList.add("paralyzed");
      if (piece.type !== "barrier" && piece.owner !== null && !supply.has(key)) holder.classList.add("cutoff");
      if (piece.type === "fortress" && piece.hp < 2) holder.classList.add("damaged");
      if (
        piece.owner !== null &&
        isInfantryLike(piece) &&
        baseInfantryCells(piece.owner).some((item) => sameCoord(item, coord))
      ) {
        holder.classList.add("base");
      }
      holder.append(createPieceIcon(piece));
      node.append(holder);

      const cooldown = cooldownOf(state, coord, piece);
      if (cooldown !== null) {
        const bar = el("div", "cooldown");
        bar.title = "冷却 " + cooldown.label;
        bar.setAttribute("aria-label", "冷却 " + cooldown.label);
        const fill = el("div", "cooldown-fill");
        fill.style.width = (cooldown.fraction * 100).toFixed(0) + "%";
        bar.append(fill);
        node.append(bar);
      }
      if (artilleryReady(state, coord) || gasTurnReady(state, coord)) {
        node.append(el("span", "ready-dot"));
      }
    }

    node.addEventListener("click", () => handlers.onCellClick(coord));
    return node;
  }

  function button(label: string, className: string, onClick: () => void, action?: string): HTMLButtonElement {
    const node = el("button", className, label);
    if (action) node.dataset.action = action;
    node.addEventListener("click", onClick);
    return node;
  }

  function renderStatus(state: InstantState): HTMLElement {
    const box = el("div", "panel instant-status");
    const title = el("div", "panel-title");
    title.append(el("span", "instant-mode", "即时制"), el("span", "instant-side-name", " · " + sideName(state.humanSide)));
    box.append(title);
    const apRow = el("div", "ap-row");
    const apValue = el("span", "ap-value", state.ap.toFixed(1));
    apValue.dataset.role = "ap-value";
    apValueEl = apValue;
    apRow.append(
      apValue,
      el("span", "ap-unit", "行动点"),
      el("span", "ap-rate", "+" + AP_RATE[state.tier].toFixed(1) + " / 秒"),
    );
    box.append(apRow);
    const track = el("div", "ap-track");
    const fill = el("div", "ap-fill");
    fill.dataset.role = "ap-fill";
    apFillEl = fill;
    // 行动点没有上限，进度条只按 4 点做视觉参考；数值以左侧为准
    fill.style.width = (clamp(state.ap / 4, 0, 1) * 100).toFixed(0) + "%";
    track.append(fill);
    box.append(track);
    // R31：行动点档位从抽签页移进对局，和暂停合成一个时间流逝控制器
    const flow = el("div", "flow-control");
    const slower = button("<", "action-button flow-button", () => handlers.onSpeed(-1), "slower");
    slower.disabled = state.tier <= 0;
    slower.dataset.role = "slower";
    slowerEl = slower;
    const faster = button(">", "action-button flow-button", () => handlers.onSpeed(1), "faster");
    faster.disabled = state.tier >= 2;
    faster.dataset.role = "faster";
    fasterEl = faster;
    const pause = button(state.paused ? "继续" : "暂停", "action-button primary", () => handlers.onPause(), "pause");
    pause.dataset.role = "pause";
    pauseEl = pause;
    const speed = el("span", "flow-speed", AP_RATE[state.tier].toFixed(1) + " 点/秒");
    speed.dataset.role = "flow-speed";
    speedEl = speed;
    flow.append(slower, pause, faster, speed);
    box.append(flow);
    const row = el("div", "panel-row");
    row.append(
      button("返回主页", "action-button ghost", () => handlers.onHome(), "home"),
      button("退出", "action-button ghost", () => handlers.onRestart(), "restart"),
      button("查看规则", "action-button ghost", () => openRules(), "rules"),
      music.button(),
    );
    box.append(row);
    const info = el("div", "instant-hint", "");
    info.dataset.role = "instant-info";
    infoEl = info;
    box.append(info);
    if (state.paused) {
      const pending = state.queue.filter((command) => command.player === state.humanSide);
      if (pending.length > 0) {
        const list = el("div", "queue-list");
        list.append(el("div", "queue-title", "待执行（" + pending.length + "）"));
        for (const command of pending) list.append(el("div", "queue-item", command.label));
        box.append(list);
      }
    }
    return box;
  }

  function renderPalette(state: InstantState): HTMLElement {
    const box = el("div", "palette");
    for (const item of PALETTE) {
      const cost = BUILD_COST[item.choice];
      const node = el("button", "palette-item");
      node.dataset.choice = item.choice;
      node.append(createPaletteIcon(item.choice));
      node.append(el("span", "palette-text", item.label));
      node.append(el("span", "palette-cost", cost + " 点"));
      if (state.ap + 1e-9 < cost || unitLimitReached(state, state.humanSide, item.choice, true)) {
        node.classList.add("disabled");
      }
      if (state.mode === "place" && state.placeChoice === item.choice) node.classList.add("active");
      node.addEventListener("click", () => handlers.onPalette(item.choice));
      box.append(node);
    }
    return box;
  }

  function renderCounts(state: InstantState): HTMLElement {
    const box = el("div", "counts");
    for (const player of ["red", "blue"] as Player[]) {
      const pieces = state.board.flat().filter((cell) => cell.piece && cell.piece.owner === player).map((cell) => cell.piece!);
      const artillery = pieces.filter((piece) => piece.type === "artillery").length;
      const poison = pieces.filter((piece) => piece.type === "poison").length;
      const row = el("div", "count-row");
      row.append(
        el("span", "count-label" + (player === state.humanSide ? " mine" : ""), sideName(player)),
        el("span", "count-value " + player, "炮 " + artillery + "/3"),
        el("span", "count-value " + player, "毒 " + poison + "/3"),
      );
      box.append(row);
    }
    return box;
  }

  function renderPlaceOrientation(state: InstantState): HTMLElement | null {
    const anchor = state.pendingPlace;
    const kind = state.placeChoice;
    if (anchor === null || (kind !== "artillery" && kind !== "poison")) return null;
    const rows = state.rows;
    const cols = state.board[0]?.length ?? 8;
    const layer = el("div", "orient-layer");
    layer.append(el("div", "orient-tip", "选择朝向"));

    const put = (dr: number, dc: number, label: string, value: Orientation | Direction8, title: string): void => {
      let row = anchor.row + dr;
      let col = anchor.col + dc;
      if (!inBounds(row, col)) {
        row = anchor.row - dr;
        col = anchor.col - dc;
      }
      const node = el("button", "orient-arrow", label);
      node.dataset.orientation = value;
      node.title = title;
      node.style.left = ((col - 0.5) / cols) * 100 + "%";
      node.style.top = ((row - 0.5) / rows) * 100 + "%";
      node.addEventListener("click", () => handlers.onOrientation(value));
      layer.append(node);
    };

    if (kind === "artillery") {
      put(0, -1, "↔", "horizontal", "横向：左右开火");
      put(0, 1, "↔", "horizontal", "横向：左右开火");
      put(-1, 0, "↕", "vertical", "纵向：上下开火");
      put(1, 0, "↕", "vertical", "纵向：上下开火");
    } else {
      for (const key of Object.keys(DIRECTION_DELTA) as Direction8[]) {
        const delta = DIRECTION_DELTA[key];
        put(delta.dr, delta.dc, DIRECTION_LABEL[key], key, "向这个方向蔓延");
      }
    }

    const cancel = el("button", "orient-cancel", "×");
    cancel.title = "取消放置";
    cancel.style.left = ((anchor.col - 0.5) / cols) * 100 + "%";
    cancel.style.top = ((anchor.row - 0.5) / rows) * 100 + "%";
    cancel.addEventListener("click", () => handlers.onAction("cancel"));
    layer.append(cancel);
    return layer;
  }

  /** 选中单位面板里的说明文字；会随冷却时间原地刷新 */
  function selectionNote(text: string): HTMLElement {
    const node = el("div", "panel-note", text);
    node.dataset.role = "selection-note";
    selectionNoteEl = node;
    return node;
  }

  function selectionNoteText(state: InstantState): string | null {
    const coord = state.selected;
    const piece = coord === null ? null : pieceAt(state, coord);
    if (piece === null || coord === null) return null;
    const cooldown = cooldownOf(state, coord, piece);
    const suffix = cooldown === null ? "" : "（剩余 " + cooldown.label + "）";
    if (piece.type === "artillery") {
      return artilleryReady(state, coord) ? "已就绪，可开炮" : "装填 / 冷却中" + suffix;
    }
    if (piece.type === "poison") {
      return gasTurnReady(state, coord)
        ? "毒气已停住，可转向"
        : piece.gasBlocked
          ? "毒气停住，等待转向冷却" + suffix
          : "持续蔓延中" + suffix;
    }
    return null;
  }

  /** 选中单位 / 建造模式的操作面板 */
  function renderSelection(state: InstantState): HTMLElement {
    const box = el("div", "panel instant-selection");
    if (state.mode === "place" && state.placeChoice !== null) {
      box.append(el("div", "panel-title", "放置" + PALETTE.find((item) => item.choice === state.placeChoice)!.label));
      box.append(selectionNote("消耗 " + BUILD_COST[state.placeChoice] + " 点 · 建造 " + BUILD_TIME[state.placeChoice] / 1000 + " 秒"));
      return box;
    }

    const selected = state.selected === null ? null : pieceAt(state, state.selected);
    if (selected === null) {
      box.append(el("div", "panel-title", "操作"));
      box.append(selectionNote(state.mode === "fire" ? "点红色高亮格开炮" : state.mode === "move" ? "点高亮格沿铁路移动" : state.mode === "demolish" ? "点高亮格拆除" : "点自己的棋子，或从上方选择建造"));
      return box;
    }

    const coord = state.selected!;
    const cell = getCell(state.board, coord.row, coord.col);
    const piece = selected;
    const names: Record<string, string> = {
      infantry: "步兵",
      sapper: "工兵",
      artillery: "炮兵",
      poison: "毒气发生器",
      fortress: "要塞",
      barrier: "屏障",
    };
    box.append(el("div", "panel-title", sideName(piece.owner ?? state.humanSide) + " · " + (names[piece.type] ?? piece.type)));
    const cooldown = cooldownOf(state, coord, piece);
    const cooldownSuffix = cooldown === null ? "" : "（剩余 " + cooldown.label + "）";
    if (piece.type === "artillery") {
      box.append(selectionNote(artilleryReady(state, coord) ? "已就绪，可开炮" : "装填 / 冷却中" + cooldownSuffix));
    } else if (piece.type === "poison") {
      box.append(selectionNote(gasTurnReady(state, coord) ? "毒气已停住，可转向" : piece.gasBlocked ? "毒气停住，等待转向冷却" + cooldownSuffix : "持续蔓延中" + cooldownSuffix));
    } else if (piece.type === "sapper") {
      box.append(selectionNote("永久不能移动 · 拆除一格需要 3 秒" + (cooldown === null ? "" : " · 爆炸冷却 " + cooldown.label)));
    } else if (piece.type === "fortress") {
      box.append(selectionNote(piece.expanded ? "已经展开过" : clockOf(state, piece).builtAt + FORTRESS_READY_DELAY <= state.time ? "可以展开" : "建成 10 秒后才能展开" + cooldownSuffix));
    }
    if (cell.gas && piece.type !== "barrier") box.append(el("div", "panel-note warn", "被毒气覆盖，暂时无法行动"));

    const row = el("div", "panel-row");
    if (piece.type === "artillery") {
      // R34：开炮改为直接点目标格，不再给按钮
      if (artilleryReady(state, coord)) row.append(button("转向", "action-button ghost", () => handlers.onAction("turn"), "turn"));
      if (moveTargets(state, coord).length > 0) row.append(button("沿铁路移动", "action-button ghost", () => handlers.onAction("move"), "move"));
    } else if (piece.type === "infantry") {
      if (moveTargets(state, coord).length > 0) row.append(button("沿铁路移动", "action-button ghost", () => handlers.onAction("move"), "move"));
      row.append(button("爆炸（0 点）", "action-button ghost", () => handlers.onAction("bomb"), "bomb"));
      if (state.ap + 1e-9 >= 4) row.append(button("升级工兵（4 点）", "action-button", () => handlers.onAction("upgrade"), "upgrade"));
    } else if (piece.type === "sapper") {
      if (demolishTargets(state, coord).length > 0) row.append(button("拆除", "action-button ghost", () => handlers.onAction("demolish"), "demolish"));
      row.append(button("爆炸（0 点）", "action-button ghost", () => handlers.onAction("bomb"), "bomb"));
    } else if (piece.type === "fortress") {
      if (!piece.expanded) {
        // 未就绪 / 点数不足也显示按钮，用禁用态告诉玩家差什么，而不是看起来没有选项
        const canExpand = clockOf(state, piece).builtAt + FORTRESS_READY_DELAY <= state.time && state.ap + 1e-9 >= 2;
        const expandButton = button("展开（2 点）", "action-button", () => handlers.onAction("expand"), "expand");
        expandButton.disabled = !canExpand;
        row.append(expandButton);
      }
    } else if (piece.type === "poison") {
      if (gasTurnReady(state, coord)) {
        for (const dir of Object.keys(DIRECTION_LABEL) as Direction8[]) {
          const node = button("转向 " + DIRECTION_LABEL[dir], "action-button direction", () => handlers.onGasTurn(dir));
          node.dataset.orientation = dir;
          row.append(node);
        }
      }
    }
    if (row.childElementCount > 0) box.append(row);
    return box;
  }

  function renderWinner(state: InstantState): void {
    const existing = wrapper.querySelector(".result-overlay");
    if (state.winner === null) {
      existing?.remove();
      return;
    }
    if (existing !== null) return;
    const overlay = el("div", "result-overlay");
    const card = el("div", "result-card");
    card.append(el("div", "result-title", sideName(state.winner) + "获胜！"));
    card.append(button("再来一局", "action-button primary", () => handlers.onRestart()));
    overlay.append(card);
    wrapper.append(overlay);
  }

  function render(): void {
    const now = performance.now();
    const supply = computeSupplyCells(state.board, state.humanSide);
    // 统计刚消失的毒气格，留 0.5 秒做消散动画
    const currentGas = new Set<string>();
    for (let row = 1; row <= state.rows; row++) {
      for (let col = 1; col <= state.board[0].length; col++) {
        if (getCell(state.board, row, col).gas) currentGas.add(row + "," + col);
      }
    }
    for (const key of previousGas) {
      if (!currentGas.has(key)) fadeUntil.set(key, now + 500);
    }
    previousGas = currentGas;

    // 统计这一帧的迷雾格；刚露出来的格子留 0.5 秒做消散动画
    const currentFog = new Set<string>();
    for (let row = 1; row <= state.rows; row++) {
      for (let col = 1; col <= state.board[0].length; col++) {
        const cell = getCell(state.board, row, col);
        const key = row + "," + col;
        const fogged =
          state.fog && !supply.has(key) && !(cell.piece !== null && cell.piece.owner === state.humanSide);
        if (fogged) currentFog.add(key);
      }
    }
    for (const key of previousFog) {
      if (!currentFog.has(key)) fogFadeUntil.set(key, now + 500);
    }
    previousFog = currentFog;

    const rows = state.rows;
    const cols = state.board[0]?.length ?? 8;
    boardEl.style.setProperty("--rows", String(rows));
    boardEl.style.setProperty("--cols", String(cols));
    boardEl.innerHTML = "";
    const targets = highlightKeys();
    const zones: ZoneView = { fire: new Set<string>(), gas: new Set<string>(), firePlayer: null };
    const selectedCoord = state.selected;
    const selectedCell = selectedCoord === null ? null : getCell(state.board, selectedCoord.row, selectedCoord.col);
    const zonePiece = selectedCell?.piece ?? null;
    if (
      selectedCoord !== null &&
      selectedCell !== null &&
      zonePiece !== null &&
      zonePiece.owner === state.humanSide &&
      supply.has(coordKey(selectedCoord)) &&
      !isParalyzedByGas(selectedCell)
    ) {
      zones.firePlayer = zonePiece.owner;
      if (zonePiece.type === "artillery") {
        for (const zone of artilleryZoneCells(state.board, selectedCoord, zonePiece.orientation)) {
          zones.fire.add(coordKey(zone));
        }
      } else if (zonePiece.type === "poison") {
        for (const path of gasPathCells(state.board, selectedCoord, zonePiece)) {
          zones.gas.add(coordKey(path));
        }
      }
    }
    for (let row = 1; row <= rows; row++) {
      for (let col = 1; col <= cols; col++) {
        boardEl.append(renderCell(state, { row, col }, supply, targets, zones, now));
      }
    }
    const orientLayer = renderPlaceOrientation(state);
    if (orientLayer !== null) boardEl.append(orientLayer);

    wrapper.classList.toggle("paused", state.paused);
    // 只有结构变化才重建侧栏，行动点等数值原地更新，避免鼠标下的按钮每 100ms 被替换
    const selectedPiece = state.selected === null ? null : pieceAt(state, state.selected);
    const shadeCoord = state.selected;
    const cooldown = selectedPiece === null || shadeCoord === null ? null : cooldownOf(state, shadeCoord, selectedPiece);
    const signature = JSON.stringify({
      mode: state.mode,
      placeChoice: state.placeChoice,
      pendingPlace: state.pendingPlace,
      selected: state.selected,
      paused: state.paused,
      tier: state.tier,
      winner: state.winner,
      message: "",
      messageOwner: null,
      queue: state.queue.map((command) => command.label),
      counts: [state.humanSide, state.botSide].map((player) => {
        const pieces = state.board.flat().filter((cell) => cell.piece !== null && cell.piece.owner === player);
        return [
          pieces.filter((cell) => cell.piece!.type === "artillery").length,
          pieces.filter((cell) => cell.piece!.type === "poison").length,
        ];
      }),
      selectedShape:
        selectedPiece === null || shadeCoord === null
          ? null
          : {
              type: selectedPiece.type,
              owner: selectedPiece.owner,
              expanded: selectedPiece.expanded === true,
              gasBlocked: selectedPiece.gasBlocked === true,
              gasTurnReady: gasTurnReady(state, shadeCoord),
              artilleryReady: artilleryReady(state, shadeCoord),
              cooldown: cooldown === null ? null : cooldown.label,
              moves: moveTargets(state, shadeCoord).length,
              demolish: demolishTargets(state, shadeCoord).length,
              expandReady:
                selectedPiece.type === "fortress" &&
                clockOf(state, selectedPiece).builtAt + FORTRESS_READY_DELAY <= state.time,
              canUpgrade: state.ap + 1e-9 >= 4,
            },
    });
    if (signature !== sideSignature || side.childElementCount === 0) {
      sideSignature = signature;
      side.innerHTML = "";
      side.append(
        renderStatus(state),
        renderPalette(state),
        renderCounts(state),
        renderSelection(state),
      );
    }
    // 原地刷新高频变化的数字与禁用态
    if (apValueEl !== null) apValueEl.textContent = state.ap.toFixed(1);
    if (apFillEl !== null) apFillEl.style.width = (clamp(state.ap / 4, 0, 1) * 100).toFixed(0) + "%";
    if (pauseEl !== null) pauseEl.textContent = state.paused ? "继续" : "暂停";
    if (speedEl !== null) speedEl.textContent = AP_RATE[state.tier].toFixed(1) + " 点/秒";
    if (slowerEl !== null) slowerEl.disabled = state.tier <= 0;
    if (fasterEl !== null) fasterEl.disabled = state.tier >= 2;
    const noteText = selectionNoteText(state);
    if (selectionNoteEl !== null && noteText !== null) selectionNoteEl.textContent = noteText;
    if (infoEl !== null) { const canSee = state.message !== "" && (state.messageOwner === null || state.messageOwner === state.humanSide); infoEl.textContent = canSee ? state.message : (state.paused ? "已暂停 · 可继续下指令，恢复后执行" : "空格暂停 / 继续，< / > 调整速度"); infoEl.className = canSee ? "message" : "instant-hint"; }
    for (const node of side.querySelectorAll<HTMLButtonElement>(".palette-item[data-choice]")) {
      const choice = node.dataset.choice as BuildChoice;
      if (choice === undefined) continue;
      const blocked = state.ap + 1e-9 < BUILD_COST[choice] || unitLimitReached(state, state.humanSide, choice, true);
      node.classList.toggle("disabled", blocked);
      node.classList.toggle("active", state.mode === "place" && state.placeChoice === choice);
    }
    renderWinner(state);
  }

  return {
    render,
    destroy(): void {
      alive = false;
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", endPointer);
      window.removeEventListener("pointercancel", endPointer);
      window.clearTimeout(suppressTimer);
      root.innerHTML = "";
    },
  };
}
