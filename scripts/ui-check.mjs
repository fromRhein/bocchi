import { chromium } from "playwright-core";

const base = process.env.BOCCHI_URL ?? "http://127.0.0.1:5173/";

function withParams(query) {
  const url = new URL(base);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  return url.href;
}

function log(name, value) {
  steps.push({ name, value });
}

const steps = [];
const pageErrors = [];
const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (error) => pageErrors.push(String(error)));

function cellAt(row, col) {
  return page.locator(".cell").nth((row - 1) * 16 + (col - 1));
}

async function waitHumanTurn() {
  await page.waitForFunction(
    () => window.__bocchi && window.__bocchi.getMatch().locked === false,
    undefined,
    { timeout: 90000 },
  );
}

try {
  // ---------- 场景 A：抽签 + 机器人先手（看得到机器人操作过程） ----------
  await page.goto(withParams({ first: "bot", botms: "350" }), { waitUntil: "load" });
  await page.waitForSelector(".match-overlay");
  log("初始遮罩标题", await page.locator(".match-title").textContent());
  log("初始抽签按钮", await page.locator('[data-action="draw"]').textContent());
  log("抽签前棋盘格数", await page.locator(".cell").count());

  // 滑块：默认 12 步，拖到 15 后标签实时变化
  const slider = page.locator(".depth-slider");
  log("滑块范围", await slider.evaluate((el) => ({ min: el.min, max: el.max, value: el.value })));
  log("滑块默认标签", await page.locator(".depth-label").textContent());
  await slider.evaluate((el) => {
    el.value = "15";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  log("拖到 15 后的标签", await page.locator(".depth-label").textContent());
  log("拖动后 match.depth", await page.evaluate(() => window.__bocchi.getMatch().depth));

  await page.click('[data-action="draw"]');
  log("开局后的深度", await page.evaluate(() => window.__bocchi.getMatch().depth));
  await page.waitForTimeout(200);
  log("机器人回合锁定类", await page.locator(".app.bot-turn").count());
  log("机器人红点", await page.locator(".bot-cursor").count());
  log(
    "候选栏灰度",
    await page.locator(".palette-item").first().evaluate((el) => getComputedStyle(el).filter),
  );
  log(
    "棋盘禁止点击",
    await page.locator(".board").evaluate((el) => getComputedStyle(el).pointerEvents),
  );
  log("对局信息", (await page.locator(".match-info").innerText()).replace(/\n/g, " / "));
  await page.screenshot({ path: ".tmp/bot-turn.png" });
  await waitHumanTurn();
  const botResult = await page.evaluate(() => {
    const state = window.__bocchi.getState();
    let pieces = 0;
    let rail = 0;
    for (const row of state.board) {
      for (const cell of row) {
        if (cell.piece) pieces += 1;
        if (cell.railway) rail += 1;
      }
    }
    return {
      current: state.currentPlayer,
      winner: state.winner,
      pieces,
      rail,
      used: [...window.__bocchi.usedMechanics],
      match: window.__bocchi.getMatch(),
    };
  });
  log("机器人走完后", botResult);
  log("轮到我方", botResult.current === botResult.match.humanSide);
  log("红点已收起", await page.locator(".bot-cursor").count());
  log("机器人摆下的棋子数", botResult.pieces);
  log("机器人用过的机制", botResult.used);
  log("机器人搜索统计", await page.evaluate(() => window.__bocchi.getSearchStats()));
  log(
    "搜索真的跑了多层",
    await page.evaluate(() => {
      const stats = window.__bocchi.getSearchStats();
      return stats.lastDepth >= 2 && stats.elapsedMs < 2500;
    }),
  );

  // ---------- 场景 B：人先手，跑一遍人类操作与基础回归 ----------
  await page.goto(withParams({ first: "human", botms: "0" }), { waitUntil: "load" });
  await page.waitForSelector(".match-overlay");
  await page.click('[data-action="draw"]');
  log("人类先手时棋盘格数", await page.locator(".cell").count());
  log("候选栏数量", await page.locator(".palette-item").count());
  log("矢量图标数量", await page.locator(".cell .piece svg").count());
  log("大本营外框", await page.locator(".piece.base").count());
  log("补给链路", await page.locator(".supply-line").count());
  const line = page.locator(".supply-line").first();
  const offsetBefore = await line.evaluate((el) => el.style.strokeDashoffset);
  await page.waitForTimeout(300);
  const offsetAfter = await line.evaluate((el) => el.style.strokeDashoffset);
  log("补给线偏移", { before: offsetBefore, after: offsetAfter });
  log("补给线在流动", offsetBefore !== offsetAfter);

  // 查看规则弹窗
  await page.getByRole("button", { name: "查看规则" }).click();
  log("规则弹窗小节", await page.locator(".rules-body h2").count());
  await page.locator(".rules-close").click();
  log("规则弹窗关闭后", await page.locator(".rules-overlay").count());

  // 人类落一个步兵
  await page.locator(".palette-item").first().click();
  log("选步兵后的荧光格", await page.locator(".cell.hint").count());
  await cellAt(2, 2).click();
  const humanPiece = await page.evaluate(() => {
    const state = window.__bocchi.getState();
    return {
      piece: state.board[1][1].piece?.type ?? null,
      owner: state.board[1][1].piece?.owner ?? null,
      turnUsed: state.turnUsed,
    };
  });
  log("人类落子", humanPiece);

  // 结束回合 → 机器人应答 → 回到人类回合
  await page.locator(".end-turn").click();
  await waitHumanTurn();
  const afterBotAnswer = await page.evaluate(() => {
    const state = window.__bocchi.getState();
    const match = window.__bocchi.getMatch();
    return {
      current: state.currentPlayer,
      human: match.humanSide,
      locked: match.locked,
      phase: match.phase,
      used: [...window.__bocchi.usedMechanics],
      message: state.message,
    };
  });
  log("机器人应答后", afterBotAnswer);
  log("回合点", await page.locator(".turn-dot").getAttribute("class"));
  log("人类仍可操作", await page.locator(".app.bot-turn").count() === 0);

  // ---------- 场景 C：结束遮罩 + 再来一局 ----------
  await page.evaluate(() => {
    const state = window.__bocchi.getState();
    state.winner = state.currentPlayer;
    window.__bocchi.finishIfWon();
    window.__bocchi.redraw();
  });
  await page.waitForSelector(".match-overlay");
  log("结束标题", await page.locator(".match-title").textContent());
  log("再来一局按钮", await page.locator('[data-action="restart"]').count());
  await page.screenshot({ path: ".tmp/match-over.png" });
  await page.click('[data-action="restart"]');
  await page.waitForSelector('[data-action="draw"]');
  log("重开后的抽签界面", await page.locator(".match-title").textContent());
  await page.click('[data-action="draw"]');
  await page.waitForSelector('[data-action="draw"]', { state: "detached" });
  log("再次开局成功", await page.evaluate(() => window.__bocchi.getMatch().phase));

  // ---------- 场景 E：本地双人（无机器人）+ 工兵图标 ----------
  await page.goto(base, { waitUntil: "load" });
  await page.waitForSelector('[data-mode="local"]');
  log("模式按钮数", await page.locator(".mode-button").count());
  await page.click('[data-mode="local"]');
  await page.waitForTimeout(100);
  log("本地模式标题", await page.locator(".match-title").textContent());
  log("本地模式隐藏滑块", await page.locator(".depth-slider").count());
  log("本地开始按钮", await page.locator('[data-action="draw"]').textContent());
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  log("本地开局状态", await page.evaluate(() => {
    const match = window.__bocchi.getMatch();
    const state = window.__bocchi.getState();
    return { phase: match.phase, mode: match.mode, humanSide: match.humanSide, current: state.currentPlayer };
  }));
  log("本地模式没有机器人锁定", await page.locator(".app.bot-turn").count());

  await page.locator(".palette-item").first().click();
  await cellAt(2, 2).click();
  log("本地红方落子", await page.evaluate(() => window.__bocchi.getState().board[1][1].piece?.type));
  await page.locator(".end-turn").click();
  log("本地换手后当前方", await page.evaluate(() => window.__bocchi.getState().currentPlayer));
  await page.locator(".end-turn").click();
  await page.locator(".cell").nth(1 * 16 + 1).click();
  await page.locator('[data-action="upgrade"]').click();
  log("升级后的单位", await page.evaluate(() => window.__bocchi.getState().board[1][1].piece?.type));
  await page.screenshot({ path: ".tmp/sapper.png" });

  await page.screenshot({ path: "ui-check.png" });

  // ---------- 场景 D：默认 1 秒点击延迟（不加 botms 参数） ----------
  await page.goto(withParams({ first: "bot" }), { waitUntil: "load" });
  await page.waitForSelector('[data-action="draw"]');
  await page.screenshot({ path: ".tmp/match-draw.png" });
  const startedAt = Date.now();
  await page.click('[data-action="draw"]');
  await page.waitForFunction(
    () => window.__bocchi.getState().selectedPiece !== null,
    undefined,
    { timeout: 15000 },
  );
  log("默认首步延迟毫秒", Date.now() - startedAt);
  log("延迟至少 0.9 秒", Date.now() - startedAt >= 900);
} catch (error) {
  log("failed", String(error));
  try {
    await page.screenshot({ path: "ui-check-failed.png" });
  } catch {
    // 截图失败就算了
  }
}

await browser.close();
console.log(JSON.stringify({ steps, pageErrors }, null, 2));
