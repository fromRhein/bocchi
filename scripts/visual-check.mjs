// 视觉校验：毒气迷雾、要塞保护荧光、矢量图标特写
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:5173/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
const cellAt = (row, col) => page.locator(".cell").nth((row - 1) * 16 + (col - 1));
const endTurn = () => page.locator(".action-button.primary").click();
const steps = [];

await page.goto(url, { waitUntil: "networkidle" });

// 红方：毒气发生器放在 (2,2)，开口朝下
await page.locator(".palette-item", { hasText: "毒气" }).click();
await cellAt(2, 2).click();
await page.locator(".action-button.direction", { hasText: "↓" }).click();
await endTurn();

// 蓝方：要塞放在 (8,15)，紧挨大本营步兵
await page.locator(".palette-item", { hasText: "要塞" }).click();
await cellAt(8, 15).click();
steps.push(["要塞落地消息", await page.textContent(".message")]);
steps.push(["蓝色保护荧光格数", await page.locator(".cell.shield-blue").count()]);
steps.push(["要塞图标内编号", await page.locator(".cell .icon-serial").allTextContents()]);
await endTurn();

steps.push(["毒气格数", await page.locator(".cell .gas").count()]);
steps.push(["红方补给虚线格数", await page.locator(".cell .supply-edge").count()]);
steps.push(["毒气格上的步兵数", await page.locator(".cell .gas").count()]);

await page.screenshot({ path: ".tmp/visual-board.png", clip: { x: 0, y: 90, width: 700, height: 700 } });
await page.screenshot({ path: ".tmp/visual-right.png", clip: { x: 600, y: 300, width: 680, height: 480 } });
console.log(JSON.stringify({ steps }, null, 2));
await browser.close();
