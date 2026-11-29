// R10 视觉取证：毒气斜线阴影、红/蓝火力斜线、要塞保护淡底色、大本营外框、规则弹窗
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:5173/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 2 });
const cellAt = (row, col) => page.locator(".cell").nth((row - 1) * 16 + (col - 1));
const endTurn = () => page.locator(".action-button.primary").click();
const shot = (name) => page.screenshot({ path: ".tmp/" + name + ".png" });

await page.goto(url, { waitUntil: "networkidle" });
await shot("r10-initial");

// 红方：毒气发生器 (2,2) 朝下 → 已有毒气 + 预定路径都是绿斜线，没有绿底
await page.locator(".palette-item", { hasText: "毒气" }).click();
await cellAt(2, 2).click();
await page.locator(".action-button.direction", { hasText: "↓" }).click();
await endTurn();
await shot("r10-gas");

// 蓝方：炮兵 (7,15) 横向 → 蓝色斜线火力区
await page.locator(".palette-item", { hasText: "炮兵" }).click();
await cellAt(7, 15).click();
await page.locator(".action-button", { hasText: "横" }).click();
await endTurn();

// 红方：要塞 (3,2) → 红色保护范围（淡底色）
await page.locator(".palette-item", { hasText: "要塞" }).click();
await cellAt(3, 2).click();
await endTurn();

// 蓝方：要塞 (8,15) → 蓝色保护范围
await page.locator(".palette-item", { hasText: "要塞" }).click();
await cellAt(8, 15).click();
await endTurn();

// 红方新回合：毒气发生器头上应该有黄点
await shot("r10-red-turn");
const readyDotCells = await page
  .locator(".cell:has(.ready-dot)")
  .evaluateAll((nodes) => nodes.map((node) => node.dataset.row + "," + node.dataset.col));

// 规则弹窗
await page.locator(".action-button", { hasText: "查看规则" }).click();
await page.waitForTimeout(150);
await shot("r10-rules");

const summary = {
  黄点格: readyDotCells,
  弹窗小节数: await page.locator(".rules-body h2").count(),
  毒气格: await page.locator(".cell.gas-filled").count(),
  毒气预定路径格: await page.locator(".cell.zone-gas").count(),
  火力红: await page.locator(".cell.fire-red").count(),
  火力蓝: await page.locator(".cell.fire-blue").count(),
  保护红: await page.locator(".cell.shield-red").count(),
  保护蓝: await page.locator(".cell.shield-blue").count(),
  大本营外框: await page.locator(".piece.base").count(),
  流动容器: await page.locator(".supply-links").getAttribute("class"),
};
console.log(JSON.stringify(summary, null, 2));
await browser.close();
