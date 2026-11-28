// 把 dist/ 当静态站跑，专门给 cloudflared 隧道用：
// - 不校验 Host（Vite 的 dev/preview 会校验，隧道域名会被 403）
// - 支持 Range 请求，配乐/环境音的 <audio> 流式播放依赖它
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";

const port = Number(process.argv[2] ?? 4175);
const root = resolve("dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  let pathname = decodeURIComponent(url.pathname);
  if (pathname.endsWith("/")) pathname += "index.html";
  const filePath = normalize(join(root, pathname));
  if (!filePath.startsWith(root)) {
    response.writeHead(403).end("forbidden");
    return;
  }
  let info;
  try {
    info = statSync(filePath);
    if (info.isDirectory()) throw new Error("dir");
  } catch {
    response.writeHead(404).end("not found");
    return;
  }

  const type = MIME[extname(filePath).toLowerCase()] ?? "application/octet-stream";
  const headers = {
    "Content-Type": type,
    "Accept-Ranges": "bytes",
    // HTML 每次都取最新的，带哈希的静态资源可以长缓存
    "Cache-Control": pathname.endsWith(".html") ? "no-cache" : "public, max-age=31536000",
  };

  const range = request.headers.range;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Number(match[2]) : info.size - 1;
      if (start >= info.size || end < start) {
        response.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
        return;
      }
      response.writeHead(206, {
        ...headers,
        "Content-Range": `bytes ${start}-${end}/${info.size}`,
        "Content-Length": end - start + 1,
      });
      if (request.method === "HEAD") return response.end();
      createReadStream(filePath, { start, end }).pipe(response);
      return;
    }
  }

  response.writeHead(200, { ...headers, "Content-Length": info.size });
  if (request.method === "HEAD") return response.end();
  createReadStream(filePath).pipe(response);
});

server.listen(port, "127.0.0.1", () => {
  console.log("serving " + root + " on http://127.0.0.1:" + port);
});
