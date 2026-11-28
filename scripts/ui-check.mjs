// 用真实浏览器（Edge）跑一遍 R7 的界面与交互流程
// 棋盘是横版 16 列 × 10 行，所以第 (row, col) 格的序号是 (row-1)*16 + (col-1)
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:4173/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") pageErrors.push(message.text());
});

const steps = [];
const record = async (name, extra) => {
  const data = { 消息: await page.textContent(".message") };
  if (extra) Object.assign(data, extra);
  steps.push([name, data]);
};
const cellAt = (row, col) => page.locator(".cell").nth((row - 1) * 16 + (col - 1));
const endTurn = () => page.locator(".action-button.primary").click();

let failed = null;
try {
  await page.goto(url, { waitUntil: "networkidle" });

  await record("初始状态", {
    棋盘格数: await page.locator(".cell").count(),
    候选栏按钮数: await page.locator(".palette-item").count(),
    矢量棋子数: await page.locator(".piece svg").count(),
    补给虚线格数: await page.locator(".supply-edge").count(),
    回合点: await page.locator(".turn-dot").getAttribute("class"),
  });

  // 红方：步兵落在 (2,2)
  await page.locator(".palette-item", { hasText: "步兵" }).click();
  steps.push(["红方选步兵后的荧光格数", await page.locator(".cell.hint").count()]);
  await cellAt(2, 2).click();
  await record("红方落步兵后", { 该格有棋子: (await cellAt(2, 2).locator(".piece").count()) > 0 });

  await endTurn();
  await record("换手后");

  // 蓝方：炮兵落在 (8,15)，横向
  await page.locator(".palette-item", { hasText: "炮兵" }).click();
  await cellAt(8, 15).click();
  steps.push(["朝向面板", await page.locator(".panel .action-button").allTextContents()]);
  await page.locator(".action-button", { hasText: "横" }).click();
  await record("蓝方放好炮兵", {
    红色火力斜线格数: await page.locator(".cell.zone-fire").count(),
    蓝色保护荧光格数: await page.locator(".cell.shield-blue").count(),
  });

  // 回到蓝方回合：点炮兵应该出现行动菜单
  await endTurn();
  await endTurn();
  await cellAt(8, 15).click();
  steps.push(["炮兵行动菜单", await page.locator(".panel .action-button").allTextContents()]);
  await page.locator(".action-button", { hasText: "转向" }).click();
  await page.locator(".action-button", { hasText: "竖" }).click();
  await record("炮兵转向后");

  // 红方：铁路铺在自己的步兵身上
  await endTurn();
  await page.locator(".palette-item", { hasText: "铁路" }).click();
  await cellAt(3, 1).click();
  steps.push(["已点选铁路格数", await page.locator(".cell.picked").count()]);
  await endTurn();
  await record("铁路结算后", { 铁路格数: await page.locator(".cell.railway").count() });

  // 蓝方 -> 红方，点步兵看升级选项
  await endTurn();
  await cellAt(2, 2).click();
  steps.push(["步兵行动菜单", await page.locator(".panel .action-button").allTextContents()]);
  await page.locator(".action-button", { hasText: "升级为工兵" }).click();
  await record("升级为工兵后");

  // 下一回合点工兵，应出现拆除选项
  await endTurn();
  await endTurn();
  await cellAt(2, 2).click();
  steps.push(["工兵行动菜单", await page.locator(".panel .action-button").allTextContents()]);
} catch (error) {
  failed = String(error).slice(0, 400);
}
await page.screenshot({ path: "ui-check.png", fullPage: true });
console.log(JSON.stringify({ steps, pageErrors, failed }, null, 2));
await browser.close();
