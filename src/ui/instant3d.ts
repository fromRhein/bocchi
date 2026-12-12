/** 即时制 3D 视图：同样复用原有 HUD 与事件，只替换棋盘渲染 */
import type { InstantHandlers, InstantView } from "../instant/ui";
import { mountInstant } from "../instant/ui";
import { installHudDrag } from "./hudDrag";
import type { InstantState } from "../instant/engine";
import { parseKey } from "../three3d/board3d";
import { buildInstantModel } from "../three3d/model3d";
import type { SceneHandle } from "../three3d/scene3d";
import { mountScene3D } from "../three3d/scene3d";
import "../three3d/three3d.css";

export function mountInstant3D(
  root: HTMLElement,
  state: InstantState,
  handlers: InstantHandlers,
): InstantView {
  const base = mountInstant(root, state, handlers);
  const viewport = root.querySelector<HTMLElement>(".board-viewport");
  const app = root.querySelector<HTMLElement>(".app");
  const sidePanel = root.querySelector<HTMLElement>(".instant-side");
  const disposeHud = sidePanel === null ? null : installHudDrag(sidePanel);
  // 3D 初始化前先藏住 2D 棋盘，避免第一帧闪一下
  app?.classList.add("scene-booting");
  if (viewport === null) app?.classList.remove("scene-booting");
  let scene: SceneHandle | null = null;
  let starting = false;
  let failed = false;
  let disposed = false;

  // 与回合制共用同一套毛玻璃浮层布局
  const narrowScreen = (): boolean => window.innerWidth <= 900;
  const landscapeScreen = (): boolean => window.innerWidth > window.innerHeight;
  const hudInsetRight = (): number =>
    window.innerWidth > 900 ? 336 : narrowScreen() && landscapeScreen() ? 320 : 0;
  const hudInsetBottom = (): number =>
    narrowScreen() && !landscapeScreen() ? Math.min(window.innerHeight * 0.46, 380) : 0;

  // Android 原生 HUD 浮层：按卡片实际位置扣右侧留白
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

  const apply = (): void => {
    app?.classList.toggle("use-3d", scene !== null);
    if (scene !== null) {
      app?.classList.remove("scene-booting");
      scene.render(buildInstantModel(state));
    }
  };

  if (viewport !== null) {
    starting = true;
    mountScene3D(viewport, buildInstantModel(state), {
      onCell: (key) => handlers.onCellClick(parseKey(key)),
      onArrow: (value) => {
        if (value === "cancel") {
          handlers.onAction("cancel");
          return;
        }
        const facing = value.startsWith("gas:") ? value.slice(4) : value;
        handlers.onOrientation(facing as never);
      },
      onCancel: () => handlers.onAction("cancel"),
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
        starting = false;
        (window as unknown as { __bocchi3d?: unknown }).__bocchi3d = {
          info: () => scene?.info() ?? null,
          screenOf: (key: string) => scene?.screenOf(key as never) ?? null,
        };
        apply();
      })
      .catch((error: unknown) => {
        starting = false;
        failed = true;
        if (disposed) return;
        console.warn("3D 场景初始化失败，保持 2D", error);
        app?.classList.remove("use-3d");
        app?.classList.remove("scene-booting");
      });
  }

  return {
    render(): void {
      base.render();
      if (starting || failed) return;
      apply();
    },
    destroy(): void {
      disposed = true;
      scene?.destroy();
      scene = null;
      hudObserver?.disconnect();
      hudObserver = null;
      disposeHud?.();
      (window as unknown as { __bocchi3d?: unknown }).__bocchi3d = undefined;
      app?.classList.remove("use-3d");
      app?.classList.remove("scene-booting");
      base.destroy();
    },
  };
}
