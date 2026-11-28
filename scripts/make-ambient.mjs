// 生成开阔户外环境音 public/audio/ambient/open_air.ogg（60 秒无缝循环）
// 做法：合成风声（粉红噪声 + 低通 + 缓慢起伏，首尾交叉淡化）+ 三处极轻的远处鸟叫
// 依赖：本机 ffmpeg（已在 PATH 中）。素材来自 audio/minecraft/sounds（未入库）。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

const SOUNDS = "audio/minecraft/sounds/mob";
const OUT = "public/audio/ambient/open_air.ogg";
const TMP = ".tmp/wind.wav";

/** 风声参数：整体响度、低通截止、起伏速度与深度 */
const WIND_GAIN = 0.7;
const WIND_LOWPASS = 650;
const WIND_TREMOLO_SPEED = 0.1; // Hz，10 秒一次呼吸感（ffmpeg 下限就是 0.1）
const WIND_TREMOLO_DEPTH = 0.45;
/** 成片整体增益（把合成结果拉到与旧雨声相当的量级） */
const MASTER_GAIN = 1.85;
/** 三组鸟叫的时间点（秒）与音量 */
const BIRD_MOMENTS = [
  { at: 8, gain: [1.0, 0.9, 0.85] }, // 鹦鹉三连啾
  { at: 26, gain: [1.3, 1.2] }, // 鸡鸣两声（低通后更像远处咕咕）
  { at: 46, gain: [0.85, 0.8, 0.75] }, // 再一组三连啾
];

if (!existsSync(SOUNDS)) {
  throw new Error("找不到音频素材目录 " + SOUNDS + "：请先运行 scripts/extract-mc-sounds.mjs");
}
mkdirSync(".tmp", { recursive: true });
mkdirSync("public/audio/ambient", { recursive: true });

const run = (args) => execFileSync("ffmpeg", args, { stdio: "inherit" });

// 1) 风声：62 秒噪声，取前 2 秒与尾部交叉淡化，得到 60 秒无缝循环
run([
  "-y", "-hide_banner", "-loglevel", "error",
  "-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.45:duration=62",
  "-filter_complex",
  "[0:a]asplit=2[a][b];[b]atrim=0:2,asetpts=N/SR/TB[b2];" +
    "[a][b2]acrossfade=d=2:c1=tri:c2=tri[x];" +
    `[x]highpass=f=90,lowpass=f=${WIND_LOWPASS},` +
    `tremolo=f=${WIND_TREMOLO_SPEED}:d=${WIND_TREMOLO_DEPTH},volume=${WIND_GAIN}[out]`,
  "-map", "[out]", "-c:a", "pcm_s16le", "-t", "60", TMP,
]);

// 2) 叠鸟叫：鹦鹉 idle1-3 用两次（首尾两组），鸡鸣 say1-2 用一次
const parrot = [1, 2, 3].map((n) => SOUNDS + `/parrot/idle${n}.ogg`);
const chicken = [1, 2].map((n) => SOUNDS + `/chicken/say${n}.ogg`);
const inputs = ["-i", TMP, ...parrot.flatMap((p) => ["-i", p]), ...chicken.flatMap((p) => ["-i", p])];

/** 生成一条鸟叫的滤镜链：音量 → 低通（拉远距离感）→ 轻回声 → 延迟到指定毫秒 */
// source 既可以是输入流（"4:a"），也可以是 asplit 出来的标签（"p1a"）
const birdFilter = (source, gain, delayMs, cutoff, label) =>
  `[${source}]volume=${gain},lowpass=f=${cutoff},aecho=0.8:0.8:150:0.25,adelay=${delayMs}[b${label}];`;

const filters = [
  // 第一组：鹦鹉三连
  `[1:a]asplit=2[p1a][p1b];[2:a]asplit=2[p2a][p2b];[3:a]asplit=2[p3a][p3b];`,
  birdFilter("p1a", BIRD_MOMENTS[0].gain[0], BIRD_MOMENTS[0].at * 1000, 3000, "p1a"),
  birdFilter("p2a", BIRD_MOMENTS[0].gain[1], BIRD_MOMENTS[0].at * 1000 + 220, 3000, "p2a"),
  birdFilter("p3a", BIRD_MOMENTS[0].gain[2], BIRD_MOMENTS[0].at * 1000 + 440, 3000, "p3a"),
  // 第二组：鸡鸣两声
  birdFilter("4:a", BIRD_MOMENTS[1].gain[0], BIRD_MOMENTS[1].at * 1000, 2600, "c1"),
  birdFilter("5:a", BIRD_MOMENTS[1].gain[1], BIRD_MOMENTS[1].at * 1000 + 800, 2600, "c2"),
  // 第三组：鹦鹉三连（复用同一批素材）
  birdFilter("p1b", BIRD_MOMENTS[2].gain[0], BIRD_MOMENTS[2].at * 1000, 3000, "q1"),
  birdFilter("p2b", BIRD_MOMENTS[2].gain[1], BIRD_MOMENTS[2].at * 1000 + 220, 3000, "q2"),
  birdFilter("p3b", BIRD_MOMENTS[2].gain[2], BIRD_MOMENTS[2].at * 1000 + 440, 3000, "q3"),
  // 风声 + 8 条鸟叫混音（normalize=0 才能保住配比）
  `[0:a]volume=1.0[w];[w][bp1a][bp2a][bp3a][bc1][bc2][bq1][bq2][bq3]` +
    `amix=inputs=9:duration=first:normalize=0,volume=${MASTER_GAIN}[out]`,
];

run([
  "-y", "-hide_banner", "-loglevel", "error", ...inputs,
  "-filter_complex", filters.join(""), 
  "-map", "[out]", "-c:a", "libopus", "-b:a", "64k", "-ac", "2", OUT,
]);

console.log("已生成 " + OUT);
