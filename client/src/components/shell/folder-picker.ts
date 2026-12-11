/**
 * 网页选文件夹对话框的纯逻辑（与 React 无关，直接由 node:test 测）：
 * 路径输入整理（去引号、展开 ~）、面包屑拆段、目录名提取，以及长列表虚拟窗口计算。
 */

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

export interface VirtualWindow {
  start: number;
  end: number;
  totalHeight: number;
  offsetY: number;
}

/**
 * 整理用户手动输入或粘贴的路径：去首尾空白、去成对引号、在给定 home 时展开 ~ 与 ~/...。
 * 空串回 undefined，不发无效请求。
 */
export function normalizePathInput(raw: string, home?: string): string | undefined {
  let s = raw.trim();
  if (s.length >= 2) {
    const first = s[0];
    const last = s[s.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      s = s.slice(1, -1).trim();
    }
  }
  if (!s) return undefined;
  if (home) {
    const cleanHome = home.length > 1 ? home.replace(/[/\\]+$/, "") : home;
    if (s === "~") return cleanHome;
    if (s.startsWith("~/") || s.startsWith("~\\")) {
      const rest = s.slice(2);
      if (!rest) return cleanHome;
      const sep = cleanHome.includes("\\") && !cleanHome.includes("/") ? "\\" : "/";
      return `${cleanHome}${cleanHome.endsWith(sep) ? "" : sep}${rest}`;
    }
  }
  return s;
}

/**
 * 把绝对路径拆成可逐级点击的面包屑。
 * 兼容 POSIX（/Users/luca/work）与 Windows 盘符（C:\Users\luca），多余尾部斜杠自动归一。
 */
export function pathBreadcrumbs(fullPath: string): BreadcrumbSegment[] {
  if (!fullPath) return [];
  const winDrive = /^[A-Za-z]:[/\\]/.exec(fullPath);
  if (winDrive) {
    const root = `${fullPath.slice(0, 2)}\\`;
    const rest = fullPath
      .slice(3)
      .split(/[/\\]+/)
      .filter(Boolean);
    const out: BreadcrumbSegment[] = [{ label: root, path: root }];
    let acc = root;
    for (const part of rest) {
      acc = acc.endsWith("\\") ? `${acc}${part}` : `${acc}\\${part}`;
      out.push({ label: part, path: acc });
    }
    return out;
  }
  const normalized = fullPath.replace(/\/+$/, "") || "/";
  if (normalized === "/") return [{ label: "/", path: "/" }];
  const parts = normalized.split("/").filter(Boolean);
  const out: BreadcrumbSegment[] = normalized.startsWith("/") ? [{ label: "/", path: "/" }] : [];
  let acc = "";
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : normalized.startsWith("/") ? `/${part}` : part;
    out.push({ label: part, path: acc });
  }
  return out;
}

/** 取当前路径最后一段作为目录名（根目录保留原根符号） */
export function folderDisplayName(fullPath: string): string {
  const crumbs = pathBreadcrumbs(fullPath);
  return crumbs.at(-1)?.label ?? fullPath;
}

const DEFAULT_VIEWPORT = 400;

/**
 * 固定行高的虚拟列表窗口：只渲染视口内加前后缓冲（overscan）的那一段，
 * 最多 1000 个子文件夹也能顺滑滚动、不造上千个 DOM 节点。
 */
export function visibleWindow(
  scrollTop: number,
  viewportHeight: number,
  total: number,
  rowHeight: number,
  overscan = 6,
): VirtualWindow {
  if (total <= 0 || rowHeight <= 0) {
    return { start: 0, end: 0, totalHeight: 0, offsetY: 0 };
  }
  const totalHeight = total * rowHeight;
  const viewH = viewportHeight > 0 ? viewportHeight : DEFAULT_VIEWPORT;
  const clampedScroll = Math.max(0, Math.min(scrollTop, Math.max(0, totalHeight - viewH)));
  const firstVisible = Math.floor(clampedScroll / rowHeight);
  const visibleCount = Math.ceil(viewH / rowHeight);
  const start = Math.max(0, firstVisible - overscan);
  const end = Math.min(total, firstVisible + visibleCount + overscan);
  return {
    start,
    end,
    totalHeight,
    offsetY: start * rowHeight,
  };
}
