// 用真实浏览器（Edge）跑一遍最小交互流程，验证 R3 的界面与交互
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:4173/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });

const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") pageErrors.push(message.text());
});

let failed = null;
await page.goto(url, { waitUntil: "networkidle" });

const status = () => page.textContent(".status");
const cellAt = (row, col) => page.locator(".cell").nth((row - 1) * 10 + (col - 1));
const steps = [];
const record = async (name) => steps.push([name, await status()]);

try {

await record("初始状态");
steps.push(["棋盘格数", await page.locator(".cell").count()]);
steps.push(["候选栏按钮数", await page.locator(".palette-item").count()]);

// 红方：步兵落在 (2,2)
await page.locator(".palette-item", { hasText: "步兵" }).click();
steps.push(["红方选步兵后的荧光格数", await page.locator(".cell.hint").count()]);
await cellAt(2, 2).click();
await record("红方落步兵后");

// 红方手动换手
await page.locator(".action-button.primary").click();
await record("红方结束回合后");

// 蓝方：炮兵落在 (15,8)，选择横向
await page.locator(".palette-item", { hasText: "炮兵" }).click();
steps.push(["蓝方可落格数", await page.locator(".cell.hint").count()]);
await cellAt(15, 8).click();
steps.push(["朝向面板按钮数", await page.locator(".panel .action-button").count()]);
await page.locator(".action-button", { hasText: "横" }).click();
await record("蓝方放好炮兵");
steps.push(["炮兵字符", await cellAt(15, 8).locator(".piece").textContent()]);

// 蓝方结束回合 -> 红方 -> 蓝方，下一回合才能行动
await page.locator(".action-button.primary").click();
await page.locator(".action-button.primary").click();
await record("回到蓝方回合");

// 蓝方点炮兵 -> 菜单
await cellAt(15, 8).click();
steps.push(["菜单按钮文字", await page.locator(".panel .action-button").allTextContents()]);

// 转向 -> 竖
await page.locator(".action-button", { hasText: "转向" }).click();
steps.push(["转向面板", await page.locator(".panel-title").textContent()]);
await page.locator(".action-button", { hasText: "竖" }).click();
await record("转向之后");
steps.push(["转向后字符", await cellAt(15, 8).locator(".piece").textContent()]);

// 蓝方结束回合，红方铺 1 格铁路
await page.locator(".action-button.primary").click();
await page.locator(".palette-item", { hasText: "铁路" }).click();
await cellAt(3, 2).click();
await record("红方点选铁路 1 格");
await page.locator(".action-button.primary").click();
await record("铁路结算后");
steps.push(["铁路格数", await page.locator(".cell.railway").count()]);

} catch (error) {
  failed = String(error).slice(0, 400);
}
await page.screenshot({ path: "ui-check.png", fullPage: true });
console.log(JSON.stringify({ steps, pageErrors, failed }, null, 2));
await browser.close();
