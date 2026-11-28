// 检查不同窗口尺寸下能否一屏放下（不出现上下滚动）
import { chromium } from "playwright-core";

const url = process.env.BOCCHI_URL ?? "http://127.0.0.1:5173/";
const browser = await chromium.launch({ channel: "msedge", headless: true });
const sizes = [
  { name: "桌面 1440x900", width: 1440, height: 900 },
  { name: "笔记本 1280x720", width: 1280, height: 720 },
  { name: "小窗 1024x640", width: 1024, height: 640 },
  { name: "平板横 800x600", width: 800, height: 600 },
];
const results = [];
for (const size of sizes) {
  const page = await browser.newPage({ viewport: { width: size.width, height: size.height } });
  await page.goto(url, { waitUntil: "networkidle" });
  const info = await page.evaluate(() => {
    const board = document.querySelector(".board");
    const rect = board?.getBoundingClientRect();
    return {
      视口: [window.innerWidth, window.innerHeight],
      页面内容高: document.documentElement.scrollHeight,
      页面内容宽: document.documentElement.scrollWidth,
      棋盘: rect ? [Math.round(rect.width), Math.round(rect.height)] : null,
      滚动条: document.documentElement.scrollHeight > window.innerHeight + 1 ||
        document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
  results.push({ 尺寸: size.name, ...info });
  await page.close();
}
console.log(JSON.stringify(results, null, 2));
await browser.close();
