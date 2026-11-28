import { defineConfig } from "vite";

// 相对 base：构建产物可放到任意静态目录下直接打开
export default defineConfig({
  base: "./",
  server: {
    port: 5173,
    // 允许通过 cloudflared 临时隧道域名访问（否则 Vite 会因 Host 校验拒绝）
    allowedHosts: [".trycloudflare.com"],
  },
});
