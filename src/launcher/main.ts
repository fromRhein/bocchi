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
    if (reduced || sensorActive) return;
    const mx = (event.clientX / window.innerWidth) * 2 - 1;
    const my = (event.clientY / window.innerHeight) * 2 - 1;
    root.style.setProperty("--mx", mx.toFixed(3));
    root.style.setProperty("--my", my.toFixed(3));
  },
  { passive: true },
);

// 网页仍保留原来的设备方向视差；Android 原生改用下面更稳的通道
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

// Android 原生：不因系统「减少动画」直接停掉；先请求权限，再同时监听方向/运动，
// 最后还有 MainActivity 的加速度计通过 window.bocchiTilt 兜底。
if (nativeApp) {
  const clampParallax = (value: number): number => Math.max(-1, Math.min(1, value));
  const screenAngle = (): number => {
    const orientation = window.screen.orientation;
    if (orientation !== undefined && typeof orientation.angle === "number") return orientation.angle;
    const legacy = (window as Window & { orientation?: number }).orientation;
    return typeof legacy === "number" ? legacy : 0;
  };
  const applyVisual = (mx: number, my: number): void => {
    sensorActive = true;
    root.style.setProperty("--mx", clampParallax(mx).toFixed(3));
    root.style.setProperty("--my", clampParallax(my).toFixed(3));
  };

  let nativeTiltSeen = false;
  let ambientFrame = 0;
  let ambientStart = 0;
  const markTiltSeen = (): void => {
    nativeTiltSeen = true;
    if (ambientFrame !== 0) {
      window.cancelAnimationFrame(ambientFrame);
      ambientFrame = 0;
    }
  };
  const setTilt = (mx: number, my: number): void => {
    markTiltSeen();
    const angle = ((screenAngle() % 360) + 360) % 360;
    if (angle === 90) applyVisual(my, -mx);
    else if (angle === 270) applyVisual(-my, mx);
    else if (angle === 180) applyVisual(-mx, -my);
    else applyVisual(mx, my);
  };

  // 网页事件：以启动时读数为基准，避免一进页面就因握持角度整块背景跳走
  let orientationBase: { beta: number; gamma: number } | null = null;
  const onOrientation = (event: Event): void => {
    const orientation = event as DeviceOrientationEvent;
    if (orientation.beta === null || orientation.gamma === null) return;
    if (orientationBase === null) {
      orientationBase = { beta: orientation.beta, gamma: orientation.gamma };
      return;
    }
    setTilt((orientation.gamma - orientationBase.gamma) / 32, (orientation.beta - orientationBase.beta) / 45);
  };
  let orientationAttached = false;
  const attachOrientation = (): void => {
    if (orientationAttached) return;
    orientationAttached = true;
    window.addEventListener("deviceorientation", onOrientation, { passive: true });
    window.addEventListener("deviceorientationabsolute", onOrientation, { passive: true });
  };
  const orientationCtor = (window as Window & {
    DeviceOrientationEvent?: { requestPermission?: () => Promise<string> };
  }).DeviceOrientationEvent;
  if ("DeviceOrientationEvent" in window) {
    // Android WebView 通常不需要授权，先挂上；首次触摸再请求一次，兼容 iOS 风格实现
    attachOrientation();
    if (typeof orientationCtor?.requestPermission === "function") {
      const askPermission = (): void => {
        void orientationCtor.requestPermission?.().then((state) => {
          if (state === "granted") attachOrientation();
        }).catch(() => {
          // 拒绝就交给原生加速度计与 ambient 兜底
        });
      };
      window.addEventListener("pointerdown", askPermission, { once: true, passive: true });
    }
  }

  // MainActivity 的加速度计：单位 m/s²，先校零，再交给同一套屏幕方向旋转
  let accelBase: { x: number; y: number } | null = null;
  (window as Window & { bocchiTilt?: (x: number, y: number) => void }).bocchiTilt = (x, y) => {
    const normalizedX = x / 4.9;
    const normalizedY = y / 4.9;
    if (accelBase === null) {
      accelBase = { x: normalizedX, y: normalizedY };
      return;
    }
    setTilt(normalizedX - accelBase.x, normalizedY - accelBase.y);
  };

  // 传感器完全不可用时给一个很轻的呼吸式漂移，至少让背景是活的
  window.setTimeout(() => {
    if (nativeTiltSeen) return;
    ambientStart = performance.now();
    const tick = (now: number): void => {
      if (nativeTiltSeen) return;
      const t = (now - ambientStart) / 1000;
      applyVisual(Math.sin(t * 0.42) * 0.22, Math.cos(t * 0.31) * 0.16);
      ambientFrame = window.requestAnimationFrame(tick);
    };
    ambientFrame = window.requestAnimationFrame(tick);
  }, 1400);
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
