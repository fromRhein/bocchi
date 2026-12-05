import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";

const port = Number(process.env.BOCCHI_PORT ?? 4180);
const base = `http://127.0.0.1:${port}/`;
const out = "preview3d";
await mkdir(out, { recursive: true });
const server = spawn(
  process.execPath,
  ["node_modules/vite/bin/vite.js", "preview", "--port", String(port), "--strictPort", "--host", "127.0.0.1", "--bypass-lock"],
  { stdio: "ignore" },
);
async function waitServer() {
  for (let i = 0; i < 120; i += 1) {
    try {
      if ((await fetch(base)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("server timeout");
}
const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"],
});
const pageErrors = [];
async function makePage(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  return page;
}
async function openTitle(page) {
  await page.goto(base + "?first=human&botms=0", { waitUntil: "load" });
  await page.waitForSelector("#boot", { state: "detached", timeout: 60000 });
  await page.waitForSelector(".match-card.draw", { timeout: 30000 });
  await page.waitForTimeout(250);
}
async function waitScene(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector("canvas.scene3d-canvas");
    const info = window.__bocchi3d?.info?.();
    return canvas && canvas.clientWidth > 0 && info && info.calls > 0;
  }, undefined, { timeout: 45000 });
  await page.waitForTimeout(700);
}
async function start3d(page) {
  await openTitle(page);
  await page.click('[data-action="draw"]');
  await page.waitForSelector(".match-overlay", { state: "detached" });
  await waitScene(page);
}
async function shot(page, name, clip) {
  await page.screenshot({ path: out + "/" + name + ".png", timeout: 90000, ...(clip ? { clip } : {}) });
  console.log("shot", name);
}
try {
  await waitServer();

  const desktop = await makePage(1440, 900);
  await openTitle(desktop);
  await shot(desktop, "01-title-desktop");

  const mobile = await makePage(844, 390);
  await openTitle(mobile);
  const landscape = await mobile.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
    };
    const left = document.querySelector(".match-left");
    return {
      viewport: [innerWidth, innerHeight],
      card: rect(".match-card.draw"),
      left: rect(".match-left"),
      readme: rect(".match-readme"),
      leftScroll: [left.scrollHeight, left.clientHeight],
      docScroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    };
  });
  console.log("landscape", JSON.stringify(landscape));
  await shot(mobile, "02-title-landscape");
  await start3d(mobile);
  await shot(mobile, "02b-mobile-game");
  await mobile.close();

  await start3d(desktop);
  await shot(desktop, "03-board-initial");

  // 炮兵与毒气模型特写（V2 形态）：就地主页面，避免并发 WebGL 上下文
  const modelKeys = await desktop.evaluate(() => {
    const s = window.__bocchi.getState();
    const rows = s.board.length;
    const cols = s.board[0].length;
    const candidates = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const cell = s.board[row][col];
        if (cell.piece === null && !cell.railway && !cell.gas) candidates.push([row, col]);
      }
    }
    candidates.sort((a, b) => Math.abs(a[0] - (rows - 1) / 2) + Math.abs(a[1] - (cols - 1) / 2) - Math.abs(b[0] - (rows - 1) / 2) - Math.abs(b[1] - (cols - 1) / 2));
    const gun = candidates[0];
    const gas = candidates[1];
    s.board[gun[0]][gun[1]].piece = { type: "artillery", owner: "red", hp: 2, orientation: "horizontal", serial: 88 };
    s.board[gas[0]][gas[1]].piece = { type: "poison", owner: "blue", hp: 2, facing: "up", serial: 89 };
    window.__bocchi.redraw();
    return { gun: [gun[0] + 1, gun[1] + 1], gas: [gas[0] + 1, gas[1] + 1] };
  });
  console.log("models", JSON.stringify(modelKeys));
  await desktop.waitForTimeout(900);
  await shot(desktop, "03b-models");
  const modelBox = await desktop.locator("canvas.scene3d-canvas").boundingBox();
  await desktop.mouse.move(modelBox.x + modelBox.width / 2, modelBox.y + modelBox.height / 2);
  await desktop.mouse.wheel(0, -760);
  await desktop.waitForTimeout(1000);
  await shot(desktop, "03c-models-zoom");
  await desktop.mouse.move(modelBox.x + modelBox.width / 2, modelBox.y + modelBox.height / 2);
  await desktop.mouse.wheel(0, 5000);
  await desktop.waitForTimeout(900);

  // 毒气：体积云 + 喷发
  await desktop.evaluate(() => {
    const s = window.__bocchi.getState();
    const rows = s.board.length;
    const cols = s.board[0].length;
    const candidates = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const cell = s.board[row][col];
        if (cell.piece === null && !cell.railway) candidates.push([row, col]);
      }
    }
    candidates.sort((a, b) => Math.abs(a[0] - (rows - 1) / 2) + Math.abs(a[1] - (cols - 1) / 2) - Math.abs(b[0] - (rows - 1) / 2) - Math.abs(b[1] - (cols - 1) / 2));
    const cells = [];
    for (const [row, col] of candidates.slice(0, 5)) {
      s.board[row][col].gas = true;
      cells.push([row + 1, col + 1]);
    }
    window.__bocchi.redraw();
    return cells;
  });
  await desktop.waitForTimeout(180);
  await shot(desktop, "04-gas-burst");
  await desktop.waitForTimeout(1000);
  await shot(desktop, "05-gas-cloud");

  // 炮兵与毒气模型特写：先复位，再对准 1,2 附近（开局炮兵演示）
  await desktop.evaluate(() => {
    const canvas = document.querySelector("canvas.scene3d-canvas");
    canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 5000, bubbles: true, cancelable: true }));
  });
  await desktop.waitForTimeout(500);

  // 炮击：红炮 + 蓝步兵同排，移除步兵触发爆炸与炮口闪光
  const setup = await desktop.evaluate(() => {
    const s = window.__bocchi.getState();
    const rows = s.board.length;
    const cols = s.board[0].length;
    const empties = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const cell = s.board[row][col];
        if (cell.piece === null && !cell.railway && !cell.gas) empties.push([row, col]);
      }
    }
    const centerRow = Math.floor(rows / 2);
    const centerCol = Math.floor(cols / 2);
    empties.sort((a, b) => Math.abs(a[0] - centerRow) + Math.abs(a[1] - centerCol) - Math.abs(b[0] - centerRow) - Math.abs(b[1] - centerCol));
    const gun = empties[0];
    const target = empties.find(([row, col]) => row === gun[0] && col > gun[1] && col <= gun[1] + 3) ?? empties[1];
    s.board[gun[0]][gun[1]].piece = { type: "artillery", owner: "red", hp: 2, orientation: "horizontal", serial: 91 };
    s.board[target[0]][target[1]].piece = { type: "infantry", owner: "blue", hp: 2, serial: 92 };
    window.__bocchi.redraw();
    return { gun: [gun[0] + 1, gun[1] + 1], target: [target[0] + 1, target[1] + 1] };
  });
  console.log("artillery", JSON.stringify(setup));
  await desktop.waitForTimeout(700);
  await shot(desktop, "06-artillery");
  await desktop.evaluate((key) => {
    const s = window.__bocchi.getState();
    const [row, col] = key.split(",").map(Number);
    s.board[row - 1][col - 1].piece = null;
    window.__bocchi.redraw();
  }, setup.target.join(","));
  await desktop.waitForTimeout(300);
  await shot(desktop, "07-blast");
  await desktop.waitForTimeout(1200);
  await shot(desktop, "08-blast-after");

  // 要塞展开
  const fort = await desktop.evaluate(() => {
    const s = window.__bocchi.getState();
    const rows = s.board.length;
    const cols = s.board[0].length;
    const candidates = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        const cell = s.board[row][col];
        if (cell.piece === null && !cell.railway && !cell.gas) candidates.push([row, col]);
      }
    }
    candidates.sort((a, b) => Math.abs(a[0] - (rows - 1) / 2) + Math.abs(a[1] - (cols - 1) / 2) - Math.abs(b[0] - (rows - 1) / 2) - Math.abs(b[1] - (cols - 1) / 2));
    const spot = candidates[0];
    s.board[spot[0]][spot[1]].piece = { type: "fortress", owner: "blue", hp: 2, serial: 77, expanded: false };
    window.__bocchi.redraw();
    return [spot[0] + 1, spot[1] + 1];
  });
  console.log("fortress", JSON.stringify(fort));
  await desktop.waitForTimeout(600);
  await shot(desktop, "09-fortress");
  if (fort) {
    await desktop.evaluate((key) => {
      const s = window.__bocchi.getState();
      const [row, col] = key.split(",").map(Number);
      const piece = s.board[row - 1][col - 1].piece;
      if (piece) piece.expanded = true;
      window.__bocchi.redraw();
    }, fort.join(","));
    await desktop.waitForTimeout(320);
    await shot(desktop, "10-fortress-unfold");
    await desktop.waitForTimeout(900);
    await shot(desktop, "11-fortress-after");
  }

  await desktop.close();

  const fogged = await makePage(1440, 900);
  await openTitle(fogged);
  await fogged.check('[data-fog="toggle"]');
  await fogged.click('[data-action="draw"]');
  await fogged.waitForSelector(".match-overlay", { state: "detached" });
  await waitScene(fogged);
  await fogged.waitForTimeout(1600);
  await shot(fogged, "12-fog");
  await fogged.mouse.move(720, 450);
  await fogged.mouse.wheel(0, -420);
  await fogged.waitForTimeout(800);
  await shot(fogged, "13-fog-zoom");

  console.log("pageerrors", JSON.stringify(pageErrors));
} finally {
  await browser.close();
  server.kill();
}
