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
    流动容器类名: await page.locator(".supply-links").getAttribute("class"),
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
    落子后流动容器类名: await page.locator(".supply-links").getAttribute("class"),
  });
  // R11：补给链路任何时候都在流动，落子之后也不能停
  const stillBefore = await page
    .locator(".supply-line")
    .first()
    .evaluate((node) => getComputedStyle(node).strokeDashoffset);
  await page.waitForTimeout(400);
  const stillAfter = await page
    .locator(".supply-line")
    .first()
    .evaluate((node) => getComputedStyle(node).strokeDashoffset);
  steps.push([
    "落子后补给线仍在流动",
    {
      容器类名: await page.locator(".supply-links").getAttribute("class"),
      前: stillBefore,
      后: stillAfter,
      在流动: stillBefore !== stillAfter,
    },
  ]);

  await endTurn();
  await record("换手后");

  // 蓝方：炮兵落在 (8,15)，横向
  await page.locator(".palette-item", { hasText: "炮兵" }).click();
  await cellAt(8, 15).click();
  steps.push(["朝向面板", await page.locator(".panel .action-button").allTextContents()]);
  await page.locator(".action-button", { hasText: "横" }).click();
  await record("蓝方放好炮兵（未选中，范围应隐藏）", {
    蓝色火力斜线格数: await page.locator(".cell.fire-blue").count(),
    红色火力斜线格数: await page.locator(".cell.fire-red").count(),
    蓝色保护荧光格数: await page.locator(".cell.shield-blue").count(),
    // 炮兵被补给但自己不传导，应该从补给单位拉出一条淡色支线
    受补给单位支线数: await page.locator(".supply-line.feed").count(),
    支线类名: await page.locator(".supply-line.feed").first().getAttribute("class"),
  });

  // 回到蓝方回合：点炮兵应该出现行动菜单
  await endTurn();
  await endTurn();
  await cellAt(8, 15).click();
  steps.push([
    "炮兵行动菜单（选中后显示火力区）",
    {
      按钮: await page.locator(".panel .action-button").allTextContents(),
      蓝色火力斜线格数: await page.locator(".cell.fire-blue").count(),
    },
  ]);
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

  // 查看规则：弹窗内容直接来自 rules.md
  await page.locator(".action-button", { hasText: "查看规则" }).click();
  steps.push([
    "查看规则弹窗",
    {
      可见: await page.locator(".rules-overlay").isVisible(),
      小节数: await page.locator(".rules-body h2").count(),
      含回合小节: (await page.locator(".rules-body").innerText()).includes("回合与动作"),
    },
  ]);
  await page.locator(".rules-close").click();
  steps.push(["关闭规则弹窗后", { 弹窗数: await page.locator(".rules-overlay").count() }]);

  // R11：范围只在选中时显示；毒气建成当回合不蔓延，且未停住时不能转向
  await page.reload({ waitUntil: "networkidle" });
  steps.push([
    "新局未选中任何单位",
    {
      火力斜线格数: await page.locator(".cell.fire-red, .cell.fire-blue").count(),
      预定毒气路径格数: await page.locator(".cell.zone-gas").count(),
    },
  ]);
  await page.locator(".palette-item", { hasText: "毒气" }).click();
  await cellAt(2, 2).click();
  await page.locator(".action-button.direction", { hasText: "↓" }).click();
  steps.push([
    "放好毒气当回合",
    {
      毒气格数: await page.locator(".cell.gas-filled").count(),
      预定路径格数: await page.locator(".cell.zone-gas").count(),
      黄点数: await page.locator(".ready-dot").count(),
    },
  ]);
  await endTurn();
  await endTurn();
  steps.push([
    "红方新回合（毒气开始蔓延）",
    {
      毒气格数: await page.locator(".cell.gas-filled").count(),
      黄点数: await page.locator(".ready-dot").count(),
    },
  ]);
  await cellAt(2, 2).click();
  const generatorPanel = await page.locator(".panel .action-button").allTextContents();
  steps.push([
    "选中毒气发生器（未停住不能转向，但显示预定路径）",
    {
      面板按钮: generatorPanel,
      有转向项: generatorPanel.includes("毒气转向"),
      预定毒气路径格数: await page.locator(".cell.zone-gas").count(),
    },
  ]);
  await page.locator(".action-button", { hasText: "取消" }).click();

  // R12：炮兵开炮不占本回合行动（每门每回合一次），开完炮同回合还能落子
  await page.reload({ waitUntil: "networkidle" });
  await page.locator(".palette-item", { hasText: "炮兵" }).click();
  await cellAt(2, 2).click();
  await page.locator(".action-button", { hasText: "横" }).click();
  // 建造用掉了本回合行动：换手一圈回到红方，才验证「开炮免费」
  await endTurn();
  await endTurn();
  const readyBeforeFire = await page.locator(".ready-dot").count();
  await cellAt(2, 2).click();
  const firePanel = await page.locator(".panel .action-button").allTextContents();
  await page.locator(".action-button", { hasText: "开炮" }).click();
  await cellAt(2, 1).click();
  steps.push([
    "炮兵开炮后（开炮不占行动）",
    {
      菜单含开炮: firePanel.includes("开炮"),
      开炮前黄点数: readyBeforeFire,
      大本营步兵数: await page.locator(".piece.base").count(),
      消息: await page.locator(".message").innerText(),
      黄点数: await page.locator(".ready-dot").count(),
    },
  ]);
  await page.locator(".palette-item", { hasText: "步兵" }).click();
  await cellAt(3, 2).click();
  steps.push([
    "开炮同回合仍可落子",
    {
      消息: await page.locator(".message").innerText(),
      格子有棋子: (await cellAt(3, 2).locator(".piece").count()) > 0,
    },
  ]);
  await cellAt(2, 2).click();
  steps.push(["炮击后同一门炮兵本回合菜单", await page.locator(".panel .action-button").allTextContents()]);
} catch (error) {
  failed = String(error).slice(0, 400);
}
await page.screenshot({ path: "ui-check.png", fullPage: true });
console.log(JSON.stringify({ steps, pageErrors, failed }, null, 2));
await browser.close();
