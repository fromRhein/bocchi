import { readFile, writeFile } from "node:fs/promises";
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

async function cellAt(row, col) {
  const cols = await page.evaluate(() => window.__bocchi.getState().board[0].length);
  return page.locator(".cell").nth((row - 1) * cols + (col - 1));
}

async function waitHumanTurn() {
  await page.waitForFunction(
    () => window.__bocchi && window.__bocchi.getMatch().locked === false && window.__bocchi.getMatch().phase === "playing",
    undefined,
    { timeout: 90000 },
  );
}

try {
  // ---------- 场景 A：对局前设置 + 机器人先手 ----------
  await page.goto(withParams({ first: "bot", botms: "300" }), { waitUntil: "load" });
  await page.waitForSelector(".match-overlay");
  log("初始遮罩标题", await page.locator(".match-title").textContent());
  log("开始按钮文案", await page.locator('[data-action="draw"]').textContent());
  log("抽签前棋盘格数", await page.locator(".cell").count());
  log("思考时间档位", await page.locator(".seg-button").count());
  log("思考档文案", await page.locator(".seg-button").allTextContents());
  log("默认思考时间", await page.evaluate(() => window.__bocchi.getMatch().thinkMs));
  await page.click('[data-think="5000"]');
  log("切到 5 秒", await page.evaluate(() => window.__bocchi.getMatch().thinkMs));
  await page.click('[data-think="1000"]');
  log("两栏弹窗", await page.locator(".match-card.draw .match-columns").count());
  log("左栏设置项", await page.locator(".match-left .config-row").count());
  log("README 标题", await page.locator(".match-readme-title").textContent());
  log("README 内容", await page.evaluate(() => {
    const text = document.querySelector(".match-readme-body")?.textContent ?? "";
    return { hasRepo: text.includes("仓库说明"), hasLog: text.includes("更新日志") };
  }));
  log("仓库链接", await page.locator(".repo-link").getAttribute("href"));
  log("仓库链接文字", await page.locator(".repo-link-text").textContent());
  log("GitHub 标志", await page.locator(".repo-link .github-logo").count());
  log("版本号", await page.locator(".version-label").textContent());
  await page.screenshot({ path: ".tmp/match-columns.png" });

  const boardSlider = page.locator(".config-slider");
  log("棋盘滑块范围", await boardSlider.evaluate((el) => ({ min: el.min, max: el.max, value: el.value })));
  log("棋盘默认标签", (await page.locator(".config-row").nth(1).locator(".config-label").last().textContent()).trim());
  await boardSlider.evaluate((el) => {
    el.value = "8";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  log("拖到 8 行后的标签", (await page.locator(".config-row").nth(1).locator(".config-label").last().textContent()).trim());
  log("拖到 8 行后的 match", await page.evaluate(() => window.__bocchi.getMatch().boardRows));
  log("战争迷雾开关", await page.locator('[data-fog="toggle"]').count());
  log("载入进度按钮", await page.locator('[data-action="import"]').count());
  // R21：人机模式开启阴影，机器人先手时验证提示与敌方补给线被藏起来
  await page.check('[data-fog="toggle"]');
  log("开启战争迷雾", await page.evaluate(() => window.__bocchi.getMatch().fog));

  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await page.waitForTimeout(250);
  log("8 行棋盘格数", await page.locator(".cell").count());
  log("8 行棋盘尺寸", await page.evaluate(() => {
    const state = window.__bocchi.getState();
    return { rows: state.board.length, cols: state.board[0].length };
  }));
  log("机器人回合锁定类", await page.locator(".app.bot-turn").count());
  log("机器人思考中", await page.evaluate(() => window.__bocchi.getMatch().botThinking));
  log("阴影下机器人红点", await page.locator(".bot-cursor").count());
  log("阴影下机器人思考提示", await page.locator(".match-info .bot-thinking").count());
  log("阴影下迷雾格数", await page.locator(".cell.fog").count());
  await page.screenshot({ path: ".tmp/bot-turn.png" });
  await waitHumanTurn();
  const botResult = await page.evaluate(() => {
    const state = window.__bocchi.getState();
    let pieces = 0;
    for (const row of state.board) for (const cell of row) if (cell.piece) pieces += 1;
    return {
      current: state.currentPlayer,
      winner: state.winner,
      pieces,
      used: [...window.__bocchi.usedMechanics],
      match: window.__bocchi.getMatch(),
      stats: window.__bocchi.getSearchStats(),
    };
  });
  log("机器人走完后", botResult);
  log("轮到我方", botResult.current === botResult.match.humanSide);
  log("搜索真的跑了多层", botResult.stats.lastDepth >= 2 && botResult.stats.elapsedMs < 2500);
  log("后台搜索错误", await page.evaluate(() => window.__bocchi.getLastPlanError?.() ?? null));
  log("阴影下右栏提示数", await page.locator(".message").count());
  log("阴影下敌方补给线数", await page.locator(".supply-line.red").count());
  log("阴影下我方补给线数", await page.locator(".supply-line.blue").count());

  // R25：阴影 + 机器人回合时，朝向浮层和按钮灰态也不能出现
  const ghostProbe = await page.evaluate(() => {
    const match = window.__bocchi.getMatch();
    const state = window.__bocchi.getState();
    match.locked = true;
    state.turnUsed = true;
    state.placingAt = { row: 5, col: 5 };
    state.placingType = "artillery";
    window.__bocchi.redraw();
    const item = document.querySelector(".palette-item");
    return {
      ghostClass: document.querySelector(".app")?.classList.contains("fog-bot-turn") ?? false,
      orient: document.querySelectorAll(".orient-layer").length,
      disabled: document.querySelectorAll(".palette-item.disabled").length,
      filter: item ? getComputedStyle(item).filter : null,
      opacity: item ? getComputedStyle(item).opacity : null,
    };
  });
  log("阴影机器人临时反馈", ghostProbe);
  const ghostRestore = await page.evaluate(() => {
    const match = window.__bocchi.getMatch();
    const state = window.__bocchi.getState();
    match.locked = false;
    window.__bocchi.redraw();
    return {
      orient: document.querySelectorAll(".orient-layer").length,
      disabled: document.querySelectorAll(".palette-item.disabled").length,
    };
  });
  log("非阴影下临时反馈恢复", ghostRestore);
  await page.evaluate(() => {
    const state = window.__bocchi.getState();
    state.placingAt = null;
    state.placingType = null;
    state.turnUsed = false;
    window.__bocchi.redraw();
  });

  // R21：铁路建造范围穿透阴影；点到毒气格出现棋盘浮层提示
  await page.locator('[data-choice="railway"]').click();
  await (await cellAt(6, 12)).click();
  log("铁路已选格数", await page.evaluate(() => window.__bocchi.getState().railPlan.length));
  log("阴影里的铁路范围格数", await page.locator(".cell.fog .fog-range").count());
  await (await cellAt(6, 11)).click();
  log("点阴影范围后的已选格", await page.evaluate(() => window.__bocchi.getState().railPlan));
  log("阴影里的已选标记数", await page.locator(".cell.fog .fog-range-picked").count());
  await page.evaluate(() => {
    const state = window.__bocchi.getState();
    state.board[5][9].gas = "red";
    window.__bocchi.redraw();
  });
  await (await cellAt(6, 10)).click();
  log("阴影下建造错误文字", await page.locator(".fog-notice").textContent());
  log("阴影下建造错误状态", await page.evaluate(() => window.__bocchi.getState().buildNotice));
  await page.screenshot({ path: ".tmp/fog-rail.png" });

  // ---------- 场景 B：人类先手 + 朝向浮层 + 悔棋 + 导出导入 ----------
  await page.goto(withParams({ first: "human", botms: "0" }), { waitUntil: "load" });
  await page.waitForSelector(".match-overlay");
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  log("人类先手格数", await page.locator(".cell").count());
  log("战争迷雾格数", await page.locator(".cell.fog").count());
  log("候选栏数量", await page.locator(".palette-item").count());

  // 朝向浮层：炮兵放下前先选横 / 竖
  await page.locator('[data-choice="artillery"]').click();
  await (await cellAt(2, 2)).click();
  log("朝向浮层", await page.locator(".orient-layer").count());
  log("朝向箭头数", await page.locator(".orient-arrow").count());
  log("朝向提示", await page.locator(".orient-tip").textContent());
  await page.screenshot({ path: ".tmp/orientation.png" });
  await page.locator(".orient-cancel").click();
  log("取消后浮层", await page.locator(".orient-layer").count());

  // 落步兵 → 悔棋（人机模式不弹确认，显示机器人同意）
  await page.locator(".palette-item").first().click();
  await (await cellAt(2, 2)).click();
  log("落步兵", await page.evaluate(() => window.__bocchi.getState().board[1][1].piece?.type));
  log("回合用掉后的按钮配色", await page.evaluate(() => {
    const items = [...document.querySelectorAll(".palette-item")];
    return items.map((el) => ({ disabled: el.classList.contains("disabled"), color: getComputedStyle(el).color }));
  }));
  await page.locator('[data-action="undo"]').click();
  log("悔棋后棋子", await page.evaluate(() => window.__bocchi.getState().board[1][1].piece));
  log("悔棋消息", await page.evaluate(() => window.__bocchi.getState().message));

  // 再落一次并结束回合，等机器人应答
  await page.locator(".palette-item").first().click();
  await (await cellAt(2, 2)).click();
  await page.locator(".end-turn").click();
  await waitHumanTurn();
  log("机器人应答后轮到我方", await page.evaluate(() => {
    const state = window.__bocchi.getState();
    const match = window.__bocchi.getMatch();
    return state.currentPlayer === match.humanSide && match.locked === false;
  }));

  // 导出进度
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator('[data-action="export"]').click(),
  ]);
  await download.saveAs(".tmp/progress.json");
  log("导出文件名", download.suggestedFilename());
  // 模拟旧存档：把红方大本营的屏障写成有 owner，导入时应该被归一为中立
  const savedProgress = JSON.parse(await readFile(".tmp/progress.json", "utf8"));
  savedProgress.state.board[0][0].piece.owner = "red";
  await writeFile(".tmp/progress.json", JSON.stringify(savedProgress), "utf8");

  // 结束 → 再来一局回到设置页 → 载入刚才的进度
  await page.evaluate(() => {
    const state = window.__bocchi.getState();
    state.winner = state.currentPlayer;
    window.__bocchi.finishIfWon();
    window.__bocchi.redraw();
  });
  await page.waitForSelector(".match-overlay");
  log("结束标题", await page.locator(".match-title").textContent());
  await page.click('[data-action="restart"]');
  await page.waitForSelector('[data-action="draw"]');
  await page.setInputFiles(".hidden-file", ".tmp/progress.json");
  await page.waitForSelector(".match-overlay", { state: "detached" });
  log("导入后的状态", await page.evaluate(() => {
    const state = window.__bocchi.getState();
    return { message: state.message, phase: window.__bocchi.getMatch().phase, rows: state.board.length, cols: state.board[0].length };
  }));
  log("旧存档屏障归属", await page.evaluate(() => {
    const piece = window.__bocchi.getState().board[0][0].piece;
    return { type: piece?.type, owner: piece?.owner };
  }));
  log("旧存档屏障样式", await (await cellAt(1, 1)).locator(".piece").getAttribute("class"));

  // ---------- 场景 C：本地双人 + 战争迷雾 + 工兵图标 ----------
  await page.goto(base, { waitUntil: "load" });
  await page.waitForSelector('[data-mode="local"]');
  log("模式按钮数", await page.locator(".mode-button").count());
  await page.click('[data-mode="local"]');
  await page.waitForTimeout(100);
  log("本地模式标题", await page.locator(".match-title").textContent());
  log("本地隐藏思考时间", await page.locator(".seg-button").count());
  log("本地隐藏迷雾开关", await page.locator('[data-fog="toggle"]').count());
  log("本地开始按钮", await page.locator('[data-action="draw"]').textContent());
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  log("本地开局状态", await page.evaluate(() => {
    const match = window.__bocchi.getMatch();
    const state = window.__bocchi.getState();
    return { phase: match.phase, mode: match.mode, fog: match.fog, humanSide: match.humanSide, current: state.currentPlayer };
  }));
  log("本地迷雾格数", await page.locator(".cell.fog").count());
  log("本地己方大本营不雾", await page.locator('.cell[data-row="2"][data-col="1"]').evaluate((el) => el.classList.contains("fog")));
  log("本地敌方大本营不雾", await page.locator('.cell[data-row="8"][data-col="16"]').evaluate((el) => el.classList.contains("fog")));
  log("本地红方补给线", await page.locator(".supply-line.red").count());
  log("本地蓝方补给线", await page.locator(".supply-line.blue").count());
  await page.screenshot({ path: ".tmp/fog.png" });

  await page.locator(".palette-item").first().click();
  await (await cellAt(2, 2)).click();
  log("本地红方落子", await page.evaluate(() => window.__bocchi.getState().board[1][1].piece?.type));
  await page.locator(".end-turn").click();
  log("本地换手后当前方", await page.evaluate(() => window.__bocchi.getState().currentPlayer));
  await page.locator(".end-turn").click();
  await (await cellAt(2, 2)).click();
  await page.locator('[data-action="upgrade"]').click();
  log("升级后的单位", await page.evaluate(() => window.__bocchi.getState().board[1][1].piece?.type));
  await page.screenshot({ path: ".tmp/sapper.png" });

  // ---------- 场景 D：机器人操作延迟 0.5 秒 ----------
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
  log("延迟至少 0.45 秒", Date.now() - startedAt >= 450);

  await page.screenshot({ path: "ui-check.png" });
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
