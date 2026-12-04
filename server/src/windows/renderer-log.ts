import type { WebContents } from "electron";

/**
 * 把页面那一侧出的事记进运行日志（logs/main.log）：页面报的错、页面进程没了、卡住不动。
 * 客户端黑屏这类事光看主进程的日志看不出原因（2026-12-04 新建对话黑屏）。
 */
export function logRenderer(contents: WebContents, label: string): void {
  contents.on("console-message", (e) => {
    if (e.level === "error")
      console.error(`[${label}] ${e.message} (${e.sourceId}:${e.lineNumber})`);
  });
  contents.on("render-process-gone", (_e, d) =>
    console.error(`[${label}] render process gone: ${d.reason} ${d.exitCode}`),
  );
  contents.on("unresponsive", () => console.warn(`[${label}] unresponsive`));
  contents.on("responsive", () => console.warn(`[${label}] responsive again`));
  contents.on("did-fail-load", (_e, code, desc) =>
    console.error(`[${label}] load failed: ${code} ${desc}`),
  );
}
