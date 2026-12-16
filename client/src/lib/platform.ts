import {
  hasDesktopFeatures,
  LIGHTS_END,
  resolveShell,
  type Shell,
  topbarFixedEnd,
  WEB_BAR_LEFT,
} from "./platform-rules.ts";

/**
 * 界面装在哪（桌面 web 浏览器与 macOS 客户端）：macOS 客户端里（有 preload 交来的 window.deskmate），
 * 还是桌面浏览器里。只在客户端里有意义的东西——红绿灯留位、固定到桌面、灵动岛——按这个藏。
 */
export { hasDesktopFeatures, LIGHTS_END, type Shell, topbarFixedEnd, WEB_BAR_LEFT };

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
