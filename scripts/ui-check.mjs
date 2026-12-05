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
// 记录 WebAudio 每次起播的时长与播放速率，用来验证音符盒音高随机、按钮音只在开始界面
await page.addInitScript(() => {
  window.__audioLog = [];
  const push = (duration, rate) => {
    window.__audioLog.push({ duration: Number(duration) || 0, rate: Number(rate) || 1 });
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    try {
      push(this.buffer?.duration ?? 0, this.playbackRate?.value ?? 1);
    } catch {
      // 记录失败不影响播放
    }
    return start.apply(this, args);
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    try {
      push(this.duration, this.playbackRate);
    } catch {
      // 记录失败不影响播放
    }
    return play.apply(this, args);
  };
});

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

// 真人手势：按下后停留跨过一帧重绘再抬起（R31 真机回归）
async function slowPress(target, holdMs = 150) {
  // 整棵面板每 100ms 重建，节点可能在取坐标瞬间被替换：短暂重试几次
  let box = null;
  for (let attempt = 0; attempt < 12 && box === null; attempt += 1) {
    box = await target.boundingBox().catch(() => null);
    if (box === null) await page.waitForTimeout(60);
  }
  if (box === null) throw new Error("按压目标不可见: " + String(target));
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  await page.mouse.up();
  await page.waitForTimeout(180);
}

async function pressCell(row, col, holdMs = 150) {
  const point = await page.evaluate((p) => {
    const cols = window.__bocchi.getState().board[0].length;
    const cells = Array.from(document.querySelectorAll(".cell"));
    const rect = cells[(p.row - 1) * cols + (p.col - 1)].getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }, { row, col });
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.waitForTimeout(holdMs);
  await page.mouse.up();
  await page.waitForTimeout(180);
}

