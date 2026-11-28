import { chromium } from "playwright-core";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: 3 });
await page.goto(process.env.BOCCHI_URL ?? "http://127.0.0.1:4173/", { waitUntil: "networkidle" });
const cellAt = (r, c) => page.locator(".cell").nth((r - 1) * 16 + (c - 1));
// 红方：步兵 (3,2)、要塞 (3,3)，形成一段链路
await page.locator(".palette-item", { hasText: "步兵" }).click();
await cellAt(3, 2).click();
await page.locator(".action-button.primary").click();
await page.locator(".palette-item", { hasText: "要塞" }).click();
await cellAt(3, 3).click();
await page.locator(".action-button.primary").click();
const board = await page.locator(".board").boundingBox();
const cellSize = board.width / 16;
await page.screenshot({
  path: ".tmp/supply-zoom.png",
  clip: { x: board.x, y: board.y, width: cellSize * 5, height: cellSize * 5 },
});
console.log(JSON.stringify({ lines: await page.locator(".supply-line").count() }));
await browser.close();
