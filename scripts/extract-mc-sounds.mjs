// 从 PCL2 管理的 .minecraft 里提取音效：按 assets 索引把 sounds 下的 .ogg 还原成可读文件名
import { readFileSync, mkdirSync, copyFileSync, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const gameDir = process.argv[2];
const outDir = process.argv[3] ?? "audio/minecraft";
const indexName = process.argv[4] ?? "34";

if (!gameDir) {
  console.error("用法: node scripts/extract-mc-sounds.mjs <游戏目录> [输出目录] [索引名]");
  process.exit(1);
}

const indexPath = join(gameDir, "assets", "indexes", indexName + ".json");
const objectsDir = join(gameDir, "assets", "objects");
const index = JSON.parse(readFileSync(indexPath, "utf8"));
const objects = index.objects ?? {};

const entries = Object.entries(objects).filter(([name]) => name.startsWith("minecraft/sounds/"));
let copied = 0;
let missing = 0;
let totalBytes = 0;
const manifest = [];

for (const [name, info] of entries) {
  const hash = info.hash;
  const source = join(objectsDir, hash.slice(0, 2), hash);
  if (!existsSync(source)) {
    missing += 1;
    continue;
  }
  // minecraft/sounds/xxx.ogg -> xxx.ogg
  const relative = name.replace(/^minecraft\//, "");
  const target = join(outDir, relative);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(source, target);
  const size = statSync(target).size;
  totalBytes += size;
  copied += 1;
  manifest.push({ name, path: relative.replace(/\\/g, "/"), bytes: size });
}

mkdirSync(outDir, { recursive: true });
const summary = {
  source: indexPath,
  output: outDir,
  soundFiles: entries.length,
  copied,
  missing,
  totalBytes,
  generatedAt: new Date().toISOString(),
  files: manifest,
};
const { writeFileSync } = await import("node:fs");
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(summary, null, 2), "utf8");

console.log(
  JSON.stringify({ soundFiles: entries.length, copied, missing, totalBytes, outDir }, null, 2),
);
