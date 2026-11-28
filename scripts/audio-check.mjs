// 音频探针：验证点击后音效元素确实被创建并调用 play()（headless 下不校验真实出声）
import { chromium } from "playwright-core";

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const BASE = process.env.BASE_URL ?? "http://localhost:4173/";

const browser = await chromium.launch({ executablePath: EDGE, headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });

// 在页面脚本运行前挂钩 HTMLMediaElement.prototype.play
await page.addInitScript(() => {
  window.__plays = [];
  const rawPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function play(...args) {
    window.__plays.push({ src: this.currentSrc || this.src, loop: this.loop, volume: this.volume });
    const result = rawPlay.apply(this, args);
    if (result && typeof result.catch === "function") result.catch(() => {});
    return result;
  };
});

const errors = [];
page.on("pageerror", (err) => errors.push(String(err)));

await page.goto(BASE, { waitUntil: "networkidle" });

// 第一次点击：解锁音频 + 环境音/配乐
await page.locator(".cell").nth(1 * 10 + 1).click();
await page.waitForTimeout(1200);

const afterFirstClick = await page.evaluate(() => window.__plays);

// 选中「步兵」再落子：应依次出现 click（选棋子）与 place（落子）音效
await page.locator(".palette-item").first().click();
await page.waitForTimeout(200);
await page.locator(".cell").nth(1 * 10 + 2).click();
await page.waitForTimeout(400);
const afterSecondClick = await page.evaluate(() => window.__plays);

// 静音按钮
const muteLabelBefore = (await page.locator("button.action-button.ghost").last().textContent())?.trim();
await page.locator("button.action-button.ghost").last().click();
await page.waitForTimeout(300);
const afterMute = await page.evaluate(() => ({
  plays: window.__plays.length,
  paused: [...document.querySelectorAll("audio")].map((el) => ({ src: el.currentSrc.split("/").pop(), paused: el.paused })),
}));
const muteLabelAfter = (await page.locator("button.action-button.ghost").last().textContent())?.trim();

await browser.close();

const audioEls = afterMute.paused;
console.log(JSON.stringify({
  firstClickPlays: afterFirstClick.length,
  firstClickSources: afterFirstClick.map((p) => p.src.split("/").pop()),
  secondClickPlays: afterSecondClick.length - afterFirstClick.length,
  audioElements: audioEls,
  muteLabelBefore,
  muteLabelAfter,
  pageErrors: errors,
}, null, 2));
