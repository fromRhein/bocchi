import { chromium } from "playwright-core";

/**
 * 音频取证脚本：
 * 1) 在页面里给音频图挂 AnalyserNode，量「真的有样本数据流向扬声器」时的 RMS；
 * 2) 分别用大文件（配乐 v0.3-(prokofiev-sym.7-mvt.2).mp3，约 4.4MB）和小文件（音效 click.mp3）走同一条 decode + 播放通路对照；
 * 3) 顺带量一下补给链路的 stroke-dashoffset 是否随时间变化（虚线是否真的在流动）。
 *
 * 用法：node scripts/audio-probe.mjs [URL]
 */

const url = process.argv[2] ?? "https://fromrhein.github.io/bocchi/";

const browser = await chromium.launch({
  channel: "msedge",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(String(error)));

await page.addInitScript(() => {
  window.__taps = [];
  const originalConnect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (destination, ...rest) {
    try {
      if (destination instanceof AudioDestinationNode) {
        const analyser = this.context.createAnalyser();
        analyser.fftSize = 2048;
        window.__taps.push(analyser);
        originalConnect.call(this, analyser);
      }
    } catch (error) {
      /* 忽略：AudioParam 之类的目标不需要取样 */
    }
    return originalConnect.call(this, destination, ...rest);
  };

  // 在一段时间内对每个取样点反复取 RMS，返回最大值（判断「有没有声音数据」）
  window.__sampleRms = (durationMs) =>
    new Promise((resolve) => {
      const taps = window.__taps;
      const buffers = taps.map((analyser) => new Float32Array(analyser.fftSize));
      const started = performance.now();
      let maxRms = 0;
      let maxPeak = 0;
      let frames = 0;
      const tick = () => {
        for (let i = 0; i < taps.length; i++) {
          taps[i].getFloatTimeDomainData(buffers[i]);
          let sum = 0;
          let peak = 0;
          for (const value of buffers[i]) {
            sum += value * value;
            const abs = Math.abs(value);
            if (abs > peak) peak = abs;
          }
          const rms = Math.sqrt(sum / buffers[i].length);
          if (rms > maxRms) maxRms = rms;
          if (peak > maxPeak) maxPeak = peak;
        }
        frames += 1;
        if (performance.now() - started < durationMs) requestAnimationFrame(tick);
        else resolve({ taps: taps.length, frames, maxRms, maxPeak });
      };
      tick();
    });

  // 独立通路：fetch + decode + 播放 1 秒 + 量 RMS（用来对照文件大小是否影响解码/播放）
  window.__decodeTest = async (relative) => {
    const target = new URL(relative, document.baseURI).href;
    const fetchStarted = performance.now();
    const response = await fetch(target, { cache: "no-store" });
    const bytes = await response.arrayBuffer();
    const fetchMs = performance.now() - fetchStarted;
    const decodeStarted = performance.now();
    const context = new AudioContext();
    const decoded = await context.decodeAudioData(bytes.slice(0));
    const decodeMs = performance.now() - decodeStarted;
    const source = context.createBufferSource();
    source.buffer = decoded;
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    analyser.connect(context.destination);
    source.start(0, 0, 1);
    const data = new Float32Array(analyser.fftSize);
    let maxRms = 0;
    let maxPeak = 0;
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      let peak = 0;
      for (const value of data) {
        sum += value * value;
        const abs = Math.abs(value);
        if (abs > peak) peak = abs;
      }
      const rms = Math.sqrt(sum / data.length);
      if (rms > maxRms) maxRms = rms;
      if (peak > maxPeak) maxPeak = peak;
    }
    await context.close();
    return {
      url: target,
      status: response.status,
      contentLength: response.headers.get("content-length"),
      bytes: bytes.byteLength,
      fetchMs: Math.round(fetchMs),
      decodeMs: Math.round(decodeMs),
      duration: Math.round(decoded.duration * 100) / 100,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      maxRms,
      maxPeak,
    };
  };
});

const report = { url, pageErrors };
await page.goto(url, { waitUntil: "load" });
await page.waitForSelector(".board .cell");

// 先给一次手势，触发页面的音频解锁
await page.locator(".board .cell").first().click();
await page.waitForTimeout(800);

report.appGraph = await page.evaluate(() => window.__sampleRms(1600));

// 大文件 vs 小文件：同一条通路对照
report.bigFile = await page.evaluate(() => window.__decodeTest("audio/music/v0.3-(prokofiev-sym.7-mvt.2).mp3"));
report.smallFile = await page.evaluate(() => window.__decodeTest("audio/sfx/click.mp3"));

// 虚线是否在流动：同一根线的 stroke-dashoffset 在两个时刻是否不同
report.dashFlow = await page.evaluate(async () => {
  const line = document.querySelector(".supply-line");
  if (!line) return { found: false };
  const before = getComputedStyle(line).strokeDashoffset;
  await new Promise((resolve) => setTimeout(resolve, 400));
  const after = getComputedStyle(line).strokeDashoffset;
  return {
    found: true,
    before,
    after,
    moved: before !== after,
    animation: getComputedStyle(line).animationName,
    lines: document.querySelectorAll(".supply-line").length,
    feedLines: document.querySelectorAll(".supply-line.feed").length,
  };
});

await browser.close();
console.log(JSON.stringify(report, null, 2));
