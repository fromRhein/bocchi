// 生成背景配乐 public/audio/music/theme.ogg：把源曲做"音量均衡"（动态压缩）后转 opus。
// 目的：交响曲段落之间强弱悬殊，直接当 loop 播放会忽大忽小；这里先压动态再做响度归一，
// 让整首曲子的响度范围收窄，同时保证峰值不削波。
// 依赖：本机 ffmpeg；源文件 v0.1-(shubert-sym.9-mvt.2).m4a 不入库（*.m4a 已 gitignore）。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

const SOURCE = "v0.1-(shubert-sym.9-mvt.2).m4a";
const OUT = "public/audio/music/theme.ogg";

/** 动态压缩：阈值 -20 dB（0.1）、比率 2.5:1，慢启动慢释放，避免古典乐被压出"喘气感" */
const COMPRESSOR = "acompressor=threshold=0.1:ratio=2.5:attack=40:release=900";
/** 响度目标：整体 -19 LUFS、真峰值 -3 dBTP、响度范围 6 LU（原曲约 20 LU） */
const LOUDNESS = "loudnorm=I=-19:TP=-3:LRA=6";
/** 兜底限幅：留 -5 dB 余量，抵消 opus 编码重建带来的峰值回升（实测约 +4 dB） */
// 注意 level=false：alimiter 默认会把输出自动抬到 0 dBFS，导致响度被拉高、峰值超标
const LIMITER = "alimiter=level=false:limit=0.55";

if (!existsSync(SOURCE)) {
  throw new Error(`找不到源曲 ${SOURCE}：请先把源文件放到项目根目录`);
}
mkdirSync("public/audio/music", { recursive: true });

execFileSync(
  "ffmpeg",
  [
    "-y", "-hide_banner", "-loglevel", "error",
    "-i", SOURCE,
    "-af", [COMPRESSOR, LOUDNESS, LIMITER].join(","),
    "-c:a", "libopus", "-b:a", "64k", "-ac", "2",
    OUT,
  ],
  { stdio: "inherit" },
);

console.log("已生成 " + OUT);
