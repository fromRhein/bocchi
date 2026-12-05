/** 动态加载 three.js（放在 public/vendor，避开构建期依赖） */
type ThreeModule = Record<string, any>;

/** vendor/three.min.js 的原始大小；启动页进度条用它估算百分比 */
export const THREE_BYTES = 607790;

const SOURCE_URL = import.meta.env.BASE_URL + "vendor/three.min.js";

let pending: Promise<ThreeModule> | null = null;
let disabled = false;
let lastLoaded = 0;
const listeners = new Set<(loaded: number) => void>();

function globalThree(): ThreeModule | null {
  const value = (window as unknown as { THREE?: ThreeModule }).THREE;
  return value && value.WebGLRenderer ? value : null;
}

function notify(loaded: number): void {
  lastLoaded = Math.max(lastLoaded, loaded);
  for (const listener of listeners) listener(lastLoaded);
}

/** 3D 初始化失败时由启动页调用：之后所有加载都直接拒绝，视图落回 2D */
export function disable3D(): void {
  disabled = true;
}

async function download(onProgress?: (loaded: number) => void): Promise<string> {
  const response = await fetch(SOURCE_URL, { cache: "force-cache" });
  if (!response.ok) throw new Error("three.js HTTP " + response.status);
  if (response.body === null) {
    const buffer = await response.arrayBuffer();
    const text = new TextDecoder().decode(buffer);
    onProgress?.(buffer.byteLength);
    notify(buffer.byteLength);
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let source = "";
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value === undefined) continue;
    loaded += value.byteLength;
    source += decoder.decode(value, { stream: true });
    onProgress?.(loaded);
    notify(loaded);
  }
  source += decoder.decode();
  return source;
}

function execute(source: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    const script = document.createElement("script");
    const cleanup = (): void => {
      URL.revokeObjectURL(url);
      script.remove();
    };
    script.src = url;
    script.async = true;
    script.onload = () => {
      cleanup();
      resolve();
    };
    script.onerror = () => {
      cleanup();
      reject(new Error("three.js 执行失败"));
    };
    document.head.append(script);
  });
}

/**
 * 启动页预载：先 fetch 成流（统计真实字节数），再执行。
 * 直接给 <script> 设置 src 无法拿到下载进度；这里保留缓存 Promise，
 * 3D 视图之后的 loadThree() 会复用同一个模块。
 */
export function preloadThree(onProgress?: (loaded: number) => void): Promise<ThreeModule> {
  if (disabled) return Promise.reject(new Error("3D 已禁用"));
  const existing = globalThree();
  if (existing) {
    onProgress?.(THREE_BYTES);
    notify(THREE_BYTES);
    return Promise.resolve(existing);
  }
  if (onProgress) {
    listeners.add(onProgress);
    if (lastLoaded > 0) onProgress(lastLoaded);
  }
  if (pending !== null) {
    if (onProgress) {
      void pending.then(
        () => listeners.delete(onProgress),
        () => listeners.delete(onProgress),
      );
    }
    return pending;
  }
  pending = (async () => {
    try {
      const source = await download(onProgress);
      await execute(source);
      const loaded = globalThree();
      if (!loaded) throw new Error("three.js 已加载但找不到 THREE");
      notify(THREE_BYTES);
      return loaded;
    } catch (error) {
      pending = null;
      throw error;
    } finally {
      if (onProgress) listeners.delete(onProgress);
    }
  })();
  return pending;
}

export function loadThree(): Promise<ThreeModule> {
  return preloadThree();
}
