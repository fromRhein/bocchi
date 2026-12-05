// 个别音效的"重制"脚本：把某些事件的音效换成更安静的方块放置声。
// 背景：R6 用户反馈铁砧/钟的声音太突兀（实测铁砧素材 mean -14 dB、峰值满幅，
// 比配乐响 20 dB），换成 deepslate / calcite 的方块放置音并适度增益，
// 让实际响度落在配乐之上约 8 dB，听得见但不扎耳朵。
// 依赖：本机 ffmpeg；素材目录 audio/minecraft/sounds（已 gitignore）。
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";

const SOUNDS = "audio/minecraft/sounds";
const OUT_DIR = "public/audio/sfx";

/** 每条替换：输出文件、源素材、增益（dB）。增益是为了补回方块音本身的低电平。 */
const REPLACEMENTS = [
  { out: "fortress.mp3", src: "block/deepslate/place1.ogg", gainDb: 6 }, // 要塞：厚重石板落地
  { out: "artillery.mp3", src: "block/deepslate/place3.ogg", gainDb: 7 }, // 炮兵：同材质，音色统一
  { out: "endturn.mp3", src: "block/calcite/place2.ogg", gainDb: 6 }, // 换回合：清脆轻石音
];

/** 限幅留 1.5 dB 余量，防止增益后削波（level=false 关闭自动电平） */
const LIMITER = "alimiter=level=false:limit=0.85";

if (!existsSync(SOUNDS)) {
  throw new Error("找不到素材目录 " + SOUNDS + "：请先运行 scripts/extract-mc-sounds.mjs");
}
mkdirSync(OUT_DIR, { recursive: true });

for (const item of REPLACEMENTS) {
  const src = SOUNDS + "/" + item.src;
  if (!existsSync(src)) throw new Error("缺少素材 " + src);
  execFileSync(
    "ffmpeg",
    ["-y", "-hide_banner", "-loglevel", "error", "-i", src,
      "-af", `volume=${item.gainDb}dB,${LIMITER}`,
      "-c:a", "libmp3lame", "-b:a", "128k", OUT_DIR + "/" + item.out],
    { stdio: "inherit" },
  );
  console.log(`已替换 ${item.out} ← ${item.src}（+${item.gainDb} dB）`);
}
