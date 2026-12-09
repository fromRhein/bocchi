// Electron 外壳：内置一个只监听 127.0.0.1 的静态服务器，再加载启动器。
// 用 HTTP 而不是 file://，这样游戏页里的 fetch、音频和 3D 引擎都能按普通网页方式工作。
const { app, BrowserWindow, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { registerOnlineIpc } = require("./online.cjs");

const DIST = path.join(app.getAppPath(), "dist");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function sendFile(req, res, filePath) {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
  };
  // 音频/视频拖动进度依赖 Range，缺了会让 <audio> 无法 seek
  const range = req.headers.range;
  const match = typeof range === "string" ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
  if (match) {
    const size = stat.size;
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (Number.isNaN(start) || start > end) {
      res.writeHead(416, { "Content-Range": `bytes */${size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      ...headers,
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": end - start + 1,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...headers, "Content-Length": stat.size });
  fs.createReadStream(filePath).pipe(res);
}

function createServer() {
  return http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    } catch {
      res.writeHead(400);
      res.end("bad request");
      return;
    }
    if (pathname === "/") pathname = "/launcher.html";
    // 只允许 dist 目录内的文件，防止 ../ 穿越
    const filePath = path.normalize(path.join(DIST, pathname));
    if (!filePath.startsWith(DIST + path.sep) && filePath !== DIST) {
      res.writeHead(403);
      res.end("forbidden");
      return;
    }
    fs.stat(filePath, (error, stat) => {
      if (error || !stat.isFile()) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      sendFile(req, res, filePath);
    });
  });
}

let mainWindow = null;
let server = null;

async function boot() {
  if (!fs.existsSync(path.join(DIST, "launcher.html"))) {
    // 直接跑源码目录时给一条明确提示，而不是白屏
    console.error("dist/launcher.html 不存在，请先执行 pnpm build");
  }
  server = createServer();
  const port = await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
  const origin = "http://127.0.0.1:" + port;

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 900,
    minHeight: 560,
    show: false,
    backgroundColor: "#070908",
    autoHideMenuBar: true,
    title: "BOCCHI",
    icon: path.join(DIST, "launcher", "icon.png"),
    webPreferences: {
      autoplayPolicy: "no-user-gesture-required",
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow.show());

  // 站内链接留在窗口；外部 https 一律交给系统浏览器
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(origin)) return { action: "allow" };
    if (url.startsWith("https://")) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(origin)) {
      event.preventDefault();
      if (url.startsWith("https://")) void shell.openExternal(url);
    }
  });

  try {
    await mainWindow.loadURL(origin + "/launcher.html");
  } catch (error) {
    console.error("启动器加载失败", error);
  }
}

ipcMain.handle("bocchi:open-external", (_event, url) => {
  if (typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "github.com") return false;
    void shell.openExternal(parsed.href);
    return true;
  } catch {
    return false;
  }
});
ipcMain.handle("bocchi:version", () => app.getVersion());

// 联机走主进程的 TCP/TLS，页面只通过 IPC 收发消息
registerOnlineIpc(ipcMain, () => mainWindow);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
  app.whenReady().then(boot);
  app.on("window-all-closed", () => {
    server?.close();
    app.quit();
  });
}
