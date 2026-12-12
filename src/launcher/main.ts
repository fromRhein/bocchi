/** 桌面启动器：开场动画 + 背景视差 + 音乐 + 三个入口 */
import "./launcher.css";
import { audio } from "../audio/engine";
import { music, publishMusic } from "../audio/music";
import { REPO_URL, VERSION_LABEL } from "../version";

const root = document.querySelector<HTMLElement>("#launcher");
if (root === null) throw new Error("找不到启动器挂载点");
const rootEl: HTMLElement = root;
const gameFrame = document.querySelector<HTMLIFrameElement>("#game-shell");

// 背景图用运行时地址解析：构建后 CSS 里的相对路径会被改写到 assets/ 下
root.style.setProperty(
  "--bg-image",
  'url("' + new URL("launcher/beautiful-everyday.jpg", document.baseURI).href + '")',
);

// 版本号只从脚本写一次，避免 HTML 与代码各维护一份
const versionEl = root.querySelector<HTMLElement>(".brand-version");
if (versionEl !== null) versionEl.textContent = VERSION_LABEL;

// 每次启动都完整播一次开场：不再用 sessionStorage 跳过，避免冷启动/回主页后看不到黑幕与制作者
const intro = root.querySelector<HTMLElement>(".intro");
// 开场动画约 5.2 秒；结束后从 DOM 摘掉，避免挡住按钮
window.setTimeout(() => intro?.remove(), 6000);

// 开场短曲：只播一次，随后交给背景音乐
const jingle = new Audio(new URL("audio/music/bocchi.mp3", document.baseURI).href);
jingle.preload = "auto";
jingle.volume = 0.85;
let jingleStarted = false;
const startJingle = (): void => {
  if (jingleStarted) return;
  jingleStarted = true;
  void jingle.play().catch(() => {
    // 浏览器拦截时允许下一次手势再试
    jingleStarted = false;
  });
};

// 背景音乐一打开游戏就播：首次进入 100%；从对局回来时先接住 30%，再渐回 100%
music.init();
// 壳层内的对局会复用这个播放器，整页不再销毁 HTMLAudioElement
publishMusic();
if (music.wasRestored()) music.fadeTo(1, 700);
else music.setVolume(1);
const startMusic = (): void => {
  audio.unlock();
  music.start();
};
startMusic();
// 短曲等到开场接近结束、主界面开始显现时再播；每次启动一次
window.setTimeout(startJingle, 3800);

// 指针位置归一化到 -1..1，CSS 变量负责背景与按钮的轻微视差
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const nativeApp = document.documentElement.classList.contains("native-app");
let sensorActive = false;
window.addEventListener(
  "pointermove",
  (event) => {
    if (reduced || sensorActive || nativeApp) return;
    const mx = (event.clientX / window.innerWidth) * 2 - 1;
    const my = (event.clientY / window.innerHeight) * 2 - 1;
    root.style.setProperty("--mx", mx.toFixed(3));
    root.style.setProperty("--my", my.toFixed(3));
  },
  { passive: true },
);

// 网页保留设备方向视差；Android 原生不启用传感器，背景固定
if (!nativeApp && "DeviceOrientationEvent" in window) {
  window.addEventListener(
    "deviceorientation",
    (event) => {
      if (reduced) return;
      const orientation = event as DeviceOrientationEvent;
      if (orientation.gamma === null || orientation.beta === null) return;
      sensorActive = true;
      const mx = Math.max(-1, Math.min(1, orientation.gamma / 38));
      const my = Math.max(-1, Math.min(1, orientation.beta / 55));
      root.style.setProperty("--mx", mx.toFixed(3));
      root.style.setProperty("--my", my.toFixed(3));
    },
    { passive: true },
  );
}


// 浏览器自动播放策略：第一次触摸/按键时解锁音频并补播
const unlock = (): void => {
  startMusic();
  window.removeEventListener("pointerdown", unlock);
  window.removeEventListener("keydown", unlock);
};
window.addEventListener("pointerdown", unlock);
window.addEventListener("keydown", unlock);

const desktop = (window as unknown as {
  bocchiDesktop?: { isDesktop?: boolean; openExternal?: (url: string) => void };
}).bocchiDesktop;

root.querySelector<HTMLAnchorElement>(".github-link")?.addEventListener("click", (event) => {
  event.preventDefault();
  if (desktop?.openExternal) desktop.openExternal(REPO_URL);
  else window.open(REPO_URL, "_blank", "noopener,noreferrer");
});

const targets: Record<string, string> = {
  online: "index.html?online=1",
  local: "index.html",
  tutorial: "index.html?tutorial=1",
};

let leaving = false;

/** 打开对局：不整页跳转，父文档继续持有音乐，对局放进同源 iframe。 */
function openGame(mode: string): void {
  const target = targets[mode] ?? "index.html";
  if (gameFrame === null) {
    // 极旧页面兜底：没有 iframe 时仍按原方式导航
    window.setTimeout(() => {
      window.location.assign(new URL(target, window.location.href).href);
    }, 420);
    return;
  }
  const url = new URL(target, window.location.href);
  url.searchParams.set("embedded", "1");
  gameFrame.src = url.href;
  gameFrame.hidden = false;
  rootEl.classList.add("is-playing");
  window.setTimeout(() => gameFrame.contentWindow?.focus(), 80);
}

/** 对局 iframe 发回退出消息：只卸载 iframe，启动器和音乐都留在原地。 */
function closeGame(): void {
  if (gameFrame === null || gameFrame.hidden) return;
  gameFrame.hidden = true;
  gameFrame.src = "about:blank";
  rootEl.classList.remove("is-playing");
  leaving = false;
  rootEl.querySelectorAll<HTMLElement>("[data-mode].is-leaving").forEach((node) => {
    node.classList.remove("is-leaving");
  });
  music.closePanel();
  music.saveState();
  music.fadeTo(1, 700);
}

/**
 * Android 系统返回：对局打开时交给对局自己确认，返回 false 时由原生结束应用。
 * 由 MainActivity 通过 evaluateJavascript 同步调用。
 */
(window as Window & { bocchiHandleBack?: () => boolean }).bocchiHandleBack = (): boolean => {
  if (gameFrame === null || gameFrame.hidden) return false;
  if (gameFrame.contentWindow === null) {
    closeGame();
    return true;
  }
  gameFrame.contentWindow.postMessage({ type: "bocchi:back" }, window.location.origin);
  return true;
};

window.addEventListener("message", (event) => {
  if (gameFrame === null || gameFrame.hidden) return;
  if (event.origin !== window.location.origin) return;
  if (event.source !== gameFrame.contentWindow) return;
  const data = event.data as { type?: unknown } | null;
  if (data?.type === "bocchi:exit") closeGame();
});

rootEl.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    if (leaving) return;
    leaving = true;
    audio.unlock();
    audio.play("click");
    button.classList.add("is-leaving");
    // 启动器 100% → 对局 30%；同一个元素继续播放，不暂停也不重建
    music.fadeTo(0.3, 420);
    music.saveState();
    openGame(button.dataset.mode ?? "local");
  });
});
