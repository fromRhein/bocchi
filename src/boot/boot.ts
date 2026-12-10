/** 启动页：先把 3D 引擎与音效真正下载到本机，载入完成后再挂标题页。 */
import { PRELOAD_AUDIO } from "../audio/engine";
import { THREE_BYTES, disable3D, preloadThree } from "../three3d/three-loader";

const ENGINE_WEIGHT = 0.9;
const AUDIO_WEIGHT = 0.1;

function assetUrl(path: string): string {
  return new URL("audio/" + path, document.baseURI).href;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
  return Math.max(0, Math.round(bytes)) + " B";
}

function formatRate(bytesPerSecond: number): string {
  if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return "—";
  if (bytesPerSecond >= 1024 * 1024) return (bytesPerSecond / (1024 * 1024)).toFixed(1) + " MB/s";
  if (bytesPerSecond >= 1024) return Math.round(bytesPerSecond / 1024) + " KB/s";
  return Math.round(bytesPerSecond) + " B/s";
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

interface BootUi {
  root: HTMLElement;
  status: HTMLElement;
  fill: HTMLElement;
  bytes: HTMLElement;
  speed: HTMLElement;
  error: HTMLElement;
  errorText: HTMLElement;
  retry: HTMLButtonElement;
  fallback: HTMLButtonElement;
}

/** 桌面版从本机目录加载引擎与音效，不需要下载，文案也要跟着区分 */
const IS_DESKTOP = window.bocchiDesktop?.isDesktop === true;

function readUi(): BootUi | null {
  const root = document.querySelector<HTMLElement>("#boot");
  if (root === null) return null;
  const status = document.querySelector<HTMLElement>("#boot-status");
  const fill = document.querySelector<HTMLElement>("#boot-fill");
  const bytes = document.querySelector<HTMLElement>("#boot-bytes");
  const speed = document.querySelector<HTMLElement>("#boot-speed");
  const error = document.querySelector<HTMLElement>("#boot-error");
  const errorText = document.querySelector<HTMLElement>("#boot-error-text");
  const retry = document.querySelector<HTMLButtonElement>("#boot-retry");
  const fallback = document.querySelector<HTMLButtonElement>("#boot-fallback");
  if (!status || !fill || !bytes || !speed || !error || !errorText || !retry || !fallback) {
    root.remove();
    return null;
  }
  if (IS_DESKTOP) {
    const note = document.querySelector<HTMLElement>("#boot-note");
    if (note !== null) note.textContent = "桌面版直接加载内置的 3D 引擎与音效，无需下载。";
    const rate = document.querySelector<HTMLElement>("#boot-rate");
    if (rate !== null) rate.hidden = true;
    status.textContent = "正在加载引擎…";
  }
  return { root, status, fill, bytes, speed, error, errorText, retry, fallback };
}

async function downloadAsset(url: string, onChunk: (bytes: number) => void): Promise<void> {
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) throw new Error(url + " HTTP " + response.status);
  if (response.body === null) {
    const buffer = await response.arrayBuffer();
    onChunk(buffer.byteLength);
    return;
  }
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value !== undefined) onChunk(value.byteLength);
  }
}

async function preload(ui: BootUi): Promise<void> {
  const startedAt = performance.now();
  let transferred = 0;
  let engineLoaded = 0;
  let engineDone = false;
  let audioBytes = 0;
  let audioDone = 0;
  let audioFailed = 0;
  let lastPaint = 0;
  const samples: Array<{ t: number; bytes: number }> = [{ t: startedAt, bytes: 0 }];

  const speedNow = (now: number): number => {
    const latest = samples[samples.length - 1];
    if (latest === undefined || now - latest.t > 140) samples.push({ t: now, bytes: transferred });
    while (samples.length > 2 && now - samples[0]!.t > 1100) samples.shift();
    const first = samples[0]!;
    const last = samples[samples.length - 1]!;
    const seconds = (last.t - first.t) / 1000;
    return seconds > 0.06 ? (last.bytes - first.bytes) / seconds : 0;
  };

  const ratio = (): number => {
    if (engineDone) {
      return ENGINE_WEIGHT + (AUDIO_WEIGHT * audioDone) / Math.max(1, PRELOAD_AUDIO.length);
    }
    return ENGINE_WEIGHT * Math.min(1, engineLoaded / THREE_BYTES);
  };

  const paint = (label: string, force = false): void => {
    const now = performance.now();
    if (!force && now - lastPaint < 100) return;
    lastPaint = now;
    const percent = Math.min(1, Math.max(0, ratio()));
    ui.fill.style.width = (percent * 100).toFixed(1) + "%";
    ui.status.textContent = label;
    ui.bytes.textContent = transferred > 0 ? "已加载 " + formatBytes(transferred) : "等待传输";
    ui.speed.textContent = formatRate(speedNow(now));
  };

  paint(IS_DESKTOP ? "正在加载本地资源…" : "正在连接资源服务器…", true);
  await preloadThree((loaded) => {
    engineLoaded = loaded;
    transferred = Math.max(transferred, loaded);
    paint(IS_DESKTOP ? "正在加载 3D 模型" : "正在加载 3D 引擎");
  });
  engineDone = true;
  engineLoaded = THREE_BYTES;
  transferred = Math.max(transferred, THREE_BYTES);
  paint("正在初始化 3D 引擎", true);

  await Promise.all(PRELOAD_AUDIO.map(async (path) => {
    try {
      await downloadAsset(assetUrl(path), (bytes) => {
        audioBytes += bytes;
        transferred = THREE_BYTES + audioBytes;
        paint("正在缓存音效 " + audioDone + "/" + PRELOAD_AUDIO.length);
      });
    } catch {
      audioFailed += 1;
    }
    audioDone += 1;
    paint(
      audioFailed > 0
        ? "音效缓存失败 " + audioFailed + " 个，继续启动"
        : "正在缓存音效 " + audioDone + "/" + PRELOAD_AUDIO.length,
      true,
    );
  }));

  if (audioFailed > 0) {
    console.warn("启动预载：" + audioFailed + " 个音效文件缓存失败，游戏仍可启动");
  }
  paint("战地准备完毕", true);
  await wait(180);
}

function showError(ui: BootUi, error: unknown, retry: () => void): void {
  ui.status.textContent = "加载失败";
  ui.error.hidden = false;
  ui.errorText.textContent = "3D 引擎没有成功启动：" + messageOf(error);
  ui.retry.onclick = () => {
    window.location.reload();
  };
  ui.fallback.onclick = () => {
    disable3D();
    retry();
  };
}

/** 预载 3D 引擎与音效；全部完成后才调用 onReady 挂标题页。 */
export function runBoot(onReady: () => void): void {
  const ui = readUi();
  if (ui === null) {
    onReady();
    return;
  }
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    ui.root.setAttribute("aria-busy", "false");
    ui.root.classList.add("boot--done");
    window.setTimeout(() => {
      ui.root.remove();
    }, 420);
  };
  const start = (): void => {
    if (done) return;
    try {
      onReady();
    } catch (error) {
      showError(ui, error, start);
      return;
    }
    finish();
  };
  void preload(ui).then(start, (error: unknown) => {
    showError(ui, error, start);
  });
}
