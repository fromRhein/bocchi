import { chromium } from "playwright-core";
import { spawn } from "node:child_process";

const port = Number(process.env.BOCCHI_PORT ?? 4174);
const base = `http://127.0.0.1:${port}/`;
// 直接起 node 跑 vite，避免 Windows 上 cmd→pnpm→node 的进程树杀不干净
const server = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "preview",
    "--port",
    String(port),
    "--strictPort",
    "--host",
    "127.0.0.1",
    "--bypass-lock",
  ],
  { stdio: "ignore" },
);

const steps = [];
const pageErrors = [];
const consoleErrors = [];
const failures = [];
function log(name, value) {
  steps.push({ name, value });
  console.log("· " + name + ": " + JSON.stringify(value));
}
function expect(name, ok, detail) {
  if (!ok) failures.push({ name, detail });
  console.log((ok ? "✓ " : "✗ ") + name + (detail === undefined ? "" : " " + JSON.stringify(detail)));
}
async function waitServer() {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(base);
      if (response.ok) return;
    } catch {
      // 预览服务还没起来
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("预览服务启动超时: " + base);
}

const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: [
    "--autoplay-policy=no-user-gesture-required",
    "--enable-unsafe-swiftshader",
    "--use-angle=swiftshader",
    "--ignore-gpu-blocklist",
    "--disable-gpu-vsync",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
  ],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
// 软件渲染在 CI 机器上可能只有 2 FPS，轮询改用定时器并放宽超时
const waitFor = (fn, arg, options = {}) =>
  page.waitForFunction(fn, arg, { polling: 100, timeout: Math.max(options.timeout ?? 0, 30000) });
page.on("pageerror", (error) => pageErrors.push(String(error)));
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});

async function sceneInfo() {
  return page.evaluate(() => window.__bocchi3d?.info?.() ?? null);
}
async function waitScene() {
  await waitFor(
    () => {
      const canvas = document.querySelector("canvas.scene3d-canvas");
      const info = window.__bocchi3d?.info?.();
      return canvas !== null && canvas.clientWidth > 0 && info !== null && info.calls > 0 && info.triangles > 0;
    },
    undefined,
    { timeout: 45000 },
  );
}
async function openTitle(query = "?first=human&botms=0") {
  await page.goto(base + query, { waitUntil: "load" });
  await page.waitForSelector("#boot", { state: "detached", timeout: 60000 });
  await page.waitForSelector(".match-card.draw", { timeout: 30000 });
}

