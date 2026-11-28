import { readFileSync } from "node:fs";

function embedded(file) {
  const raw = readFileSync(file, "utf8");
  const out = [];
  const re = /<script type="application\/json" data-target="react-app\.embeddedData">([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(raw)) !== null) {
    try { out.push(JSON.parse(m[1])); } catch { /* ignore */ }
  }
  return out;
}

for (const file of [".tmp/run.html", ".tmp/checks.html"]) {
  const blocks = embedded(file);
  console.log("==", file, "blocks:", blocks.length);
  for (const data of blocks) {
    const seen = [];
    (function walk(o, path) {
      if (o && typeof o === "object") {
        for (const [k, v] of Object.entries(o)) {
          if (typeof v === "string" && ["conclusion", "status", "state", "name", "title", "message"].includes(k) && v) {
            seen.push(path + "/" + k + " = " + v.slice(0, 120));
          }
          walk(v, path + "/" + k);
        }
      }
    })(data, "");
    for (const line of seen.slice(0, 45)) console.log(line);
  }
}
