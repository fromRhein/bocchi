// R11 视觉取证：补给线更粗且始终流动、毒气时序、范围只在选中时显示
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:5173/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 820 }, deviceScaleFactor: 2 });
const cellAt = (row, col) => page.locator(".cell").nth((row - 1) * 16 + (col - 1));
const endTurn = () => page.locator(".action-button.primary").click();
const shot = (name) => page.screenshot({ path: ".tmp/" + name + ".png" });

await page.goto(url, { waitUntil: "networkidle" });
const mainWidth = await page
  .locator(".supply-line:not(.feed)")
  .first()
  .evaluate((node) => getComputedStyle(node).strokeWidth);
const feedWidth = await page
  .locator(".supply-line.feed")
  .first()
  .evaluate((node) => getComputedStyle(node).strokeWidth)
  .catch(() => "none");
await shot("r11-initial");

// 红方毒气 (2,2) 朝下：建成当回合不应有绿色格
await page.locator(".palette-item", { hasText: "毒气" }).click();
await cellAt(2, 2).click();
await page.locator(".action-button.direction", { hasText: "↓" }).click();
const gasAfterPlace = await page.locator(".cell.gas-filled").count();
await shot("r11-gas-placed");

// 红方新回合：开始蔓延 1 格；选中发生器看预定路径
await endTurn();
await endTurn();
const gasAfterTurn = await page.locator(".cell.gas-filled").count();
await cellAt(2, 2).click();
const gasPath = await page.locator(".cell.zone-gas").count();
await shot("r11-gas-selected");

// 取消后蓝方放炮兵并选中，火力区才出现
await page.locator(".action-button", { hasText: "取消" }).click();
await endTurn();
await page.locator(".palette-item", { hasText: "炮兵" }).click();
await cellAt(7, 15).click();
await page.locator(".action-button", { hasText: "横" }).click();
const fireUnselected = await page.locator(".cell.fire-blue").count();
await endTurn();
await endTurn();
await cellAt(7, 15).click();
const fireSelected = await page.locator(".cell.fire-blue").count();
await shot("r11-fire-selected");

console.log(
  JSON.stringify(
    { 主干线宽: mainWidth, 支线线宽: feedWidth, 放好毒气格数: gasAfterPlace, 新回合毒气格数: gasAfterTurn, 选中后预定路径: gasPath, 未选中火力格: fireUnselected, 选中后火力格: fireSelected },
    null,
    2,
  ),
);
await browser.close();
