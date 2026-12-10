import { getCell, makePiece } from "../game/board";
import type { GameState } from "../game/game";
import type { BuildChoice, Direction8, Orientation, PieceType, Player } from "../game/types";

/** 教学步骤要玩家操作的目标 */
type TutorialTarget =
  | { kind: "cell"; row: number; col: number }
  | { kind: "palette"; choice: BuildChoice }
  | { kind: "action"; action: string }
  | { kind: "orientation"; value: Orientation | Direction8 }
  | null;

interface TutorialStep {
  title: string;
  text: string;
  target: TutorialTarget;
  /** 进入这一步前先把棋盘摆成固定样子（不会替玩家操作） */
  setup?: (state: GameState) => void;
}

/** 教学局需要的宿主回调 */
export interface TutorialHost {
  getState: () => GameState;
  redraw: () => void;
  onFinished: () => void;
}

/** 把一回合的临时标记全部清空，让红方重新行动 */
function freshTurn(state: GameState): void {
  state.currentPlayer = "red";
  state.turnUsed = false;
  state.demolitionUsed = false;
  state.firedArtillery = [];
  state.movedArtillery = [];
  state.deployedArtillery = [];
  state.turnedArtillery = [];
  state.outOfSupplyArtillery = [];
  state.resupplyLockedArtillery = [];
  state.railsUsedThisTurn = 0;
  state.selectedPiece = null;
  state.menu = null;
  state.aiming = null;
  state.moving = null;
  state.placingAt = null;
  state.placingType = null;
  state.turning = null;
  state.demolish = null;
  state.message = "";
  state.buildNotice = null;
}

/** 直接摆一枚棋子（教学预置用，不走建造检查） */
function putPiece(
  state: GameState,
  type: PieceType,
  owner: Player,
  row: number,
  col: number,
  extra: Record<string, unknown> = {},
): void {
  const cell = getCell(state.board, row, col);
  cell.piece = Object.assign(makePiece(type, owner), extra);
}

/** 预置一格铁路 */
function putRail(state: GameState, row: number, col: number): void {
  const cell = getCell(state.board, row, col);
  cell.railway = true;
}

