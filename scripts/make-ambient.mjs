// 生成开阔户外环境音 public/audio/ambient/open_air.mp3（60 秒无缝循环）
// 做法：粉红噪声 → 首尾交叉淡化 → 低频化的风声。刻意保持单调：只是一层底噪，
// 不加鸟叫/水声等可辨识事件，避免从背景里"跳"出来。
// 依赖：本机 ffmpeg（已在 PATH 中）。
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

const OUT = "public/audio/ambient/open_air.mp3";
const TMP = ".tmp/wind.wav";
const LOOP_SECONDS = 60;

/** 风声参数：总增益、低通截止（越低越闷、越不抢中频）、起伏速度与深度 */
const WIND_GAIN = 0.55;
const WIND_LOWPASS = 520;
const WIND_TREMOLO_SPEED = 0.1; // Hz，10 秒一次起伏（ffmpeg 下限就是 0.1）
const WIND_TREMOLO_DEPTH = 0.25;
/** 成片整体增益：配合 AMBIENT_VOLUME=0.16，底噪落在 -52 dB 左右 */
const MASTER_GAIN = 1.1;

mkdirSync(".tmp", { recursive: true });
mkdirSync("public/audio/ambient", { recursive: true });

const run = (args) => execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", ...args], { stdio: "inherit" });

// 1) 风声：60 秒 + 2 秒尾巴，取头部 2 秒与尾部交叉淡化，得到无缝循环
run([
  "-f", "lavfi", "-i", `anoisesrc=color=pink:amplitude=0.45:duration=${LOOP_SECONDS + 2}`,
  "-filter_complex",
  "[0:a]asplit=2[a][b];" +
    `[b]atrim=0:2,asetpts=N/SR/TB[b2];` +
    `[a][b2]acrossfade=d=2:c1=tri:c2=tri[x];` +
    `[x]highpass=f=90,lowpass=f=${WIND_LOWPASS},` +
    `tremolo=f=${WIND_TREMOLO_SPEED}:d=${WIND_TREMOLO_DEPTH},volume=${WIND_GAIN}[out]`,
  "-map", "[out]", "-c:a", "pcm_s16le", "-t", String(LOOP_SECONDS), TMP,
]);

// 2) 出片：单轨风声直接编码，保留 60 秒整
run([
  "-i", TMP,
  "-af", `volume=${MASTER_GAIN}`,
  "-c:a", "libmp3lame", "-b:a", "128k", "-ac", "2", OUT,
]);

console.log("已生成 " + OUT);
