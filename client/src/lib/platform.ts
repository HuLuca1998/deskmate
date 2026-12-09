/**
 * 界面装在哪（docs/adr-024-web版与三种终端.md §3）：macOS 客户端里（有 preload 交来的 window.deskmate），
 * 还是浏览器里（电脑或手机）。只在桌面上有意义的东西——红绿灯留位、固定到桌面、灵动岛——按这个藏。
 * 窄不窄另算（看宽度，不看是不是手机），组件只问这里，不各自判断。
 */
export type Shell = "desktop" | "web";

export const shell: Shell = typeof window !== "undefined" && window.deskmate ? "desktop" : "web";

/** 宽度不到这个数算窄：一次只露一个面板，工作台的视图整屏盖在对话上 */
export const COMPACT_WIDTH = 720;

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
