// 验证"换过的三个音效"在真实浏览器里仍然会按事件播放：
// 建要塞 → fortress.ogg、换回合 → endturn.ogg、建炮兵 → artillery.ogg
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:4173/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });

// 在页面脚本之前挂钩，记录每个 Audio.play() 的文件名
await page.addInitScript(() => {
  window.__played = [];
  const originalPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    const file = String(this.src).split("/").pop();
    window.__played.push(file);
    return originalPlay.apply(this, args);
  };
});

const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));

const played = () => page.evaluate(() => window.__played.splice(0));
const cellAt = (row, col) => page.locator(".cell").nth((row - 1) * 10 + (col - 1));

await page.goto(url, { waitUntil: "networkidle" });
// 首次手势解锁音频
await page.mouse.click(5, 5);
await played();

const result = {};

// 1) 红方建要塞：(1,2) 的己方步兵相邻，落 (2,2)
await page.locator(".palette-item", { hasText: "要塞" }).click();
await cellAt(2, 2).click();
await page.waitForTimeout(120);
result.fortress = await played();

// 2) 红方换回合
await page.locator(".action-button.primary").click();
await page.waitForTimeout(120);
result.endturn = await played();

// 3) 蓝方建炮兵：(16,8) 相邻，落 (15,8)，再选横向
await page.locator(".palette-item", { hasText: "炮兵" }).click();
await cellAt(15, 8).click();
await page.locator(".action-button", { hasText: "横" }).click();
await page.waitForTimeout(120);
result.artillery = await played();

await browser.close();

const has = (list, file) => list.includes(file);
const checks = {
  "建要塞播放 fortress.ogg": has(result.fortress, "fortress.ogg"),
  "建要塞不再播放铁砧下落": !has(result.fortress, "anvil_land.ogg"),
  "换回合播放 endturn.ogg": has(result.endturn, "endturn.ogg"),
  "建炮兵播放 artillery.ogg": has(result.artillery, "artillery.ogg"),
  "无 pageErrors": pageErrors.length === 0,
};
console.log(JSON.stringify({ result, checks, pageErrors }, null, 2));
process.exitCode = Object.values(checks).every(Boolean) ? 0 : 1;
