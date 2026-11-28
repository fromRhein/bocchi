// 把 docs/ 里的产物合并成一个自包含的 play.html：
// CSS 内联为 <style>，JS 内联为普通 <script>（去掉 type="module"），
// 这样双击用 file:// 打开也能玩，不依赖任何服务器或 CDN。
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

const html = readFileSync("docs/index.html", "utf8");
const assets = readdirSync("docs/assets");

const cssFile = assets.find((name) => name.endsWith(".css"));
const jsFile = assets.find((name) => name.endsWith(".js"));
if (!jsFile) throw new Error("docs/assets 里找不到 js 产物，请先运行 pnpm build:docs");

const css = cssFile ? readFileSync("docs/assets/" + cssFile, "utf8") : "";
const js = readFileSync("docs/assets/" + jsFile, "utf8");

// 去掉所有引用外部资源的标签，随后按需内联
let output = html
  .replace(/\s*<link[^>]*rel="stylesheet"[^>]*>/g, "")
  .replace(/\s*<script[^>]*src="[^"]*"[^>]*><\/script>/g, "");

// 内联 CSS 与 JS：JS 用普通脚本（非模块），因此 file:// 下也能执行
output = output.replace("</head>", `  <style>\n${css}\n  </style>\n</head>`);
output = output.replace("</body>", `  <script>\n${js}\n  </script>\n</body>`);

writeFileSync("play.html", output, "utf8");
console.log("已生成 play.html:", output.length, "字节");
