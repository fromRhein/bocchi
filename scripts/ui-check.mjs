// 用真实浏览器（Edge）跑一遍界面与交互流程
// 棋盘是横版 16 列 × 10 行，所以第 (row, col) 格的序号是 (row-1)*16 + (col-1)
// 除游戏流程外，这里还断言两件 R8 的事：声音真的走 WebAudio 播出去、补给线是动画虚线。
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:4173/";
// --autoplay-policy：无头浏览器默认会拦自动播放，这个参数让它和"用户点过页面"一样
const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

// 在页面脚本之前埋钩子，统计 AudioContext 与 AudioBufferSourceNode.start，
// 用来证明声音不是"调用了 play() 就算数"，而是真的送去声卡播放。
await page.addInitScript(() => {
  const probe = { contexts: 0, starts: 0, instances: [] };
  window.__audioProbe = probe;
  const NativeContext = window.AudioContext;
  if (typeof NativeContext === "function") {
    class ProbedContext extends NativeContext {
      constructor(...args) {
        super(...args);
        probe.contexts += 1;
        probe.instances.push(this);
      }
    }
    window.AudioContext = ProbedContext;
  }
  const nativeStart = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    probe.starts += 1;
    return nativeStart.apply(this, args);
  };
});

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

  const animationName = await page
    .locator(".supply-line")
    .first()
    .evaluate((node) => getComputedStyle(node).animationName);
  // 虚线是否真的在流动：隔 400ms 取两次 stroke-dashoffset，看有没有变化
  const dashBefore = await page
    .locator(".supply-line")
    .first()
    .evaluate((node) => getComputedStyle(node).strokeDashoffset);
  await page.waitForTimeout(400);
  const dashAfter = await page
    .locator(".supply-line")
    .first()
    .evaluate((node) => getComputedStyle(node).strokeDashoffset);

  await record("初始状态", {
    棋盘格数: await page.locator(".cell").count(),
    候选栏按钮数: await page.locator(".palette-item").count(),
    矢量棋子数: await page.locator(".piece svg").count(),
    补给链路条数: await page.locator(".supply-line").count(),
    当前方高亮链路: await page.locator(".supply-line.active").count(),
    旧的补给描边数: await page.locator(".supply-edge").count(),
    补给链路动画: animationName,
    虚线位移: { 前: dashBefore, 后: dashAfter, 在流动: dashBefore !== dashAfter },
    静音按钮数: await page.locator(".action-button", { hasText: "🔊" }).count(),
    回合点: await page.locator(".turn-dot").getAttribute("class"),
  });

  // 红方：步兵落在 (2,2)
  await page.locator(".palette-item", { hasText: "步兵" }).click();
  steps.push(["红方选步兵后的荧光格数", await page.locator(".cell.hint").count()]);
  await cellAt(2, 2).click();
  await record("红方落步兵后", {
    该格有棋子: (await cellAt(2, 2).locator(".piece").count()) > 0,
    补给链路条数: await page.locator(".supply-line").count(),
  });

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
    // 炮兵被补给但自己不传导，应该从补给单位拉出一条淡色支线
    受补给单位支线数: await page.locator(".supply-line.feed").count(),
    支线类名: await page.locator(".supply-line.feed").first().getAttribute("class"),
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
  await record("铁路结算后", {
    铁路格数: await page.locator(".cell.railway").count(),
    补给链路条数: await page.locator(".supply-line").count(),
  });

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

  // 声音：等一会儿让音频解码完成，再取统计
  await page.waitForFunction(() => window.__audioProbe && window.__audioProbe.starts > 0, null, {
    timeout: 20000,
  });
  const audioProbe = await page.evaluate(() => {
    const probe = window.__audioProbe;
    return {
      contexts: probe.contexts,
      starts: probe.starts,
      states: probe.instances.map((context) => context.state),
      currentTime: probe.instances.map((context) => Math.round(context.currentTime)),
      sfxSources: probe.starts,
    };
  });
  steps.push(["声音探针（WebAudio）", audioProbe]);
} catch (error) {
  failed = String(error).slice(0, 400);
}
await page.screenshot({ path: "ui-check.png", fullPage: true });
console.log(JSON.stringify({ steps, pageErrors, failed }, null, 2));
await browser.close();
