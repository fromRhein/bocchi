/** 回合制 3D 视图：复用 2D 的侧栏与按钮，只把棋盘换成 WebGL */
import type { GameState } from "../game/game";
import type { Direction8, Orientation } from "../game/types";
import { keyOf, parseKey } from "../three3d/board3d";
import { buildTurnModel } from "../three3d/model3d";
import type { SceneHandle } from "../three3d/scene3d";
import { mountScene3D } from "../three3d/scene3d";
import type { TutorialHighlight } from "../three3d/model3d";
import type { BotCursor, GameHandlers, GameView, MatchView } from "./render";
import { mountGame } from "./render";
import { installHudDrag } from "./hudDrag";
import "../three3d/three3d.css";

/** 3D 棋盘挂进现有 viewport；任一步失败就保持 2D */
export function mountGame3D(root: HTMLElement, handlers: GameHandlers): GameView {
  const base = mountGame(root, handlers);
  const viewport = root.querySelector<HTMLElement>(".board-viewport");
  const app = root.querySelector<HTMLElement>(".app");
  const sidePanel = root.querySelector<HTMLElement>(".side");
  const disposeHud = sidePanel === null ? null : installHudDrag(sidePanel);
  // 3D 初始化前先藏住 2D 棋盘，避免第一帧闪一下
  app?.classList.add("scene-booting");
  if (viewport === null) app?.classList.remove("scene-booting");
  let scene: SceneHandle | null = null;
  let starting = false;
  let failed = false;
  let disposed = false;
  let latest: { state: GameState; match: MatchView } | null = null;
  let tutorial: TutorialHighlight = { cell: null, arrow: null };

  const viewerOf = (state: GameState, match: MatchView): "red" | "blue" | null => {
    if (!match.fog) return null;
    return match.humanSide ?? state.currentPlayer;
  };

  const sceneWanted = (match: MatchView): boolean => match.phase !== "draw";

  // 右侧毛玻璃侧栏在桌面占 312px；手机改为底部抽屉
  const narrowScreen = (): boolean => window.innerWidth <= 900;
  const landscapeScreen = (): boolean => window.innerWidth > window.innerHeight;
  // 手机短横屏由 CSS 直接把 canvas 限制在侧栏左侧，3D 不再自行扣除右侧
  const shortLandscape = (): boolean => window.innerHeight <= 560 && landscapeScreen();
  const hudInsetRight = (): number =>
    shortLandscape() ? 0 : window.innerWidth > 900 ? 336 : narrowScreen() && landscapeScreen() ? 320 : 0;
  const hudInsetBottom = (): number =>
    narrowScreen() && !landscapeScreen() ? Math.min(window.innerHeight * 0.46, 380) : 0;

  // Android 原生把 HUD 浮在棋盘上：镜头按卡片真实宽度收，并留 18px 给棋盘外框压边
  const nativeApp = (): boolean => document.documentElement.classList.contains("native-app");
  const nativeHudInsetRight = (): number => {
    if (sidePanel === null) return 0;
    const rect = sidePanel.getBoundingClientRect();
    if (rect.width < 1) return 0;
    return Math.max(0, window.innerWidth - rect.left - 18);
  };
  const effectiveHudInsetRight = (): number => (nativeApp() ? nativeHudInsetRight() : hudInsetRight());
  let hudObserver: ResizeObserver | null = null;
  let lastHudWidth = -1;

  const stop = (): void => {
    scene?.destroy();
    scene = null;
    (window as unknown as { __bocchi3d?: unknown }).__bocchi3d = undefined;
  };

  // 教学期间固定预留一块顶部空间；每步提示文案高度不同，但不再重算 fit，避免棋盘自动缩放
  let tutorialInsetTop = 0;
  let tutorialInsetLocked = false;

  const syncTutorialInset = (): void => {
    if (!shortLandscape()) {
      if (tutorialInsetTop !== 0) {
        tutorialInsetTop = 0;
        scene?.setTopInset(0);
      }
      return;
    }
    const tip = document.querySelector<HTMLElement>(".tutorial-tip");
    // 普通对局没有提示时完全不预留；教学第一次出现提示后锁定固定值
    if (tip === null && !tutorialInsetLocked) return;
    tutorialInsetLocked = true;
    const reserve = Math.min(window.innerHeight * 0.52, 152);
    if (reserve === tutorialInsetTop) return;
    tutorialInsetTop = reserve;
    scene?.setTopInset(reserve);
  };

  const apply = (): void => {
    if (latest === null) return;
    const active = sceneWanted(latest.match) && scene !== null;
    app?.classList.toggle("use-3d", active);
    if (active) app?.classList.remove("scene-booting");
    if (scene !== null) {
      if (!sceneWanted(latest.match)) stop();
      else scene.render(buildTurnModel(latest.state, viewerOf(latest.state, latest.match), tutorial));
    }
  };

  // 2D 的红点按 2D 棋盘格定位；3D 下必须重新投影到 WebGL 画面
  const syncCursor = (): void => {
    if (latest === null || scene === null || app === null) return;
    const cursorList: BotCursor[] = [];
    if (latest.match.cursor !== null) cursorList.push(latest.match.cursor);
    if (latest.match.cursors) cursorList.push(...latest.match.cursors);
    const dots = app.querySelectorAll<HTMLElement>(".bot-cursor");
    const activeScene = scene;
    dots.forEach((dot, index) => {
      const cursor = cursorList[index];
      if (cursor === undefined || cursor.kind !== "cell") {
        dot.style.display = "none";
        return;
      }
      const point = activeScene.screenOf(keyOf(cursor.coord.row, cursor.coord.col));
      // 放大/平移后目标格在画面外：直接隐藏，不能把红点贴在边缘
      if (point === null) {
        dot.style.display = "none";
        return;
      }
      dot.style.display = "";
      const box = app.getBoundingClientRect();
      dot.style.left = `${point.x - box.left}px`;
      dot.style.top = `${point.y - box.top}px`;
    });
  };

  const start = (): void => {
    if (scene !== null || starting || failed || viewport === null || latest === null) return;
    starting = true;
    const initial = buildTurnModel(latest.state, viewerOf(latest.state, latest.match), tutorial);
    mountScene3D(viewport, initial, {
      onCell: (key) => {
        const coord = parseKey(key);
        handlers.onCellClick(coord);
      },
      onArrow: (value) => {
        if (value === "cancel") {
          handlers.onCancel();
          return;
        }
        if (value === "horizontal" || value === "vertical") handlers.onOrientation(value as Orientation);
        else handlers.onOrientation(value as Direction8);
      },
      onCancel: () => handlers.onCancel(),
      onHoverCell: (key) => {
        if (key === null) return;
        handlers.onHoverCell?.(parseKey(key));
      },
    }, { insetRight: effectiveHudInsetRight, insetBottom: hudInsetBottom, clampPanToBoard: nativeApp() })
      .then((handle) => {
        if (disposed) {
          handle.destroy();
          starting = false;
          return;
        }
        handle.canvas.classList.add("scene3d-canvas");
        scene = handle;
        if (nativeApp() && sidePanel !== null && hudObserver === null && typeof ResizeObserver !== "undefined") {
          lastHudWidth = sidePanel.getBoundingClientRect().width;
          hudObserver = new ResizeObserver(() => {
            const width = sidePanel.getBoundingClientRect().width;
            if (Math.abs(width - lastHudWidth) < 1) return;
            lastHudWidth = width;
            scene?.resize();
          });
          hudObserver.observe(sidePanel);
        }
        syncTutorialInset();
        starting = false;
        (window as unknown as { __bocchi3d?: unknown }).__bocchi3d = {
          info: () => scene?.info() ?? null,
          screenOf: (key: string) => scene?.screenOf(key as never) ?? null,
        };
        apply();
        syncCursor();
      })
      .catch((error: unknown) => {
        starting = false;
        failed = true;
        if (disposed) return;
        console.warn("3D 场景初始化失败，保持 2D", error);
        app?.classList.remove("use-3d");
        app?.classList.remove("scene-booting");
      });
  };

  return {
    render(state: GameState, match: MatchView): void {
      base.render(state, match);
      latest = { state, match };
      if (sceneWanted(match)) start();
      apply();
      syncCursor();
    },
    setTutorialTarget(cell: { row: number; col: number } | null, arrow: string | null): void {
      tutorial = { cell, arrow };
      syncTutorialInset();
      apply();
      requestAnimationFrame(syncTutorialInset);
    },
    destroy(): void {
      disposed = true;
      stop();
      hudObserver?.disconnect();
      hudObserver = null;
      disposeHud?.();
      app?.classList.remove("use-3d");
      app?.classList.remove("scene-booting");
    },
  };
}
