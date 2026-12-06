/** 桌面启动器：两枚入口按钮 + 背景视差 + 点击音效 */
import "./launcher.css";
import { audio } from "../audio/engine";
import { REPO_URL, VERSION_LABEL } from "../version";

const root = document.querySelector<HTMLElement>("#launcher");
if (root === null) throw new Error("找不到启动器挂载点");

// 版本号只从脚本写一次，避免 HTML 与代码各维护一份
const versionEl = root.querySelector<HTMLElement>(".brand-version");
if (versionEl !== null) versionEl.textContent = VERSION_LABEL;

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

// 浏览器自动播放策略：第一次触摸/按键时解锁音频
const unlock = (): void => {
  audio.unlock();
  if (!audio.isRunning()) return;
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

let leaving = false;
root.querySelectorAll<HTMLButtonElement>(".mode-button").forEach((button) => {
  button.addEventListener("click", () => {
    if (leaving) return;
    leaving = true;
    audio.unlock();
    audio.play("click");
    button.classList.add("is-leaving");
    const online = button.dataset.mode === "online";
    // 给点击音效留出一小段起播时间，再切到游戏页
    window.setTimeout(() => {
      const target = online ? "index.html?online=1" : "index.html";
      window.location.assign(new URL(target, window.location.href).href);
    }, 190);
  });
});
