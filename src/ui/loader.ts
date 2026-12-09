/** 全屏加载遮罩：背景沿用启动器页面，进入对局或等待同步时盖住空棋盘 */
let overlay: HTMLDivElement | null = null;
let hideTimer = 0;

function backgroundUrl(): string {
  return new URL("launcher/beautiful-everyday.jpg", document.baseURI).href;
}

function ensure(): HTMLDivElement {
  if (overlay !== null) return overlay;
  const node = document.createElement("div");
  node.className = "game-loader";
  const bg = document.createElement("div");
  bg.className = "game-loader-bg";
  bg.style.backgroundImage = "url(\"" + backgroundUrl() + "\")";
  const ring = document.createElement("div");
  ring.className = "game-loader-ring";
  const text = document.createElement("div");
  text.className = "game-loader-text";
  text.textContent = "加载中";
  node.append(bg, ring, text);
  document.body.append(node);
  overlay = node;
  return node;
}

/** 显示加载遮罩；重复调用只更新文字 */
export function showLoader(text = "加载中"): void {
  if (hideTimer !== 0) {
    window.clearTimeout(hideTimer);
    hideTimer = 0;
  }
  const node = ensure();
  node.classList.remove("fade");
  const label = node.querySelector(".game-loader-text");
  if (label !== null) label.textContent = text;
}

/** 淡出并移除遮罩 */
export function hideLoader(delay = 0): void {
  if (overlay === null) return;
  if (hideTimer !== 0) window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(() => {
    hideTimer = 0;
    const node = overlay;
    if (node === null) return;
    node.classList.add("fade");
    window.setTimeout(() => {
      node.remove();
      if (overlay === node) overlay = null;
    }, 460);
  }, Math.max(0, delay));
}
