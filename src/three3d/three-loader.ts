/** 动态加载 three.js（放在 public/vendor，避开构建期依赖） */
type ThreeModule = Record<string, any>;

let pending: Promise<ThreeModule> | null = null;

export function loadThree(): Promise<ThreeModule> {
  const globalThree = (window as unknown as { THREE?: ThreeModule }).THREE;
  if (globalThree && globalThree.WebGLRenderer) return Promise.resolve(globalThree);
  if (pending !== null) return pending;
  pending = new Promise<ThreeModule>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = import.meta.env.BASE_URL + "vendor/three.min.js";
    script.async = true;
    script.onload = () => {
      const loaded = (window as unknown as { THREE?: ThreeModule }).THREE;
      if (loaded && loaded.WebGLRenderer) resolve(loaded);
      else reject(new Error("three.js 已加载但找不到 THREE"));
    };
    script.onerror = () => reject(new Error("three.js 加载失败"));
    document.head.append(script);
  });
  return pending;
}
