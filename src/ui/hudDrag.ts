/** 3D 浮层操作栏：按住顶部把手拖动，双击恢复默认停靠位置 */

const EDGE = 8;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

/** 给 aside.side / aside.instant-side 装一个可拖动把手，返回卸载函数 */
export function installHudDrag(panel: HTMLElement): () => void {
  const app = panel.closest<HTMLElement>(".app");
  if (app === null || panel.querySelector(":scope > .hud-drag-handle") !== null) return () => {};
  const appRoot: HTMLElement = app;

  const handle = document.createElement("div");
  handle.className = "hud-drag-handle";
  handle.setAttribute("role", "button");
  handle.setAttribute("tabindex", "0");
  handle.setAttribute("aria-label", "拖动操作栏，双击恢复默认位置");
  handle.title = "拖动操作栏，双击复位";

  const grip = document.createElement("span");
  grip.className = "hud-drag-grip";
  grip.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 6; i += 1) grip.append(document.createElement("i"));

  const label = document.createElement("span");
  label.className = "hud-drag-label";
  label.textContent = "拖动";
  handle.append(grip, label);
  panel.prepend(handle);

  let dragging = false;
  let pointerId = -1;
  let startX = 0;
  let startY = 0;
  let originLeft = 0;
  let originTop = 0;
  let lastDown = 0;

  function appBox(): DOMRect {
    return appRoot.getBoundingClientRect();
  }

  function moveTo(left: number, top: number): void {
    const box = appBox();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const maxLeft = Math.max(EDGE, box.width - width - EDGE);
    const maxTop = Math.max(EDGE, box.height - height - EDGE);
    panel.style.left = `${clamp(left, EDGE, maxLeft)}px`;
    panel.style.top = `${clamp(top, EDGE, maxTop)}px`;
    panel.style.right = "auto";
    panel.style.bottom = "auto";
  }

  function reset(): void {
    panel.style.left = "";
    panel.style.top = "";
    panel.style.right = "";
    panel.style.bottom = "";
    panel.style.width = "";
    panel.classList.remove("hud-moved", "hud-dragging");
  }

  function begin(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const now = performance.now();
    if (now - lastDown < 320) {
      lastDown = 0;
      reset();
      event.preventDefault();
      return;
    }
    lastDown = now;
    const rect = panel.getBoundingClientRect();
    const box = appBox();
    originLeft = rect.left - box.left;
    originTop = rect.top - box.top;
    panel.style.left = `${originLeft}px`;
    panel.style.top = `${originTop}px`;
    panel.style.right = "auto";
    panel.style.bottom = "auto";
    panel.style.width = `${rect.width}px`;
    panel.classList.add("hud-moved", "hud-dragging");
    startX = event.clientX;
    startY = event.clientY;
    pointerId = event.pointerId;
    dragging = true;
    handle.setPointerCapture(pointerId);
    event.preventDefault();
  }

  function move(event: PointerEvent): void {
    if (!dragging || event.pointerId !== pointerId) return;
    moveTo(originLeft + event.clientX - startX, originTop + event.clientY - startY);
    event.preventDefault();
  }

  function end(event: PointerEvent): void {
    if (!dragging || event.pointerId !== pointerId) return;
    dragging = false;
    panel.classList.remove("hud-dragging");
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
    pointerId = -1;
  }

  function clampOnResize(): void {
    if (!panel.classList.contains("hud-moved")) return;
    const rect = panel.getBoundingClientRect();
    const box = appBox();
    moveTo(rect.left - box.left, rect.top - box.top);
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    reset();
  }

  handle.addEventListener("pointerdown", begin);
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("keydown", onKey);
  handle.addEventListener("dragstart", (event) => event.preventDefault());
  window.addEventListener("resize", clampOnResize);

  // render.ts 每次刷新都会重建 aside 的内容，把把手重新放回最前面
  const observer = new MutationObserver(() => {
    if (handle.parentElement === panel && panel.firstElementChild === handle) return;
    panel.prepend(handle);
  });
  observer.observe(panel, { childList: true });

  return () => {
    observer.disconnect();
    window.removeEventListener("resize", clampOnResize);
    handle.remove();
  };
}
