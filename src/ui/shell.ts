/** 壳层桥：单页启动器用 iframe 承载对局，这里统一处理回主页。 */
import { music } from "../audio/music";

/** 当前页面是否由启动器壳层嵌入。 */
export function isEmbeddedGame(): boolean {
  return window.parent !== window && new URLSearchParams(window.location.search).get("embedded") === "1";
}

/** 回启动器：嵌入时只通知父页面卸载 iframe，避免整页导航打断背景音乐。 */
export function exitToLauncher(): void {
  music.saveState();
  if (isEmbeddedGame()) {
    window.parent.postMessage({ type: "bocchi:exit" }, window.location.origin);
    return;
  }
  window.location.assign(new URL("launcher.html", window.location.href).href);
}
