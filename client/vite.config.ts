import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

/**
 * 只打包界面（index.html → 仓库根的 build/client，编译产物都进 build/，见 adr-007）。
 * 主进程和 preload 在 server/ 里由 tsc 编。页面用 loadFile 打开，所以资源路径用相对的。
 */
export default defineConfig({
  base: "./",
  plugins: [tailwindcss()],
  // @/ 指 src/（shadcn 的约定，adr-007）；纯逻辑的 .ts 照旧用相对引用，测试要用 Node 直接跑
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  build: {
    outDir: "../build/client",
    emptyOutDir: true,
    // Electron 45 带的 Chromium，比这个新
    target: "chrome140",
    // 页面从本地文件读，不走网络，包大一点不影响打开速度
    chunkSizeWarningLimit: 2000,
  },
});
