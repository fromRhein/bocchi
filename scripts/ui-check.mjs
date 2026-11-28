// 用真实浏览器（Edge）跑一遍最小交互流程，验证棋盘渲染与落子逻辑
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:5173/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") pageErrors.push(message.text());
});

await page.goto(url, { waitUntil: "networkidle" });

const status = () => page.textContent(".status");
const cellAt = (row, col) => page.locator(".cell").nth((row - 1) * 10 + (col - 1));

const steps = [];
steps.push(["初始状态", await status()]);
steps.push(["棋盘格数", await page.locator(".cell").count()]);
steps.push(["候选栏按钮数", await page.locator(".palette-item").count()]);

await page.locator(".palette-item", { hasText: "铁路" }).click();
steps.push(["选中铁路", await status()]);
steps.push(["高亮格数", await page.locator(".cell.cell--highlight").count()]);

await cellAt(2, 1).click();
steps.push(["点第1格", await status()]);
await cellAt(2, 2).click();
steps.push(["点第2格", await status()]);
await cellAt(2, 3).click();
steps.push(["点第3格", await status()]);
steps.push(["铁路地形格数", await page.locator(".cell--rail").count()]);
steps.push(["换手后高亮格数", await page.locator(".cell.cell--highlight").count()]);

await page.locator(".palette-item", { hasText: "步兵" }).click();
steps.push(["蓝方选步兵", await status()]);
steps.push(["蓝方可落格数", await page.locator(".cell.cell--highlight").count()]);

await page.screenshot({ path: "ui-check.png", fullPage: true });
console.log(JSON.stringify({ steps, pageErrors }, null, 2));
await browser.close();
