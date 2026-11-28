// 验证 docs/play.html 用 file:// 打开可玩、且音频能加载
import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const url = pathToFileURL("D:/bocchi/docs/play.html").href;

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
await page.addInitScript(() => {
  window.__plays = [];
  const rawPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function play(...args) {
    window.__plays.push(this.currentSrc || this.src);
    const p = rawPlay.apply(this, args);
    if (p && typeof p.catch === "function") p.catch(() => {});
    return p;
  };
});
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const failed = [];
page.on("requestfailed", (r) => failed.push(r.url().split("/").pop() + " " + (r.failure()?.errorText ?? "")));

await page.goto(url, { waitUntil: "load" });
await page.locator(".cell").first().click();
await page.waitForTimeout(800);
await page.locator(".palette-item").first().click();
await page.locator(".cell").nth(1 * 10 + 2).click();
await page.waitForTimeout(600);

const plays = await page.evaluate(() => window.__plays.map((s) => s.split("/").pop()));
await page.screenshot({ path: "play-check.png", fullPage: false });
await browser.close();
console.log(JSON.stringify({ plays, pageErrors: errors, failed }, null, 2));
