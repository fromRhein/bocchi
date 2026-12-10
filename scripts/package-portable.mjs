// 便携版打包：把 Electron 运行时与 dist 合成一个可直接双击的目录并压缩为 zip
// 不依赖 electron-builder（其 git 依赖在当前网络无法拉取）。
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit";

const ROOT = process.cwd();
const RELEASE = join(ROOT, "release");
const OUT = join(RELEASE, "BOCCHI-win32-x64");
const ELECTRON_DIST = join(ROOT, "node_modules/.pnpm/electron@38.2.2/node_modules/electron/dist");

if (!existsSync(join(ROOT, "dist/launcher.html"))) {
  console.error("请先运行 pnpm build");
  process.exit(1);
}
rmSync(OUT, { recursive: true, force: true });
mkdirSync(RELEASE, { recursive: true });
console.log("复制 Electron 运行时…");
cpSync(ELECTRON_DIST, OUT, { recursive: true });
renameSync(join(OUT, "electron.exe"), join(OUT, "BOCCHI.exe"));
rmSync(join(OUT, "resources/default_app.asar"), { force: true });

// 把 Electron 默认图标换成 BOCCHI 图标（exe 资源里的图标组）
const exePath = join(OUT, "BOCCHI.exe");
const iconPath = join(ROOT, "public/launcher/icon.ico");
if (existsSync(iconPath)) {
  console.log("写入应用图标…");
  const exe = NtExecutable.from(readFileSync(exePath), { ignoreCert: true });
  const res = NtExecutableResource.from(exe);
  const iconFile = Data.IconFile.from(readFileSync(iconPath));
  Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    1,
    1033,
    iconFile.icons.map((item) => item.data),
  );
  res.outputResource(exe);
  writeFileSync(exePath, Buffer.from(exe.generate()));
}

// 应用目录：Electron 会加载 resources/app/package.json 里的 main
const APP = join(OUT, "resources/app");
mkdirSync(join(APP, "desktop"), { recursive: true });
cpSync(join(ROOT, "desktop/main.cjs"), join(APP, "desktop/main.cjs"));
cpSync(join(ROOT, "desktop/online.cjs"), join(APP, "desktop/online.cjs"));
cpSync(join(ROOT, "desktop/preload.cjs"), join(APP, "desktop/preload.cjs"));
cpSync(join(ROOT, "dist"), join(APP, "dist"), { recursive: true });
writeFileSync(join(APP, "package.json"), JSON.stringify({
  name: "bocchi",
  productName: "BOCCHI",
  version: "0.4.0",
  main: "desktop/main.cjs",
}, null, 2));

// 用 PowerShell 的 Compress-Archive 打 zip（Windows 自带，无需额外依赖）
const zip = join(RELEASE, "BOCCHI-0.4.0-win32-x64.zip");
rmSync(zip, { force: true });
console.log("压缩发行包…");
execFileSync("powershell", ["-NoProfile", "-Command", `Compress-Archive -Path '${OUT}' -DestinationPath '${zip}' -Force`], { stdio: "inherit" });
console.log("完成:", zip);
