import { useEffect, useState, useSyncExternalStore } from "react";
import {
  COMPACT_WIDTH,
  hasDesktopFeatures,
  isCompactWidth,
  LIGHTS_END,
  resolveShell,
  type Shell,
  topbarFixedEnd,
  type VisualViewportLayout,
  visualViewportLayout,
  WEB_BAR_LEFT,
} from "./platform-rules.ts";

/**
 * 界面装在哪（docs/adr-024-web版与三种终端.md §3）：macOS 客户端里（有 preload 交来的 window.deskmate），
 * 还是浏览器里（电脑或手机）。只在桌面上有意义的东西——红绿灯留位、固定到桌面、灵动岛——按这个藏。
 * 窄不窄另算（宽度 < COMPACT_WIDTH，不看是不是手机），组件统一经 useCompact 询问这里，不各自量断点。
 */
export { COMPACT_WIDTH, hasDesktopFeatures, isCompactWidth, LIGHTS_END, type Shell, topbarFixedEnd, WEB_BAR_LEFT };

/** 真在客户端里（有 preload 桥）：插件页面的协议、系统窗口这些只有这时才有 */
export const inClient = typeof window !== "undefined" && Boolean(window.deskmate);

const SHELL_KEY = "deskmate.web.shell";

/** 浏览器里点名的外壳（?shell=desktop，自查用）：记在 sessionStorage，刷新、页内跳转都还在 */
function askedShell(): string | null {
  if (typeof window === "undefined" || inClient) return null;
  const asked = new URLSearchParams(location.search).get("shell");
  if (asked) sessionStorage.setItem(SHELL_KEY, asked);
  return asked ?? sessionStorage.getItem(SHELL_KEY);
}

export const shell: Shell = resolveShell(inClient, askedShell());

export const isDesktop = hasDesktopFeatures(shell);

const TOKEN_KEY = "deskmate.web.token";

/**
 * 浏览器里的令牌：第一次从地址的 # 后面读（#token=…，不会发给服务端、不进访问日志），
 * 读到马上从地址栏抹掉，放 sessionStorage——刷新还在，关了标签页就没了。
 */
export function webToken(): string | undefined {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get("token");
  if (fromHash) {
    sessionStorage.setItem(TOKEN_KEY, fromHash);
    history.replaceState(null, "", location.pathname + location.search);
    return fromHash;
  }
  return sessionStorage.getItem(TOKEN_KEY) ?? undefined;
}

function subscribeCompact(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia(`(max-width: ${COMPACT_WIDTH - 1}px)`);
  mq.addEventListener("change", onChange);
  window.addEventListener("resize", onChange);
  return () => {
    mq.removeEventListener("change", onChange);
    window.removeEventListener("resize", onChange);
  };
}

function readCompact(): boolean {
  return typeof window !== "undefined" && isCompactWidth(window.innerWidth);
}

/** 唯一窄屏判断 hook：视口宽度 < COMPACT_WIDTH（720）时为 true */
export function useCompact(): boolean {
  return useSyncExternalStore(subscribeCompact, readCompact, () => false);
}

/**
 * 移动端虚拟键盘弹起时的可视视口布局：配合 100dvh，在 iOS Safari / 移动浏览器中
 * 让外壳随可视区域收紧并贴合 offsetTop，保证输入框在键盘上方可见且不跳；收起时回退 undefined（用 CSS 100dvh）。
 */
export function useVisualViewportLayout(enabled: boolean): VisualViewportLayout | undefined {
  const [layout, setLayout] = useState<VisualViewportLayout | undefined>(undefined);
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !window.visualViewport) {
      setLayout(undefined);
      return;
    }
    const vv = window.visualViewport;
    const sync = () => {
      const next = visualViewportLayout(window.innerHeight, vv.height, vv.offsetTop);
      setLayout((prev) => (prev?.height === next?.height && prev?.offsetTop === next?.offsetTop ? prev : next));
    };
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, [enabled]);
  return layout;
}