const STEPS: TutorialStep[] = [
  {
    title: "欢迎来到 BOCCHI",
    text: "这是一局固定流程的教学。你会亲手建造步兵、屏障、炮兵、要塞与毒气发生器，铺铁路、开炮、展开要塞、转向炮兵与毒气、升级工兵、爆破，并沿铁路移动炮兵。棋盘上闪动的格子和金色的箭头就是现在要操作的位置。",
    target: null,
  },
  {
    title: "第一步：选择要建造的单位",
    text: "左侧候选栏里每个按钮是一种建造。先选「步兵」——它是补给源，也是铺铁路和升级工兵的基础。",
    target: { kind: "palette", choice: "infantry" },
  },
  {
    title: "放下步兵",
    text: "大本营的步兵会向周围 8 格放出补给。所有棋子都必须建在己方补给范围内；步兵还要紧挨己方已补给的步兵或己方铁路。点这个闪动的格子。",
    target: { kind: "cell", row: 2, col: 2 },
  },
  {
    title: "选择屏障",
    text: "屏障不属于任何一方，不传导补给、也不能移动；它能挡住炮火。先选「屏障」。",
    target: { kind: "palette", choice: "barrier" },
    setup: (state) => freshTurn(state),
  },
  {
    title: "放下屏障",
    text: "屏障要放在己方补给范围内、紧挨己方步兵的格子。点这个格子，让它在单位前方挡住炮击。",
    target: { kind: "cell", row: 1, col: 2 },
  },
  {
    title: "选择铁路",
    text: "铁路不占用每回合的行动，每回合最多铺 3 格。它会把补给延伸到远处，也能让炮兵沿线移动。",
    target: { kind: "palette", choice: "railway" },
    setup: (state) => freshTurn(state),
  },
  {
    title: "铺下铁路",
    text: "铁路要从己方步兵接壤处或已有铁路延伸，并且目标格必须在补给范围内。点这个格子。",
    target: { kind: "cell", row: 2, col: 3 },
  },
  {
    title: "选择炮兵",
    text: "炮兵每回合可以开炮一次，开炮不占行动；装填和转向后当回合不能再开炮。建造它要求目标格被补给，并且紧挨己方已补给的步兵（也可以建在己方铁路上）；每方最多 3 门。",
    target: { kind: "palette", choice: "artillery" },
    setup: (state) => freshTurn(state),
  },
  {
    title: "建造炮兵",
    text: "把炮兵放在闪动格。注意：它前方不能有屏障，否则整个方向的火力区都会被挡住。",
    target: { kind: "cell", row: 3, col: 2 },
  },
  {
    title: "选择炮口朝向",
    text: "炮口是一条直线：选「横向」后，它正前方一格为中心的 3×3 区域就是火力区。点横向箭头。",
    target: { kind: "orientation", value: "horizontal" },
  },
  {
    title: "选中炮兵",
    text: "朝向选好后，点一下炮兵本身。选中后棋盘上会出现红色斜线的火力区。",
    target: { kind: "cell", row: 3, col: 2 },
    setup: (state) => {
      freshTurn(state);
      const cell = getCell(state.board, 3, 2);
      if (cell.piece === null) putPiece(state, "artillery", "red", 3, 2, { orientation: "horizontal" });
      // 火力区里放一个蓝方步兵当靶子
      putPiece(state, "infantry", "blue", 3, 4);
    },
  },
  {
    title: "开炮",
    text: "选中的炮兵火力区内，直接点蓝方步兵就能开炮。开炮不消耗本回合行动，所以还能继续落子。",
    target: { kind: "cell", row: 3, col: 4 },
  },
  {
    title: "再次选中炮兵",
    text: "炮兵除了开炮，还能转向。教学重置了本回合的射击标记；点一下这门炮兵。",
    target: { kind: "cell", row: 3, col: 2 },
    setup: (state) => freshTurn(state),
  },
  {
    title: "转向炮兵",
    text: "转向会把炮口换到另一个方向，并消耗本回合行动。点「转向」。",
    target: { kind: "action", action: "turn" },
  },
  {
    title: "选择新炮口",
    text: "选「纵向」，把火力区改到上下方向。",
    target: { kind: "orientation", value: "vertical" },
  },
  {
    title: "选择要塞",
    text: "要塞提供接壤建造范围，并保护周围 8 格内的己方单位不被炮击。先选「要塞」。",
    target: { kind: "palette", choice: "fortress" },
    setup: (state) => freshTurn(state),
  },
  {
    title: "建造要塞",
    text: "要塞同样要建在补给范围内、紧挨己方步兵。放在闪动格后，它被补给时才能保护单位；展开后变成 2×2，但会失去保护能力。",
    target: { kind: "cell", row: 4, col: 2 },
  },
  {
    title: "选中要塞",
    text: "要塞被补给时会保护周围 8 格里的己方单位。点一下要塞。",
    target: { kind: "cell", row: 4, col: 2 },
    setup: (state) => freshTurn(state),
  },
  {
    title: "展开要塞",
    text: "要塞每局只能展开一次：展开会清空周围 8 格（包括自己的单位，刚才的炮兵也会被清掉），之后它变成 2×2、生命更高，但失去保护周围单位的能力。点「展开」。",
    target: { kind: "action", action: "expand" },
  },
  {
    title: "选择毒气发生器",
    text: "毒气发生器不能放在铁路上，也要紧挨己方被补给的步兵，每方最多 3 个。把它放在闪动格即可；它建成当回合不会蔓延。",
    target: { kind: "palette", choice: "poison" },
    setup: (state) => {
      freshTurn(state);
    },
  },
  {
    title: "建造毒气发生器",
    text: "把它放在步兵右下方的闪动格。",
    target: { kind: "cell", row: 3, col: 3 },
  },
  {
    title: "选择蔓延方向",
    text: "毒气会沿着这个方向每 3 秒推进一格。选「向下」，让它朝蓝方推进。",
    target: { kind: "orientation", value: "down" },
  },
  {
    title: "选中毒气发生器",
    text: "现在演示「转向」。点一下发生器本身。",
    target: { kind: "cell", row: 3, col: 3 },
    setup: (state) => {
      freshTurn(state);
      const cell = getCell(state.board, 3, 3);
      if (cell.piece === null) putPiece(state, "poison", "red", 3, 3, { facing: "down" });
      const piece = getCell(state.board, 3, 3).piece;
      if (piece !== null) {
        piece.gasBlocked = true;
        piece.gasTurnReady = true;
        piece.gasActive = true;
      }
    },
  },
  {
    title: "转向毒气",
    text: "毒气被挡住一次后才能转向。点「转向」。",
    target: { kind: "action", action: "turnGas" },
  },
  {
    title: "选择新的蔓延方向",
    text: "改成正右方，避开自己的阵线。",
    target: { kind: "orientation", value: "right" },
  },
  {
    title: "选中步兵",
    text: "下面演示工兵。先点铁路上这个补出来的步兵。",
    target: { kind: "cell", row: 2, col: 3 },
    setup: (state) => {
      freshTurn(state);
      getCell(state.board, 2, 3).piece = null;
      putPiece(state, "infantry", "red", 2, 3);
    },
  },
  {
    title: "升级工兵",
    text: "步兵可以升级成工兵：工兵能拆除铁路和屏障，也能在升级后的下一回合引爆 3×3。升级会用掉本回合行动。",
    target: { kind: "action", action: "upgrade" },
  },
  {
    title: "选中工兵",
    text: "升级完成的下一回合，工兵就能引爆。教学替你把回合推进了一轮，并放了一个蓝方步兵在爆炸范围里。",
    target: { kind: "cell", row: 2, col: 3 },
    setup: (state) => {
      const piece = getCell(state.board, 2, 3).piece;
      if (piece === null || piece.type !== "sapper") {
        putPiece(state, "sapper", "red", 2, 3, { upgradedAtTurn: 1 });
      }
      if (state.turnNumber < 2) state.turnNumber = 2;
      freshTurn(state);
      putPiece(state, "infantry", "blue", 2, 4);
    },
  },
  {
    title: "工兵爆破",
    text: "点「爆炸」。工兵爆炸不消耗本回合行动，范围是自身周围 3×3，双方单位都会受伤。",
    target: { kind: "action", action: "bomb" },
  },
  {
    title: "炮兵机动",
    text: "最后演示移动。教学在你出生点旁的铁路上补了一门炮兵；选中它。",
    target: { kind: "cell", row: 2, col: 3 },
    setup: (state) => {
      freshTurn(state);
      for (const col of [1, 2]) {
        if (getCell(state.board, 2, col).piece === null) putPiece(state, "infantry", "red", 2, col);
      }
      if (getCell(state.board, 3, 1).piece === null) putPiece(state, "infantry", "red", 3, 1);
      putRail(state, 2, 3);
      putRail(state, 2, 4);
      getCell(state.board, 2, 4).piece = null;
      getCell(state.board, 2, 3).piece = null;
      putPiece(state, "artillery", "red", 2, 3, { orientation: "horizontal" });
    },
  },
  {
    title: "选择移动",
    text: "炮兵每回合可以沿相连的己方铁路移动一次；移动过的炮兵当回合不能开炮。点「移动」。",
    target: { kind: "action", action: "move" },
  },
  {
    title: "点选落点",
    text: "点这段铁路上想去的空格。",
    target: { kind: "cell", row: 2, col: 4 },
  },
  {
    title: "教学完成",
    text: "你已经亲手建过步兵、屏障、铁路、炮兵、要塞与毒气发生器，也开过炮、展开要塞、转向炮兵和毒气、升级并爆破工兵、沿铁路移动炮兵。胜负规则：先摧毁对方大本营，或让对方无子可动即获胜。去实战里试试吧。",
    target: null,
  },
];

