/**
 * 窗口内点击外链（`target="_blank"`）时允许交给系统浏览器打开的地址：
 * 只放行 http / https（含本地服务如 http://127.0.0.1:8765/），拒绝 file: / javascript: / data: 等协议。
 */
export function isExternalHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}
