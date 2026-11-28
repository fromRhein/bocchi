// 用无头浏览器打开一个 URL，检查棋盘是否渲染出来（用于验证公网静态托管）
import { chromium } from "playwright-core";

const url = process.argv[2];
if (!url) {
  console.error("用法: node scripts/cdn-check.mjs <URL>");
  process.exit(1);
}

const browser = await chromium.launch({ channel: "msedge", headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") pageErrors.push("console: " + m.text());
});

const response = await page.goto(url, { waitUntil: "load", timeout: 60000 });
await page.waitForTimeout(800);

const cellCount = await page.locator(".cell").count();
const paletteCount = await page.locator(".palette-item").count();
const status = await page.locator(".status").first().textContent().catch(() => null);

await page.screenshot({ path: "cdn-check.png" });
await browser.close();

console.log(JSON.stringify({ url, httpStatus: response?.status(), cellCount, paletteCount, status, pageErrors }, null, 2));
