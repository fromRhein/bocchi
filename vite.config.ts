import { defineConfig } from "vite";

// 相对 base：构建产物可放到任意静态目录下直接打开
export default defineConfig({
  base: "./",
  server: {
    port: 5173,
  },
});
