// 联机大厅双人自测：建房、加入、开局、侧别互反
import { chromium } from "playwright-core";

const URL_BASE = process.env.BOCCHI_URL ?? "http://127.0.0.1:4176/";
const steps = [];
const log = (name, value) => steps.push({ name, value });
let browser;

async function main() {
try {
  browser = await chromium.launch({
    channel: "msedge",
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext();
  const pageA = await context.newPage();
  const pageB = await context.newPage();
  const errors = [];
  for (const [tag, page] of [["A", pageA], ["B", pageB]]) {
    page.on("pageerror", (error) => errors.push(tag + ": " + String(error)));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(tag + " console: " + msg.text());
    });
  }

  const openLobby = async (page) => {
    await page.goto(URL_BASE + "?online=1", { waitUntil: "domcontentloaded" });
    await page.locator(".online-panel").waitFor({ timeout: 90000 });
    await page.locator(".online-status-text", { hasText: "已连接" }).waitFor({ timeout: 90000 });
  };

  await Promise.all([openLobby(pageA), openLobby(pageB)]);
  log("A status", await pageA.locator(".online-status-text").textContent());
  log("B status", await pageB.locator(".online-status-text").textContent());

  await pageA.locator(".online-foot .online-primary").click();
  await pageA.locator(".online-form").waitFor();
  await pageA.locator(".online-form .online-primary").click();
  await pageA.locator(".online-wait-head").waitFor({ timeout: 30000 });
  const roomId = (await pageA.locator(".online-wait-head h2").textContent())?.replace("房间 ", "");
  log("room", roomId);

  await pageB.locator(".room-row").first().waitFor({ timeout: 30000 });
  log("B rooms", await pageB.locator(".room-row").count());
  await pageB.locator(".room-row .online-secondary").first().click();
  await pageB.locator(".online-wait-head").waitFor({ timeout: 30000 });
  log("B room", await pageB.locator(".online-wait-head h2").textContent());

  await pageA.locator(".online-wait .online-primary", { hasText: "开始对局" }).waitFor({ timeout: 30000 });
  await pageA.locator(".online-wait .online-primary").click();

  await pageA.waitForFunction(() => window.__bocchi?.getOnline().role === "host", null, { timeout: 30000 });
  await pageB.waitForFunction(() => window.__bocchi?.getOnline().role === "guest", null, { timeout: 30000 });
  const onlineA = await pageA.evaluate(() => window.__bocchi.getOnline());
  const onlineB = await pageB.evaluate(() => window.__bocchi.getOnline());
  log("A online", onlineA);
  log("B online", onlineB);
  log("sidesOpposite", onlineA.hostSide !== onlineB.hostSide);
  log("sidesMatch", onlineA.hostSide === onlineB.guestSide && onlineB.hostSide === onlineA.guestSide);

  log("A board cells", await pageA.locator(".cell").count());
  log("B board cells", await pageB.locator(".cell").count());
  await pageA.screenshot({ path: ".tmp/online-a.png" });
  await pageB.screenshot({ path: ".tmp/online-b.png" });

  return { steps, errors, failed: null };
} catch (error) {
  return { steps, errors: [], failed: String(error && error.stack ? error.stack : error) };
} finally {
  if (browser) await browser.close();
}
}
main().then((r) => console.log(JSON.stringify(r, null, 1)));
