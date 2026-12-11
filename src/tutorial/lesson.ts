/** 教学模式：只负责提示与校验，真正的操作仍然走正常对局函数 */
import { CAMPAIGN, finishCampaignStep } from "./campaign";
import type { CampaignStep, TutorialTarget } from "./campaign";
import type { GameState } from "../game/game";
import type { BuildChoice, Direction8, Orientation } from "../game/types";

/** 教学局需要的宿主回调 */
export interface TutorialHost {
  getState: () => GameState;
  redraw: () => void;
  onFinished: () => void;
  /** 退出教学：回启动器，不进入本地抽签 */
  onQuit: () => void;
  /** 2D 棋盘格高亮由 DOM 完成；3D 棋盘和朝向箭头交给视图 */
  setBoardTarget: (cell: { row: number; col: number } | null, arrow: string | null) => void;
  /** 蓝方脚本执行后立刻播放它的关键音效，避免拖到玩家下一次点击 */
  flushScriptedSounds: () => void;
}

export class Tutorial {
  private index = 0;
  private blueTurn = 0;
  private busy = false;
  private active = false;
  private tip: HTMLElement | null = null;
  private highlighted: HTMLElement | null = null;

  constructor(private host: TutorialHost) {}

  isActive(): boolean {
    return this.active;
  }

  start(): void {
    this.active = true;
    this.index = 0;
    this.blueTurn = 0;
    this.busy = false;
    this.render();
  }

  stop(): void {
    this.active = false;
    this.busy = false;
    this.clearHighlight();
    this.tip?.remove();
    this.tip = null;
    this.host.setBoardTarget(null, null);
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
    const step = CAMPAIGN[this.index];
    this.clearHighlight();
    this.tip?.remove();
    this.tip = null;
    window.setTimeout(() => {
      if (!this.active) return;
      this.busy = false;
      if (step !== undefined) {
        this.blueTurn = finishCampaignStep(this.host.getState(), step, this.blueTurn);
        // 蓝方脚本的音效在脚本执行完立即播放，不能留到玩家下一次点击
        this.host.flushScriptedSounds();
      }
      this.index += 1;
      const state = this.host.getState();
      if (this.index >= CAMPAIGN.length || state.winner !== null) {
        this.stop();
        this.host.redraw();
        this.host.onFinished();
        return;
      }
      this.render();
    }, 420);
  }

  private accept(predicate: (target: TutorialTarget) => boolean): boolean {
    if (!this.active) return true;
    if (this.busy) return false;
    const ok = predicate(CAMPAIGN[this.index]?.target ?? null);
    if (!ok) this.reject();
    return ok;
  }

  private render(): void {
    if (!this.active) return;
    const step = CAMPAIGN[this.index];
    if (!step) return;
    this.host.redraw();
    window.requestAnimationFrame(() => {
      if (!this.active) return;
      this.tip?.remove();
      this.clearHighlight();
      this.buildTip(step);
      this.paintTarget(step.target);
    });
  }

  private buildTip(step: CampaignStep): void {
    const tip = document.createElement("section");
    tip.className = "tutorial-tip";
    const quit = document.createElement("button");
    quit.className = "tutorial-quit";
    quit.type = "button";
    quit.textContent = "退出教学";
    quit.addEventListener("click", () => this.host.onQuit());
    const head = document.createElement("div");
    head.className = "tutorial-tip-head";
    const stepLabel = document.createElement("span");
    stepLabel.className = "tutorial-tip-step";
    stepLabel.textContent = "教学 · " + (this.index + 1) + " / " + CAMPAIGN.length;
    const title = document.createElement("strong");
    title.className = "tutorial-tip-title";
    title.textContent = step.title;
    head.append(stepLabel, title);
    const text = document.createElement("p");
    text.className = "tutorial-tip-text";
    text.textContent = step.text;
    tip.append(quit, head, text);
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
      hint.textContent = "点高亮的格子或按钮";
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

  private paintTarget(target: TutorialTarget): void {
    this.host.setBoardTarget(null, null);
    if (target === null) return;
    if (target.kind === "cell") {
      this.host.setBoardTarget({ row: target.row, col: target.col }, null);
    } else if (target.kind === "orientation") {
      this.host.setBoardTarget(null, target.value);
    }
    // 2D 棋盘格、候选、行动与朝向按钮用 DOM 高亮；3D 的棋盘/箭头由宿主转发
    const selector = this.selectorOf(target);
    if (selector === null) return;
    const element = document.querySelector<HTMLElement>(selector);
    if (element === null) return;
    element.classList.add("tutorial-target");
    this.highlighted = element;
  }

  private clearHighlight(): void {
    this.highlighted?.classList.remove("tutorial-target");
    this.highlighted = null;
    this.host.setBoardTarget(null, null);
  }
}
