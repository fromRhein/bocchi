import { defineConfig } from "vite";

// 相对 base：构建产物可放到任意静态目录下直接打开
// 桌面版需要两个入口：启动器 launcher.html 与游戏 index.html
export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: {
        // 相对项目根目录即可，Rollup 会从 root 解析
        main: "index.html",
        launcher: "launcher.html",
      },
    },
  },
  server: {
    port: 5173,
    // 允许通过 cloudflared 临时隧道域名访问（否则 Vite 会因 Host 校验拒绝）
    allowedHosts: [".trycloudflare.com"],
  },
  preview: {
    port: 4173,
    // preview（把构建产物当静态站跑）也要放开隧道域名，否则隧道里访问会 403
    allowedHosts: [".trycloudflare.com"],
  },
});