try {
  await waitServer();

  // ---------- 标题页：版本、4:3 双栏、3D 开关、音乐顺序 ----------
  await openTitle();
  log("版本号", await page.locator(".version-label").textContent());
  expect("版本号为 v0.4 公测版", (await page.locator(".version-label").textContent()).includes("v0.4"));
  const layout = await page.evaluate(() => {
    const card = document.querySelector(".match-card.draw").getBoundingClientRect();
    const left = document.querySelector(".match-left").getBoundingClientRect();
    const readme = document.querySelector(".match-readme").getBoundingClientRect();
    const grid = getComputedStyle(document.querySelector(".match-columns")).gridTemplateColumns;
    return {
      ratio: Number((card.width / card.height).toFixed(3)),
      grid,
      sideBySide: Math.abs(left.top - readme.top) < 2 && readme.left > left.right - 1,
      readmeBorder: getComputedStyle(document.querySelector(".match-readme")).borderLeftWidth,
    };
  });
  log("标题页布局", layout);
  expect("标题卡比例 4:3", Math.abs(layout.ratio - 4 / 3) < 0.03, layout.ratio);
  expect("左右双栏并排", layout.sideBySide);
  expect("双栏为两列网格", layout.grid.split(" ").length === 2, layout.grid);
  expect("README 左侧分隔线", layout.readmeBorder !== "0px");
  log("3D 开关数量", await page.locator('[data-use3d="toggle"]').count());
  expect("标题页不再有 3D 绘图开关", (await page.locator('[data-use3d="toggle"]').count()) === 0);
  expect("不再有开炮按钮文案", (await page.locator("text=开炮").count()) === 0);

  // 3D 已是程序本体：进入对局即创建画布，2D 棋盘仅作回退保留
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await waitScene();
  log("对局棋盘格数", await page.locator(".cell").count());
  expect("2D 棋盘仍作为回退存在", (await page.locator(".cell").count()) > 0);
  expect("默认创建 3D 画布", (await page.locator("canvas.scene3d-canvas").count()) === 1);
  expect("默认带 use-3d 类", (await page.locator(".app.use-3d").count()) === 1);

  // 音乐初始顺序：v0.4 → v0.3（v0.4 默认优先级最高）
  await page.locator(".music-launch").click();
  await page.waitForSelector(".music-panel:not([hidden])");
  const firstTrack = (await page.locator(".music-now").textContent()) ?? "";
  await page.locator('.music-button[title="下一首"]').click();
  await page.waitForTimeout(260);
  const secondTrack = (await page.locator(".music-now").textContent()) ?? "";
  log("音乐顺序", { firstTrack, secondTrack });
  expect("音乐从 v0.4 起播", firstTrack.includes("v0.4"), firstTrack);
  expect("下一首是 v0.3", secondTrack.includes("v0.3"), secondTrack);
  await page.locator(".music-close").click();

  // ---------- 回合制 3D ----------
  await openTitle();
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await waitScene();
  const info0 = await sceneInfo();
  log("3D 首帧", info0);
  expect("WebGL 已出帧", info0.calls > 0 && info0.triangles > 0);
  expect("画布有尺寸", info0.canvas[0] > 400 && info0.canvas[1] > 300);
  expect("棋子上屏", info0.pieces >= 8, info0.pieces);
  expect("进入正俯视", Math.abs(info0.zoom) < 0.001);
  expect("开局不偏移", Math.abs(info0.panX) < 0.001 && Math.abs(info0.panZ) < 0.001);
  expect("3D 类已加", (await page.locator(".app.use-3d").count()) === 1);
  expect("2D 棋盘隐藏", (await page.evaluate(() => getComputedStyle(document.querySelector(".board")).visibility)) === "hidden");

  const box = await page.locator("canvas.scene3d-canvas").boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 90, cy + 45, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const infoDrag0 = await sceneInfo();
  expect("全瞰时拖动不平移", Math.abs(infoDrag0.panX) < 0.001 && Math.abs(infoDrag0.panZ) < 0.001, infoDrag0);

  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -620);
  await page.waitForTimeout(900);
  const infoZoom = await sceneInfo();
  log("滚轮放大后", { zoom: infoZoom.zoom, panX: infoZoom.panX, panZ: infoZoom.panZ });
  expect("滚轮可放大", infoZoom.zoom > 0.25, infoZoom.zoom);
  expect("放大后仍居中", Math.abs(infoZoom.panX) < 0.001 && Math.abs(infoZoom.panZ) < 0.001);

  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 80, cy + 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const infoPan = await sceneInfo();
  log("放大后拖动", { panX: infoPan.panX, panZ: infoPan.panZ });
  expect("放大后可平移", Math.abs(infoPan.panX) + Math.abs(infoPan.panZ) > 0.05);

  // 复位到开局全瞰：放大后只有中间几列在视野内，复位后再点边缘棋子
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, 3200);
  await waitFor(() => (window.__bocchi3d?.info?.().zoom ?? 1) < 0.02, undefined, { timeout: 8000 });
  const infoReset = await sceneInfo();
  expect("滚轮缩小回全瞰", infoReset.zoom < 0.02, infoReset.zoom);

  // 点击 3D 棋盘上的己方步兵：射线应命中同一格并弹回 2D 状态
  const target = await page.evaluate(() => {
    const state = window.__bocchi.getState();
    const rect = document.querySelector("canvas.scene3d-canvas").getBoundingClientRect();
    for (let row = 0; row < state.board.length; row += 1) {
      for (let col = 0; col < state.board[row].length; col += 1) {
        const piece = state.board[row][col].piece;
        if (piece === null || piece.type !== "infantry" || piece.owner !== state.currentPlayer) continue;
        const point = window.__bocchi3d.screenOf(row + 1 + "," + (col + 1));
        if (point === null) continue;
        if (point.x < rect.left + 12 || point.x > rect.right - 12) continue;
        if (point.y < rect.top + 12 || point.y > rect.bottom - 12) continue;
        return { row: row + 1, col: col + 1, point };
      }
    }
    return null;
  });
  if (target !== null) {
    await page.mouse.click(target.point.x, target.point.y);
    await page.waitForTimeout(300);
    const picked = await page.evaluate(() => {
      const state = window.__bocchi.getState();
      return { menu: state.menu, selectedPiece: state.selectedPiece, message: state.message };
    });
    log("点击 3D 棋子后", { target, picked });
    expect("3D 点击命中同格棋子", picked.menu !== null || picked.selectedPiece !== null);
  } else {
    expect("找到可点击的己方步兵", false);
  }

  // 3D 朝向箭头：选炮兵 → 点荧光格 → 四向箭头 + 取消浮在棋盘上，点右箭头完成朝向
  await openTitle();
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await waitScene();
  await page.click('.palette-item[data-choice="artillery"]');
  await page.waitForTimeout(200);
  const hintCell = await page.evaluate(() => {
    const rect = document.querySelector("canvas.scene3d-canvas").getBoundingClientRect();
    const cells = [...document.querySelectorAll(".cell.hint")];
    for (const cell of cells) {
      const key = cell.dataset.row + "," + cell.dataset.col;
      const point = window.__bocchi3d.screenOf(key);
      if (point === null) continue;
      if (point.x < rect.left + 20 || point.x > rect.right - 20) continue;
      if (point.y < rect.top + 20 || point.y > rect.bottom - 20) continue;
      return { key, point };
    }
    return null;
  });
  log("3D 炮兵落子格", hintCell);
  expect("找到 3D 荧光落子格", hintCell !== null);
  if (hintCell !== null) {
    await page.mouse.click(hintCell.point.x, hintCell.point.y);
    await page.waitForTimeout(500);
    const infoArrows = await sceneInfo();
    log("3D 炮兵朝向箭头", { arrows: infoArrows.arrows });
    expect("3D 显示四向箭头与取消", infoArrows.arrows === 5, infoArrows.arrows);
    const parts = hintCell.key.split(",").map(Number);
    const rightKey = parts[0] + "," + (parts[1] + 1);
    const arrowPoint = await page.evaluate((key) => window.__bocchi3d.screenOf(key), rightKey);
    await page.mouse.click(arrowPoint.x, arrowPoint.y);
    await page.waitForTimeout(500);
    const after = await page.evaluate((key) => {
      const state = window.__bocchi.getState();
      const rc = key.split(",").map(Number);
      const piece = state.board[rc[0] - 1][rc[1] - 1].piece;
      return { placingAt: state.placingAt, piece: piece === null ? null : { type: piece.type, orientation: piece.orientation }, arrows: window.__bocchi3d.info().arrows };
    }, hintCell.key);
    log("3D 点击箭头后", after);
    expect("3D 箭头完成朝向", after.placingAt === null && after.arrows === 0, after);
    expect("炮兵横向落子", after.piece !== null && after.piece.type === "artillery" && after.piece.orientation === "horizontal", after.piece);
  }

  // 退出：销毁 WebGL，回到抽签页
  await page.evaluate(() => {
    const state = window.__bocchi.getState();
    state.winner = state.currentPlayer;
    window.__bocchi.finishIfWon();
    window.__bocchi.redraw();
  });
  await page.waitForSelector(".match-overlay");
  await page.click('.match-overlay [data-action="restart"]');
  await page.waitForSelector(".confirm-overlay");
  await page.click('[data-action="confirm-ok"]');
  await page.waitForSelector('[data-action="draw"]');
  await page.waitForTimeout(500);
  expect("退出后画布已移除", (await page.locator("canvas.scene3d-canvas").count()) === 0);

  // ---------- 毒气淡出：撤掉毒气格后云团先变淡、再移除 ----------
  await openTitle();
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await waitScene();
  const gasInjected = await page.evaluate(() => {
    const state = window.__bocchi.getState();
    for (let row = 2; row < state.board.length - 2; row += 1) {
      for (let col = 2; col < state.board[row].length - 2; col += 1) {
        const cell = state.board[row][col];
        if (cell.piece === null && !cell.railway && !cell.gas) {
          cell.gas = true;
          cell.gasSource = state.currentPlayer;
          window.__bocchi.redraw();
          return { row, col };
        }
      }
    }
    return null;
  });
  expect("找到毒气测试格", gasInjected !== null);
  await waitFor(
    () => {
      const info = window.__bocchi3d?.info?.();
      return info !== undefined && info.gasClouds > 0 && info.gasOpacity > 0.3;
    },
    undefined,
    { timeout: 20000, polling: 100 },
  );
  const gasOn = await sceneInfo();
  log("毒气生成后", { gasClouds: gasOn.gasClouds, gasOpacity: gasOn.gasOpacity });
  expect("毒气云已生成", gasOn.gasClouds > 0 && gasOn.gasOpacity > 0.3, gasOn);
  await page.evaluate(() => {
    const state = window.__bocchi.getState();
    for (const row of state.board) for (const cell of row) cell.gas = false;
    window.__bocchi.redraw();
  });
  await waitFor(
    () => {
      const info = window.__bocchi3d?.info?.();
      return info !== undefined && info.gasClouds === 0;
    },
    undefined,
    { timeout: 20000, polling: 100 },
  );
  const gasOff = await sceneInfo();
  log("毒气消散后", { gasClouds: gasOff.gasClouds, gasOpacity: gasOff.gasOpacity });
  expect("毒气云淡出后移除", gasOff.gasClouds === 0, gasOff);

  // ---------- 战争迷雾 3D：黑雾遮住迷雾中的棋子 ----------
  await openTitle();
  await page.check('[data-fog="toggle"]');
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await waitScene();
  const infoFog = await sceneInfo();
  const fogTotal = await page.evaluate(() => {
    const state = window.__bocchi.getState();
    return state.board.flat().filter((cell) => cell.piece !== null).length;
  });
  log("迷雾 3D", { info: infoFog, total: fogTotal });
  expect("迷雾产生遮挡格", infoFog.fogged > 0, infoFog.fogged);
  expect("迷雾中的棋子不渲染", infoFog.pieces < fogTotal, { pieces: infoFog.pieces, total: fogTotal });
  expect("迷雾至少遮住一半棋盘", infoFog.fogged > 80, infoFog.fogged);
  expect("3D 补给线已生成", infoFog.links > 0, infoFog.links);
  await waitFor(
    () => (window.__bocchi3d?.info?.().fogOpacity ?? 0) > 0.5,
    undefined,
    { timeout: 12000 },
  );
  const fogSettled = await sceneInfo();
  log("迷雾浓度", { clouds: fogSettled.fogClouds, opacity: fogSettled.fogOpacity });
  expect("迷雾云达到预期浓度", fogSettled.fogClouds > 0 && fogSettled.fogOpacity > 0.5, fogSettled);

  // ---------- 即时制 3D ----------
  await openTitle();
  await page.click('[data-mode="instant"]');
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await waitScene();
  const infoInstant = await sceneInfo();
  log("即时制 3D", infoInstant);
  expect("即时制也渲染 3D", infoInstant.calls > 0 && infoInstant.pieces > 0);
  expect("即时制状态栏存在", (await page.locator(".instant-status").count()) === 1);
  expect("即时制 3D 类存在", (await page.locator(".app.use-3d").count()) === 1);
  await page.waitForTimeout(800);
  const infoLater = await sceneInfo();
  expect("即时制持续出帧", infoLater.calls > 0);

  // 即时制 3D 建造炮兵：点调色板 → 点荧光格 → 点 3D 箭头
  await waitFor(
    () => {
      const node = document.querySelector('.palette-item[data-choice="artillery"]');
      return node !== null && !node.classList.contains("disabled");
    },
    undefined,
    { timeout: 20000 },
  );
  // 即时制每帧重建侧栏，按钮节点会不断被替换，用 DOM click 直接触发
  await page.evaluate(() => document.querySelector('.palette-item[data-choice="artillery"]')?.click());
  await waitFor(() => window.__bocchi.getInstant()?.mode === "place", undefined, { timeout: 5000 });
  const instantHint = await page.evaluate(() => {
    const rect = document.querySelector("canvas.scene3d-canvas").getBoundingClientRect();
    for (const cell of document.querySelectorAll(".cell.hint")) {
      const key = cell.dataset.row + "," + cell.dataset.col;
      const point = window.__bocchi3d.screenOf(key);
      if (point === null) continue;
      if (point.x < rect.left + 20 || point.x > rect.right - 20) continue;
      if (point.y < rect.top + 20 || point.y > rect.bottom - 20) continue;
      return { key, point };
    }
    return null;
  });
  log("即时制 3D 落子格", instantHint);
  expect("即时制找到 3D 荧光格", instantHint !== null);
  if (instantHint !== null) {
    // 即时制画面每 100ms 重绘，3D 坐标点击偶尔会被新一帧打断；这里用 DOM 格点击触发同一处理函数
    await page.evaluate((key) => {
      const parts = key.split(",");
      document.querySelector('.cell[data-row="' + parts[0] + '"][data-col="' + parts[1] + '"]')?.click();
    }, instantHint.key);
    await waitFor(
      () => window.__bocchi.getInstant()?.pendingPlace !== null && (window.__bocchi3d?.info?.().arrows ?? 0) === 5,
      undefined,
      { timeout: 12000 },
    );
    const parts = instantHint.key.split(",").map(Number);
    const rightPoint = await page.evaluate((key) => window.__bocchi3d.screenOf(key), parts[0] + "," + (parts[1] + 1));
    await page.mouse.click(rightPoint.x, rightPoint.y);
    await waitFor(() => (window.__bocchi3d?.info?.().arrows ?? 1) === 0, undefined, { timeout: 5000 });
    await waitFor(
      (key) => {
        const state = window.__bocchi.getInstant();
        if (state === null) return false;
        const rc = key.split(",").map(Number);
        const piece = state.board[rc[0] - 1][rc[1] - 1].piece;
        return piece !== null && piece.type === "artillery";
      },
      instantHint.key,
      { timeout: 12000 },
    );
    const instantBuilt = await page.evaluate((key) => {
      const state = window.__bocchi.getInstant();
      const rc = key.split(",").map(Number);
      const piece = state.board[rc[0] - 1][rc[1] - 1].piece;
      return { type: piece?.type ?? null, orientation: piece?.orientation ?? null, arrows: window.__bocchi3d.info().arrows };
    }, instantHint.key);
    log("即时制 3D 建造完成", instantBuilt);
    expect("即时制 3D 落子完成", instantBuilt.type === "artillery" && instantBuilt.orientation === "horizontal", instantBuilt);
  }
} catch (error) {
  failures.push({ name: "脚本异常", detail: String(error) });
  console.error(error);
} finally {
  console.log("---- 步骤 ----");
  for (const item of steps) console.log(item.name + ": " + JSON.stringify(item.value));
  console.log("---- 失败 ----");
  console.log(JSON.stringify(failures));
  console.log("---- pageerror ----");
  console.log(JSON.stringify(pageErrors));
  console.log("---- console.error ----");
  console.log(JSON.stringify(consoleErrors));
  await browser.close();
  server.kill();
  await new Promise((resolve) => setTimeout(resolve, 300));
}
process.exitCode = failures.length > 0 || pageErrors.length > 0 ? 1 : 0;
