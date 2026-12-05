/** 即时制 3D 视图：同样复用原有 HUD 与事件，只替换棋盘渲染 */
import type { InstantHandlers, InstantView } from "../instant/ui";
import { mountInstant } from "../instant/ui";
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
  use3d: boolean,
): InstantView {
  const base = mountInstant(root, state, handlers);
  const viewport = root.querySelector<HTMLElement>(".board-viewport");
  const app = root.querySelector<HTMLElement>(".app");
  let scene: SceneHandle | null = null;
  let starting = false;
  let failed = false;

  const apply = (): void => {
    app?.classList.toggle("use-3d", use3d && scene !== null);
    if (scene !== null && use3d) scene.render(buildInstantModel(state));
  };

  if (use3d && viewport !== null) {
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
    })
      .then((handle) => {
        handle.canvas.classList.add("scene3d-canvas");
        scene = handle;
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
        console.warn("3D 场景初始化失败，保持 2D", error);
        app?.classList.remove("use-3d");
      });
  }

  return {
    render(): void {
      base.render();
      if (starting || failed) return;
      apply();
    },
    destroy(): void {
      scene?.destroy();
      scene = null;
      (window as unknown as { __bocchi3d?: unknown }).__bocchi3d = undefined;
      base.destroy();
    },
  };
}
