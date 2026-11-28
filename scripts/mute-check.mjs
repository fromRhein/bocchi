// 验证：配乐/环境音在播放、静音后停声、静音时不再播音效
import { chromium } from "playwright-core";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const BASE = process.env.BASE_URL ?? "http://localhost:4173/";

const browser = await chromium.launch({ executablePath: EDGE, headless: true, args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
await page.addInitScript(() => {
  const OriginalAudio = window.Audio;
  window.__audios = [];
  window.__playCalls = 0;
  const rawPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function play(...args) {
    window.__playCalls += 1;
    const p = rawPlay.apply(this, args);
    if (p && typeof p.catch === "function") p.catch(() => {});
    return p;
  };
  window.Audio = function Audio(src) {
    const el = new OriginalAudio(src);
    window.__audios.push(el);
    return el;
  };
  window.Audio.prototype = OriginalAudio.prototype;
});

await page.goto(BASE, { waitUntil: "networkidle" });
await page.locator(".cell").first().click();
await page.waitForTimeout(1500);

const playing = await page.evaluate(() => window.__audios.map((el) => ({
  file: el.currentSrc.split("/").pop(),
  volume: el.volume,
  loop: el.loop,
  paused: el.paused,
  time: Number(el.currentTime.toFixed(2)),
})));

const beforeMuteCalls = await page.evaluate(() => window.__playCalls);
// 打开菜单/落子（有声操作）后再静音
await page.locator(".palette-item").first().click();
await page.waitForTimeout(300);
const muteButton = page.locator("button.action-button.ghost", { hasText: "声音" });
await muteButton.click();
await page.waitForTimeout(300);
const afterMuteCalls = await page.evaluate(() => window.__playCalls);
const muted = await page.evaluate(() => window.__audios.map((el) => ({ file: el.currentSrc.split("/").pop(), muted: el.muted, paused: el.paused })));

// 静音状态下继续操作，不应新增音效
await page.locator(".cell").nth(1 * 10 + 3).click();
await page.waitForTimeout(400);
const afterSilentAction = await page.evaluate(() => window.__playCalls);

await browser.close();
console.log(JSON.stringify({ playing, beforeMuteCalls, afterMuteCalls, muted, afterSilentAction }, null, 2));