/** 教学模式：只负责提示与校验，真正的操作仍然走正常对局函数 */
export class Tutorial {
  private index = 0;
  private busy = false;
  private active = false;
  private tip: HTMLElement | null = null;
  private arrow: HTMLElement | null = null;
  private highlighted: HTMLElement | null = null;
  private resizeHandler = () => this.positionArrow();

  constructor(private host: TutorialHost) {}

  isActive(): boolean {
    return this.active;
  }

  start(): void {
    this.active = true;
    this.index = 0;
    this.busy = false;
    window.addEventListener("resize", this.resizeHandler);
    this.render();
  }

  stop(): void {
    this.active = false;
    this.busy = false;
    window.removeEventListener("resize", this.resizeHandler);
    this.clearHighlight();
    this.tip?.remove();
    this.tip = null;
    this.arrow?.remove();
    this.arrow = null;
  }

  /** 当前步骤是否允许点击这个候选 */
  acceptPalette(choice: BuildChoice): boolean {
    return this.accept((target) => target?.kind === "palette" && target.choice === choice);
  }

  acceptCell(coord: { row: number; col: number }): boolean {
    return this.accept((target) => target?.kind === "cell" && target.row === coord.row && target.col === coord.col);
  }

  acceptAction(action: string): boolean {
    return this.accept((target) => target?.kind === "action" && target.action === action);
  }

  acceptOrientation(value: Orientation | Direction8): boolean {
    return this.accept((target) => target?.kind === "orientation" && target.value === value);
  }

