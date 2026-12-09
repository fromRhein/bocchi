/** 桌面启动器：开场动画 + 背景视差 + 音乐 + 三个入口 */
import "./launcher.css";
import { audio } from "../audio/engine";
import { music } from "../audio/music";
import { REPO_URL, VERSION_LABEL } from "../version";

const root = document.querySelector<HTMLElement>("#launcher");
if (root === null) throw new Error("找不到启动器挂载点");

// 背景图用运行时地址解析：构建后 CSS 里的相对路径会被改写到 assets/ 下
root.style.setProperty(
  "--bg-image",
  'url("' + new URL("launcher/beautiful-everyday.jpg", document.baseURI).href + '")',
);

// 版本号只从脚本写一次，避免 HTML 与代码各维护一份
const versionEl = root.querySelector<HTMLElement>(".brand-version");
if (versionEl !== null) versionEl.textContent = VERSION_LABEL;

// 开场每次启动播一次；同一次会话里从对局返回时不再重复
const INTRO_KEY = "bocchi.introSeen";
let introSeen = false;
try {
  introSeen = window.sessionStorage.getItem(INTRO_KEY) === "1";
  window.sessionStorage.setItem(INTRO_KEY, "1");
} catch {
  introSeen = false;
}
const intro = root.querySelector<HTMLElement>(".intro");
if (introSeen && intro !== null) intro.classList.add("is-skipped");
window.setTimeout(() => intro?.remove(), 5000);

// 开场短曲：只播一次，随后交给背景音乐
const jingle = new Audio(new URL("audio/music/bocchi.mp3", document.baseURI).href);
jingle.preload = "auto";
jingle.volume = 0.85;
let jingleStarted = false;
const startJingle = (): void => {
  if (introSeen || jingleStarted) return;
  jingleStarted = true;
  void jingle.play().catch(() => {
    // 浏览器拦截时允许下一次手势再试
    jingleStarted = false;
  });
};

// 启动器背景音乐：70%，进入对局前渐弱到游戏内的 30%
music.init();
music.setVolume(0.7);
const startMusic = (): void => {
  audio.unlock();
  music.start();
};
startMusic();
if (!introSeen) startJingle();

// 指针位置归一化到 -1..1，CSS 变量负责背景与按钮的轻微视差
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
window.addEventListener(
  "pointermove",
  (event) => {
    if (reduced) return;
    const mx = (event.clientX / window.innerWidth) * 2 - 1;
    const my = (event.clientY / window.innerHeight) * 2 - 1;
    root.style.setProperty("--mx", mx.toFixed(3));
    root.style.setProperty("--my", my.toFixed(3));
  },
  { passive: true },
);

// 浏览器自动播放策略：第一次触摸/按键时解锁音频并补播
const unlock = (): void => {
  startMusic();
  startJingle();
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
root.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    if (leaving) return;
    leaving = true;
    audio.unlock();
    audio.play("click");
    button.classList.add("is-leaving");
    // 点击时把 70% 的背景音乐渐弱到游戏内 30%，再切页
    music.fadeTo(0.3, 520);
    const target = targets[button.dataset.mode ?? "local"] ?? "index.html";
    window.setTimeout(() => {
      window.location.assign(new URL(target, window.location.href).href);
    }, 620);
  });
});