try {
  // ---------- 场景 A：对局前设置 + 机器人先手 ----------
  await page.goto(withParams({ first: "bot", botms: "300" }), { waitUntil: "load" });
  await page.waitForSelector(".match-overlay");
  log("抽签界面已移除说明标题", await page.locator(".match-title").count());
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
  log("README 三星号数量", await page.locator(".match-readme-body strong em").count());
  log("README 规则链接", await page.locator('.match-readme-body a[href="https://github.com/fromRhein/bocchi/blob/main/rules.md"]').count());
  log("README 工作流链接", await page.locator('.match-readme-body a[href="https://github.com/fromRhein/bocchi/blob/main/agent.md"]').count());
  log("仓库链接", await page.locator(".repo-link").getAttribute("href"));
  log("仓库链接文字", await page.locator(".repo-link-text").textContent());
  log("GitHub 标志", await page.locator(".repo-link .github-logo").count());
  log("版本号", await page.locator(".version-label").textContent());
  await page.screenshot({ path: ".tmp/match-columns.png" });
  log("开始弹窗比例", await page.evaluate(() => {
    const card = document.querySelector(".match-card.draw");
    if (!card) return null;
    const rect = card.getBoundingClientRect();
    return { width: Math.round(rect.width), height: Math.round(rect.height), ratio: Number((rect.width / rect.height).toFixed(3)) };
  }));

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
  log("迷雾开关文案", await page.locator(".fog-toggle span").textContent());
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
  log("回合制退出按钮文案", await page.locator('.side [data-action="restart"]').textContent());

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

  // R32：音乐按列表顺序播放
  await page.locator(".music-launch").click();
  await page.waitForSelector(".music-panel:not([hidden])");
  const musicNames = await page.locator(".music-name").allTextContents();
  const musicFirst = await page.locator(".music-now").textContent();
  await page.locator('.music-button[title="下一首"]').click();
  await page.waitForTimeout(220);
  const musicSecond = await page.locator(".music-now").textContent();
  log("音乐按列表顺序下一首", { names: musicNames, first: musicFirst, second: musicSecond, sequential: musicNames.length > 1 && musicNames[1] === musicSecond });
  await page.locator(".music-close").click();

  // R29：铁路点一格立即铺设，不占本回合动作
  await page.locator('[data-choice="railway"]').click();
  log("铁路可选格数", await page.locator(".cell.hint").count());
  await page.locator(".cell.hint").first().click();
  await page.waitForTimeout(120);
  log("铁路单格立即铺设", await page.evaluate(() => {
    const state = window.__bocchi.getState();
    let rails = 0;
    for (const row of state.board) for (const cell of row) if (cell.railway) rails += 1;
    return {
      railsUsed: state.railsUsedThisTurn,
      rails,
      turnUsed: state.turnUsed,
      choice: state.menu?.choice ?? null,
      selectedPiece: state.selectedPiece,
      message: state.message,
    };
  }));
  log("阴影里的铁路范围格数", await page.locator(".cell.fog .fog-range").count());
  await page.screenshot({ path: ".tmp/fog-rail.png" });

  // ---------- 场景 B：人类先手 + 朝向浮层 + 悔棋 + 导出导入 ----------
  await page.goto(withParams({ first: "human", botms: "0" }), { waitUntil: "load" });
  await page.waitForSelector(".match-overlay");
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  log("人类先手格数", await page.locator(".cell").count());
  log("战争迷雾格数", await page.locator(".cell.fog").count());
  log("候选栏数量", await page.locator(".palette-item").count());

  // R33：回合制再次点击同一棋子关闭菜单，菜单不再有取消按钮
  const baseInf = await page.evaluate(() => {
    const s = window.__bocchi.getState();
    for (let row = 0; row < s.board.length; row += 1) {
      for (let col = 0; col < s.board[row].length; col += 1) {
        const piece = s.board[row][col].piece;
        if (piece && piece.type === "infantry" && piece.owner === "red") return { row: row + 1, col: col + 1 };
      }
    }
    return null;
  });
  if (baseInf !== null) {
    const baseCell = page.locator('.cell[data-row="' + baseInf.row + '"][data-col="' + baseInf.col + '"]');
    await baseCell.click();
    const openMenu = await page.evaluate(() => window.__bocchi.getState().menu !== null);
    const menuCancel = await page.locator('.menu [data-action="cancel"]').count();
    await baseCell.click();
    await page.waitForTimeout(100);
    const closedMenu = await page.evaluate(() => window.__bocchi.getState().menu === null && window.__bocchi.getState().selectedPiece === null);
    log("回合制同格再点关闭菜单", { openMenu, menuCancel, closedMenu });
  }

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
  await page.click('.match-overlay [data-action="restart"]');
  await page.waitForSelector(".confirm-overlay");
  log("退出确认文案", await page.locator(".confirm-text").textContent());
  await page.click('[data-action="confirm-ok"]');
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

  // ---------- 场景 C：即时制 + 行动点 + 暂停队列 ----------
  await page.goto(base, { waitUntil: "load" });
  await page.waitForSelector('[data-mode="instant"]');
  log("模式按钮数", await page.locator(".mode-button").count());
  await page.click('[data-mode="instant"]');
  await page.waitForTimeout(100);
  log("即时制抽签界面标题数", await page.locator(".match-title").count());
  log("抽签页不再有行动点档位", await page.locator("[data-tier]").count());
  log("即时制隐藏思考时间", await page.locator("[data-think]").count());
  log("即时制隐藏载入", await page.locator('[data-action="import"]').count());
  log("即时制迷雾开关", await page.locator('[data-fog="toggle"]').count());
  await page.check('[data-fog="toggle"]');
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await page.waitForFunction(() => window.__bocchi.getMatch().mode === "instant" && window.__bocchi.getInstant() !== null);
  log("即时制开局", await page.evaluate(() => {
    const match = window.__bocchi.getMatch();
    const instant = window.__bocchi.getInstant();
    return { mode: match.mode, phase: match.phase, tier: instant.tier, rate: instant.apRate, rows: instant.rows, cells: document.querySelectorAll(".cell").length, fogCells: document.querySelectorAll(".cell.fog").length, apText: document.querySelector(".ap-value")?.textContent };
  }));
  log("即时制开局只显示提示行", { hint: await page.locator(".instant-status .instant-hint").count(), message: await page.locator(".instant-status .message").count() });
  await page.waitForFunction(() => window.__bocchi.getInstant().ap >= 1.5, undefined, { timeout: 15000 });
  const flowOf = () => page.evaluate(() => {
    const state = window.__bocchi.getInstant();
    return {
      tier: state.tier,
      rate: state.apRate,
      speed: document.querySelector(".flow-speed")?.textContent ?? null,
      slowerDisabled: document.querySelector('[data-action="slower"]')?.disabled ?? null,
      fasterDisabled: document.querySelector('[data-action="faster"]')?.disabled ?? null,
    };
  });
  const flowStart = await flowOf();
  await page.evaluate(() => document.querySelector('[data-action="faster"]')?.click());
  await page.waitForTimeout(90);
  const flowFast = await flowOf();
  await page.evaluate(() => document.querySelector('[data-action="slower"]')?.click());
  await page.evaluate(() => document.querySelector('[data-action="slower"]')?.click());
  await page.waitForTimeout(90);
  const flowSlow = await flowOf();
  await page.evaluate(() => document.querySelector('[data-action="faster"]')?.click());
  await page.waitForTimeout(90);
  log("时间流逝控制器", { start: flowStart, fast: flowFast, slow: flowSlow });
  await slowPress(page.locator('[data-action="pause"]'));
  await page.waitForTimeout(120);
  const pausedAt = await page.evaluate(() => { const s = window.__bocchi.getInstant(); return { ap: s.ap, time: s.time }; });
  await page.waitForTimeout(400);
  log("即时制暂停冻结", await page.evaluate((before) => {
    const s = window.__bocchi.getInstant();
    return { paused: s.paused, apSame: Math.abs(s.ap - before.ap) < 0.0001, timeSame: Math.abs(s.time - before.time) < 1 };
  }, pausedAt));
  log("即时制暂停只显示消息行", { message: await page.locator(".instant-status .message").count(), hint: await page.locator(".instant-hint").count() });
  await slowPress(page.locator('[data-choice="barrier"]'));
  log("即时制暂停可建造提示", await page.locator(".cell.hint").count());
  await slowPress(page.locator(".cell.hint").first());
  log("即时制暂停建造立即排入", await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    return {
      queue: s.queue.length,
      jobs: s.jobs.length,
      message: s.message,
      jobDom: document.querySelectorAll(".job").length,
      ghosts: document.querySelectorAll(".piece.job-ghost").length,
      ap: s.ap,
    };
  }));
  await slowPress(page.locator('[data-action="pause"]'));
  log("即时制恢复执行", await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    return { paused: s.paused, queue: s.queue.length, jobs: s.jobs.length, jobDom: document.querySelectorAll(".job").length };
  }));
  await page.waitForTimeout(700);
  log("即时制队列完成", await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    return { jobs: s.jobs.length, railCount: document.querySelectorAll(".rail-seg").length };
  }));
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  log("空格暂停", await page.evaluate(() => window.__bocchi.getInstant().paused));
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  log("空格继续", await page.evaluate(() => window.__bocchi.getInstant().paused));
  await page.screenshot({ path: ".tmp/instant.png" });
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

  // ---------- 场景 E：R26 音符盒、README 渲染、棋盘缩放 ----------
  await page.goto(withParams({ first: "human" }), { waitUntil: "load" });
  await page.waitForSelector('[data-mode="turn"]');
  await page.evaluate(() => {
    window.__audioLog.length = 0;
  });
  await page.click('[data-mode="turn"]');
  await page.waitForTimeout(80);
  const drawClickCount = await page.evaluate(
    () => window.__audioLog.filter((item) => Math.abs(item.duration - 0.279646) < 0.02).length,
  );
  log("开始界面按钮音", drawClickCount);
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await page.waitForTimeout(120);
  await page.evaluate(() => {
    window.__audioLog.length = 0;
  });

  const noteRates = [];
  const readNotes = async () => {
    const result = await page.evaluate(() => {
      const notes = window.__audioLog.filter((item) => item.duration > 0.5);
      const clicks = window.__audioLog.filter((item) => Math.abs(item.duration - 0.279646) < 0.02);
      return { rates: notes.map((item) => item.rate), clickSounds: clicks.length };
    });
    noteRates.push(...result.rates);
    return result;
  };
  const placeInfantry = async () => {
    await page.locator(".palette-item").first().click();
    await page.locator(".cell.hint").first().click();
    await page.waitForTimeout(120);
  };

  await placeInfantry();
  const firstNote = await readNotes();
  log("对局内第一次落子音", firstNote);
  await page.locator(".end-turn").click();
  await waitHumanTurn();
  await page.evaluate(() => {
    window.__audioLog.length = 0;
  });

  await placeInfantry();
  const secondNote = await readNotes();
  log("对局内第二次落子音", secondNote);
  await page.locator(".end-turn").click();
  await waitHumanTurn();
  await page.evaluate(() => {
    window.__audioLog.length = 0;
  });

  await placeInfantry();
  const thirdNote = await readNotes();
  log("对局内第三次落子音", thirdNote);
  log("落子音高随机", new Set(noteRates.map((rate) => rate.toFixed(3))).size >= 2);
  log(
    "对局内没有按钮咔哒",
    firstNote.clickSounds + secondNote.clickSounds + thirdNote.clickSounds === 0,
  );

  const zoomBefore = await page.evaluate(() => Number(document.querySelector(".board")?.dataset.zoom ?? 0));
  const viewportBox = await page.locator(".board-viewport").boundingBox();
  if (viewportBox !== null) {
    await page.mouse.move(viewportBox.x + viewportBox.width / 2, viewportBox.y + viewportBox.height / 2);
    await page.mouse.wheel(0, -320);
    await page.waitForTimeout(180);
  }
  const zoomWheel = await page.evaluate(() => Number(document.querySelector(".board")?.dataset.zoom ?? 0));
  log("滚轮放大棋盘", { before: zoomBefore, after: zoomWheel, bigger: zoomWheel > zoomBefore });

  const pinchBefore = await page.evaluate(() => {
    const board = document.querySelector(".board");
    const viewport = document.querySelector(".board-viewport");
    if (board === null || viewport === null) return 0;
    const before = Number(board.dataset.zoom);
    const fire = (target, type, id, x, y) => {
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: "touch", pointerId: id, clientX: x, clientY: y }),
      );
    };
    fire(viewport, "pointerdown", 11, 300, 300);
    fire(viewport, "pointerdown", 12, 400, 300);
    fire(window, "pointermove", 12, 520, 300);
    fire(window, "pointerup", 12, 520, 300);
    fire(window, "pointerup", 11, 520, 300);
    return before;
  });
  await page.waitForTimeout(150);
  const zoomPinch = await page.evaluate(() => Number(document.querySelector(".board")?.dataset.zoom ?? 0));
  log("双指放大棋盘", { before: pinchBefore, after: zoomPinch, bigger: zoomPinch > pinchBefore });

  // ---------- 场景 F：回合制铁路逐格立即铺设，不占动作 ----------
  await page.goto(withParams({ first: "human" }), { waitUntil: "load" });
  await page.waitForSelector('[data-action="draw"]');
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await page.locator('[data-choice="railway"]').click();
  log("下一回合按钮", await page.locator(".end-turn").textContent());
  log("铁路结算按钮已移除", await page.locator('[data-action="settleRailway"]').count());
  for (let i = 0; i < 3; i += 1) {
    await page.locator(".cell.hint").first().click();
    await page.waitForTimeout(80);
  }
  log("铁路铺满三格", await page.evaluate(() => {
    const state = window.__bocchi.getState();
    let rails = 0;
    for (const row of state.board) for (const cell of row) if (cell.railway) rails += 1;
    return { railsUsed: state.railsUsedThisTurn, rails, turnUsed: state.turnUsed, message: state.message };
  }));
  // ---------- 场景 G：真人慢速按压跨过整棵重绘仍能操作（R31） ----------
  await page.goto(withParams({ first: "human" }), { waitUntil: "load" });
  await page.waitForSelector('[data-mode="instant"]');
  await page.click('[data-mode="instant"]');
  await page.waitForTimeout(100);
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await page.waitForFunction(() => window.__bocchi.getInstant() !== null);
  await page.waitForFunction(() => window.__bocchi.getInstant().ap >= 2.2, undefined, { timeout: 15000 });
  await slowPress(page.locator('[data-action="pause"]'));
  log("慢速按压暂停按钮", await page.evaluate(() => window.__bocchi.getInstant().paused));
  const apBeforeBuild = await page.evaluate(() => window.__bocchi.getInstant().ap);
  await slowPress(page.locator('[data-choice="barrier"]'));
  log("慢速按压建造按钮", await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    return { mode: s.mode, choice: s.placeChoice, hints: document.querySelectorAll(".cell.hint").length };
  }));
  await slowPress(page.locator(".cell.hint").first());
  log("慢速按压棋盘格只生效一次", await page.evaluate((before) => {
    const s = window.__bocchi.getInstant();
    return { queue: s.queue.length, apDelta: Number((before - s.ap).toFixed(3)), message: s.message };
  }, apBeforeBuild));
  await slowPress(page.locator('[data-action="pause"]'));
  await page.waitForTimeout(700);
  log("慢速按压后的建造完成", await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    let barriers = 0;
    for (const row of s.board) for (const cell of row) if (cell.piece?.type === "barrier" && cell.piece.owner === s.humanSide) barriers += 1;
    return { paused: s.paused, jobs: s.jobs.length, barriers };
  }));
  // ---------- 场景 H：迷雾中炮兵瞄准与开炮（R31） ----------
  await page.goto(withParams({ first: "human" }), { waitUntil: "load" });
  await page.waitForSelector('[data-fog="toggle"]');
  await page.check('[data-fog="toggle"]');
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await page.waitForFunction(() => {
    const match = window.__bocchi.getMatch();
    const state = window.__bocchi.getState();
    return match.phase === "playing" && match.locked === false && state.currentPlayer === match.humanSide;
  }, undefined, { timeout: 90000 });
  const fogSetup = await page.evaluate(() => {
    const state = window.__bocchi.getState();
    const me = state.currentPlayer;
    const foe = me === "red" ? "blue" : "red";
    const cols = state.board[0].length;
    const baseCol = me === "red" ? 1 : cols;
    const dir = me === "red" ? 1 : -1;
    let baseRow = 0;
    for (let row = 1; row <= state.board.length; row += 1) {
      const piece = state.board[row - 1][baseCol - 1].piece;
      if (piece && piece.owner === me && (piece.type === "infantry" || piece.type === "sapper")) {
        baseRow = row;
        break;
      }
    }
    const artRow = baseRow;
    const artCol = baseCol + dir;
    const foeRow = baseRow;
    const foeCol = baseCol + dir * 2;
    state.board[artRow - 1][artCol - 1].piece = { type: "artillery", owner: me, hp: 1, orientation: "horizontal" };
    state.board[foeRow - 1][foeCol - 1].piece = { type: "infantry", owner: foe, hp: 1 };
    window.__bocchi.redraw();
    const cells = Array.from(document.querySelectorAll(".cell"));
    return { me, artRow, artCol, foeRow, foeCol, foeFogged: cells[(foeRow - 1) * cols + (foeCol - 1)].classList.contains("fog") };
  });
  log("迷雾炮兵布置", fogSetup);
  await pressCell(fogSetup.artRow, fogSetup.artCol);
  log("开炮按钮已移除", await page.locator('.panel button[data-action="fire"]').count());
  await pressCell(fogSetup.foeRow, fogSetup.foeCol, 160);
  log("迷雾中直接点目标开炮", await page.evaluate((p) => {
    const state = window.__bocchi.getState();
    const target = state.board[p.foeRow - 1][p.foeCol - 1].piece;
    return { hp: target ? target.hp : null, message: state.message, aiming: state.aiming };
  }, fogSetup));
  await page.screenshot({ path: ".tmp/fog-aim.png" });
  // ---------- 场景 I：即时制点击取消、要塞展开与单行提示（R32） ----------
  await page.goto(withParams({ first: "human", botms: "0" }), { waitUntil: "load" });
  await page.waitForSelector('[data-mode="instant"]');
  await page.click('[data-mode="instant"]');
  await page.waitForTimeout(80);
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await page.waitForFunction(() => window.__bocchi.getInstant() !== null);
  await page.waitForTimeout(800);
  log("即时制开局只显示提示行", { hint: await page.locator(".instant-status .instant-hint").count(), message: await page.locator(".instant-status .message").count() });
  const humanInf = await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    for (let row = 0; row < s.board.length; row += 1) {
      for (let col = 0; col < s.board[row].length; col += 1) {
        const piece = s.board[row][col].piece;
        if (piece && piece.type === "infantry" && piece.owner === s.humanSide) return { row: row + 1, col: col + 1 };
      }
    }
    return null;
  });
  if (humanInf !== null) {
    const infCell = page.locator('.cell[data-row="' + humanInf.row + '"][data-col="' + humanInf.col + '"]');
    await infCell.click();
    const firstSelect = await page.evaluate(() => window.__bocchi.getInstant().selected);
    await page.waitForTimeout(150);
    await infCell.click();
    const secondSelect = await page.evaluate(() => window.__bocchi.getInstant().selected);
    log("即时制再次点击取消选择", { firstSelect, secondSelect, cancelled: firstSelect !== null && secondSelect === null });
  }
  await page.waitForFunction(() => window.__bocchi.getInstant().ap >= 3, undefined, { timeout: 15000 });
  await page.locator('.palette-item[data-choice="fortress"]').click();
  await page.locator(".cell.hint").first().click();
  await page.waitForTimeout(3400);
  await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    for (let row = 0; row < s.board.length; row += 1) {
      for (let col = 0; col < s.board[row].length; col += 1) {
        const piece = s.board[row][col].piece;
        if (piece && piece.type === "fortress" && piece.owner === s.humanSide) {
          s.mode = "idle";
          s.placeChoice = null;
          s.selected = { row: row + 1, col: col + 1 };
        }
      }
    }
  });
  await page.waitForTimeout(250);
  const readExpand = () => page.evaluate(() => ({
    buttons: Array.from(document.querySelectorAll(".instant-selection .action-button")).map((b) => ({ text: b.textContent, disabled: b.disabled })),
    note: document.querySelector(".instant-selection .panel-note")?.textContent ?? null,
  }));
  const expandBefore = await readExpand();
  await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    for (let row = 0; row < s.board.length; row += 1) {
      for (let col = 0; col < s.board[row].length; col += 1) {
        const piece = s.board[row][col].piece;
        if (piece && piece.type === "fortress" && piece.owner === s.humanSide) {
          const clock = s.clocks.get(piece);
          if (clock) clock.builtAt = s.time - 11000;
        }
      }
    }
  });
  await page.waitForTimeout(250);
  const expandReady = await readExpand();
  log("即时制要塞展开按钮", { before: expandBefore, ready: expandReady });
  log("即时制底部小字已删除", await page.locator(".instant-help").count());

  // R33：即时制建造朝向浮层与攻击范围
  await page.evaluate(() => { window.__bocchi.getInstant().ap = 20; });
  await page.locator('.palette-item[data-choice="artillery"]').click();
  await page.locator(".cell.hint").first().click();
  log("即时制炮兵朝向浮层", {
    layers: await page.locator(".orient-layer").count(),
    arrows: await page.locator(".orient-arrow").count(),
    tip: await page.locator(".orient-tip").textContent(),
  });
  await page.locator('.orient-arrow[data-orientation="horizontal"]').first().click();
  await page.waitForTimeout(1300);
  await page.locator('.palette-item[data-choice="artillery"]').click();
  const artCoord = await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    for (let row = 0; row < s.board.length; row += 1) {
      for (let col = 0; col < s.board[row].length; col += 1) {
        const piece = s.board[row][col].piece;
        if (piece && piece.type === "artillery" && piece.owner === s.humanSide) return { row: row + 1, col: col + 1 };
      }
    }
    return null;
  });
  if (artCoord !== null) {
    const artCell = page.locator('.cell[data-row="' + artCoord.row + '"][data-col="' + artCoord.col + '"]');
    await artCell.click();
    await page.waitForTimeout(150);
    const artButtons = await page.locator(".instant-selection .action-button").allTextContents();
    log("即时制炮兵攻击范围", {
      cells: await page.locator(".cell.fire-red").count(),
      cancelButton: artButtons.filter((text) => text.includes("取消")).length,
    });
    // R34：炮兵改为直接点目标格开炮——在火力区放一个敌方目标并点它
    const directTarget = await page.evaluate(() => {
      const s = window.__bocchi.getInstant();
      let art = null;
      for (let row = 0; row < s.board.length; row += 1) {
        for (let col = 0; col < s.board[row].length; col += 1) {
          const piece = s.board[row][col].piece;
          if (piece?.type === "artillery" && piece.owner === s.humanSide) {
            art = { row: row + 1, col: col + 1, piece };
          }
        }
      }
      if (art === null) return null;
      const clock = s.clocks.get(art.piece);
      if (clock) clock.readyAt = s.time - 1;
      s.ap = 20;
      const other = s.humanSide === "red" ? "blue" : "red";
      let enemy = null;
      let enemyAt = null;
      for (let row = 0; row < s.board.length && enemy === null; row += 1) {
        for (let col = 0; col < s.board[row].length; col += 1) {
          const piece = s.board[row][col].piece;
          if (piece?.type === "infantry" && piece.owner === other) {
            enemy = piece;
            enemyAt = { row, col };
            break;
          }
        }
      }
      const target = [
        { row: art.row, col: art.col + 1 },
        { row: art.row, col: art.col - 1 },
      ].find((cell) => cell.col >= 1 && cell.col <= s.board[0].length && s.board[cell.row - 1][cell.col - 1].piece === null);
      if (enemy === null || enemyAt === null || target === undefined) return null;
      s.board[enemyAt.row][enemyAt.col].piece = null;
      const cell = s.board[target.row - 1][target.col - 1];
      cell.gas = false;
      cell.piece = enemy;
      return { target, hp: enemy.hp };
    });
    if (directTarget !== null) {
      await page.locator('.cell[data-row="' + directTarget.target.row + '"][data-col="' + directTarget.target.col + '"]').click();
      await page.waitForTimeout(250);
      log("即时制直接点目标开炮", await page.evaluate((info) => {
        const s = window.__bocchi.getInstant();
        const hit = s.board[info.target.row - 1][info.target.col - 1].piece;
        return {
          fired: s.message,
          hpBefore: info.hp,
          hpAfter: hit ? hit.hp : null,
          fireButton: document.querySelectorAll('.instant-selection [data-action="fire"]').length,
        };
      }, directTarget));
    }
    await artCell.click();
    await page.waitForTimeout(150);
    log("即时制再次点击取消选择（炮兵）", await page.evaluate(() => window.__bocchi.getInstant().selected));
  }

  await page.evaluate(() => { window.__bocchi.getInstant().ap = 20; });
  await page.locator('.palette-item[data-choice="poison"]').click();
  await page.locator(".cell.hint").first().click();
  const poisonArrows = await page.locator(".orient-arrow").count();
  const poisonTip = await page.locator(".orient-tip").textContent();
  await page.locator(".orient-arrow").first().click();
  await page.waitForTimeout(1300);
  await page.locator('.palette-item[data-choice="poison"]').click();
  const poisonCoord = await page.evaluate(() => {
    const s = window.__bocchi.getInstant();
    for (let row = 0; row < s.board.length; row += 1) {
      for (let col = 0; col < s.board[row].length; col += 1) {
        const piece = s.board[row][col].piece;
        if (piece && piece.type === "poison" && piece.owner === s.humanSide) return { row: row + 1, col: col + 1 };
      }
    }
    return null;
  });
  let poisonCells = 0;
  if (poisonCoord !== null) {
    await page.locator('.cell[data-row="' + poisonCoord.row + '"][data-col="' + poisonCoord.col + '"]').click();
    await page.waitForTimeout(150);
    poisonCells = await page.locator(".cell.zone-gas").count();
  }
  log("即时制毒气朝向与范围", { poisonArrows, poisonTip, poisonCells });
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