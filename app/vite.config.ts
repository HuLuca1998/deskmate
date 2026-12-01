import { defineConfig } from "vite";

/**
 * 只打包页面（index.html → dist/renderer）。主进程和 preload 由 tsc 编（tsconfig.node.json），
 * 理由见 docs/adr-005-正式骨架的构建.md。页面用 loadFile 打开，所以资源路径用相对的。
 */
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist/renderer",
    emptyOutDir: true,
    // Electron 45 带的 Chromium，比这个新
    target: "chrome140",
    // 页面从本地文件读，不走网络，包大一点不影响打开速度
    chunkSizeWarningLimit: 2000,
  },
});