  /** 点错位置时抖一下提示，不推进 */
  reject(): void {
    if (!this.tip) return;
    this.tip.classList.remove("tutorial-tip-shake");
    void this.tip.offsetWidth;
    this.tip.classList.add("tutorial-tip-shake");
  }

  /** 玩家完成一步动作后调用 */
  completeStep(): void {
    if (!this.active || this.busy) return;
    this.busy = true;
    this.clearHighlight();
    this.tip?.remove();
    this.tip = null;
    this.arrow?.remove();
    this.arrow = null;
    window.setTimeout(() => {
      if (!this.active) return;
      this.busy = false;
      this.index += 1;
      if (this.index >= STEPS.length) {
        this.stop();
        this.host.onFinished();
        return;
      }
      this.render();
    }, 420);
  }

  private accept(predicate: (target: TutorialTarget) => boolean): boolean {
    if (!this.active) return true;
    if (this.busy) return false;
    const ok = predicate(STEPS[this.index]?.target ?? null);
    if (!ok) this.reject();
    return ok;
  }

  private render(): void {
    if (!this.active) return;
    const step = STEPS[this.index];
    if (!step) return;
    step.setup?.(this.host.getState());
    this.host.redraw();
    window.requestAnimationFrame(() => {
      if (!this.active) return;
      this.tip?.remove();
      this.arrow?.remove();
      this.clearHighlight();
      this.buildTip(step);
      this.paintTarget(step);
      this.positionArrow();
    });
  }

  private buildTip(step: TutorialStep): void {
    const tip = document.createElement("section");
    tip.className = "tutorial-tip";
    const head = document.createElement("div");
    head.className = "tutorial-tip-head";
    const stepLabel = document.createElement("span");
    stepLabel.className = "tutorial-tip-step";
    stepLabel.textContent = "教学 · " + (this.index + 1) + " / " + STEPS.length;
    const title = document.createElement("strong");
    title.className = "tutorial-tip-title";
    title.textContent = step.title;
    head.append(stepLabel, title);
    const text = document.createElement("p");
    text.className = "tutorial-tip-text";
    text.textContent = step.text;
    tip.append(head, text);
    if (step.target === null) {
      const next = document.createElement("button");
      next.className = "action-button primary tutorial-next";
      next.dataset.action = "tutorial-next";
      next.textContent = "继续";
      next.addEventListener("click", () => this.completeStep());
      tip.append(next);
    } else {
      const hint = document.createElement("div");
      hint.className = "tutorial-tip-hint";
      hint.textContent = "按箭头提示操作";
      tip.append(hint);
    }
    document.body.append(tip);
    this.tip = tip;
  }

  private selectorOf(target: TutorialTarget): string | null {
    if (!target) return null;
    if (target.kind === "cell") return '.cell[data-row="' + target.row + '"][data-col="' + target.col + '"]';
    if (target.kind === "palette") return '.palette-item[data-choice="' + target.choice + '"]';
    if (target.kind === "action") return '.action-button[data-action="' + target.action + '"]';
    return '.orient-arrow[data-orientation="' + target.value + '"]';
  }

  private paintTarget(step: TutorialStep): void {
    const selector = this.selectorOf(step.target);
    if (selector === null) return;
    const element = document.querySelector<HTMLElement>(selector);
    if (element === null) return;
    element.classList.add("tutorial-target");
    this.highlighted = element;
  }

  private positionArrow(): void {
    if (!this.active) return;
    const step = STEPS[this.index];
    if (!step) return;
    let anchor: HTMLElement | null = null;
    if (step.target !== null) {
      const selector = this.selectorOf(step.target);
      anchor = selector === null ? null : document.querySelector<HTMLElement>(selector);
    } else {
      anchor = this.tip?.querySelector<HTMLElement>(".tutorial-next") ?? this.tip;
    }
    if (anchor === null) return;
    if (this.arrow === null) {
      this.arrow = document.createElement("div");
      this.arrow.className = "tutorial-arrow";
      document.body.append(this.arrow);
    }
    const rect = anchor.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const arrow = this.arrow;
    const below = rect.top < 200;
    arrow.classList.toggle("below", below);
    arrow.style.left = rect.left + rect.width / 2 + "px";
    arrow.style.top = (below ? rect.bottom + 14 : rect.top - 14) + "px";
    arrow.style.display = "block";
  }

  private clearHighlight(): void {
    this.highlighted?.classList.remove("tutorial-target");
    this.highlighted = null;
  }
}
