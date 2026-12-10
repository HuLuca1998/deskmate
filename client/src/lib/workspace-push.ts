import type { PushFile, PushPreview } from "../../../server/src/contract/workspace-push.ts";

/**
 * 推送确认框的纯逻辑（docs/adr-025-Git写操作第一批.md §3）：
 * - 计数写法与插件侧统一：真实条数、「另有 N 个」、超过 999 写 999+；
 * - 文件列表按目录成树、单孩子目录链合并成一行、目录附子树文件总数、支持全部展开/折叠；
 * - 提交相对时间、短提交号与大列表虚拟窗口计算。
 * 不碰 DOM，供 Node 直接跑单元测试。
 */

export const PUSH_COUNT_CAP = 999;

export type PushFileKind = "code" | "doc" | "config" | "style" | "image" | "binary" | "other";

export interface PushTreeDir {
  kind: "dir";
  /** 规范化后的目录路径，用作折叠状态键 */
  path: string;
  /** 合并单孩子目录后的展示名（如 "docs/dev/platform/admin"） */
  name: string;
  /** 子树内包含的文件总数 */
  fileCount: number;
  children: PushTreeNode[];
}

export interface PushTreeFile {
  kind: "file";
  path: string;
  origPath?: string;
  name: string;
  fileKind: PushFileKind;
  added: number | null;
  deleted: number | null;
  binary: boolean;
}

export type PushTreeNode = PushTreeDir | PushTreeFile;

export interface PushTreeRow {
  node: PushTreeNode;
  depth: number;
  expanded: boolean;
}

export type RelativeTimeParts =
  | { kind: "justNow" }
  | { kind: "minutes"; count: number }
  | { kind: "hours"; count: number }
  | { kind: "days"; count: number }
  | { kind: "date"; text: string };

export interface VirtualSlice {
  start: number;
  end: number;
  topPad: number;
  bottomPad: number;
}

const CODE_EXTS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "go",
  "py",
  "rs",
  "swift",
  "java",
  "kt",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "sh",
  "bash",
  "zsh",
  "rb",
  "php",
  "sql",
]);
const DOC_EXTS = new Set(["md", "mdx", "txt", "rst", "adoc"]);
const CONFIG_EXTS = new Set(["json", "yaml", "yml", "toml", "ini", "env", "conf", "lock", "xml"]);
const STYLE_EXTS = new Set(["css", "scss", "less", "html", "htm", "svg"]);
const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "ico", "bmp", "avif"]);

/** 真实条数；超过 999 写 999+，非法或非正数归 0。 */
export function formatPushCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "0";
  const whole = Math.floor(n);
  return whole > PUSH_COUNT_CAP ? `${PUSH_COUNT_CAP}+` : String(whole);
}

/** 预览被截断时未列出的额外条数（total > listed 时为正数）。 */
export function extraPushCount(total: number, listed: number): number {
  const safeTotal = Number.isFinite(total) ? Math.floor(total) : 0;
  const safeListed = Number.isFinite(listed) ? Math.max(0, Math.floor(listed)) : 0;
  return Math.max(0, safeTotal - safeListed);
}

/** 7 位短提交号。 */
export function shortCommitOid(oid: string): string {
  return oid.slice(0, 7);
}

/** 一次只展示队首的一张推送确认框，答完自动出下一张。 */
export function pickActivePush(pending: readonly PushPreview[]): PushPreview | undefined {
  return pending[0];
}

/** 按扩展名与二进制标记归类文件图标种类。 */
export function classifyPushFile(name: string, binary: boolean): PushFileKind {
  const lower = name.toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot > 0 && dot < lower.length - 1 ? lower.slice(dot + 1) : "";
  if (IMAGE_EXTS.has(ext)) return "image";
  if (binary) return "binary";
  if (CODE_EXTS.has(ext)) return "code";
  if (DOC_EXTS.has(ext)) return "doc";
  if (CONFIG_EXTS.has(ext) || lower === "makefile" || lower === "dockerfile" || lower.startsWith(".env")) {
    return "config";
  }
  if (STYLE_EXTS.has(ext)) return "style";
  return "other";
}

interface RawDir {
  name: string;
  path: string;
  dirs: Map<string, RawDir>;
  files: PushTreeFile[];
}

function splitPath(rawPath: string): string[] {
  return rawPath
    .replaceAll("\\", "/")
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== ".");
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

function finalizeDir(raw: RawDir): PushTreeDir {
  const dirs = [...raw.dirs.values()].map(finalizeDir).sort((a, b) => compareNames(a.name, b.name));
  const files = [...raw.files].sort((a, b) => compareNames(a.name, b.name));
  const children: PushTreeNode[] = [...dirs, ...files];
  const fileCount = files.length + dirs.reduce((sum, d) => sum + d.fileCount, 0);

  // 单孩子目录链合并成一行（如 .agents -> skills 合并为 .agents/skills）
  if (children.length === 1 && children[0]?.kind === "dir") {
    const only = children[0];
    return {
      kind: "dir",
      path: only.path,
      name: `${raw.name}/${only.name}`,
      fileCount: only.fileCount,
      children: only.children,
    };
  }

  return {
    kind: "dir",
    path: raw.path,
    name: raw.name,
    fileCount,
    children,
  };
}

/**
 * 把平铺的文件列表构造成目录树：
 * - 单孩子目录连续合并为一条路径；
 * - 每个目录记录子树真实文件数；
 * - 同层目录排在文件前，各自按自然字母序排列。
 */
export function buildPushFileTree(files: readonly PushFile[]): PushTreeNode[] {
  const root: RawDir = { name: "", path: "", dirs: new Map(), files: [] };

  for (const file of files) {
    const segments = splitPath(file.path);
    if (segments.length === 0) continue;
    const fileName = segments.at(-1) ?? file.path;
    let cur = root;
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i] ?? "";
      let next = cur.dirs.get(seg);
      if (!next) {
        const nextPath = cur.path ? `${cur.path}/${seg}` : seg;
        next = { name: seg, path: nextPath, dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    const binary = file.added === null;
    cur.files.push({
      kind: "file",
      path: file.path,
      ...(file.origPath ? { origPath: file.origPath } : {}),
      name: fileName,
      fileKind: classifyPushFile(fileName, binary),
      added: file.added,
      deleted: file.deleted,
      binary,
    });
  }

  const dirs = [...root.dirs.values()].map(finalizeDir).sort((a, b) => compareNames(a.name, b.name));
  const rootFiles = [...root.files].sort((a, b) => compareNames(a.name, b.name));
  return [...dirs, ...rootFiles];
}

/** 收集树里所有目录路径，供「折叠全部」直接置入折叠集合。 */
export function collectDirPaths(nodes: readonly PushTreeNode[]): string[] {
  const out: string[] = [];
  const walk = (list: readonly PushTreeNode[]) => {
    for (const node of list) {
      if (node.kind === "dir") {
        out.push(node.path);
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

/** 按当前折叠集合展开成扁平可见行，带缩进深度与展开状态。 */
export function flattenPushFileTree(
  nodes: readonly PushTreeNode[],
  collapsed: ReadonlySet<string>,
  depth = 0,
): PushTreeRow[] {
  const rows: PushTreeRow[] = [];
  const walk = (list: readonly PushTreeNode[], level: number) => {
    for (const node of list) {
      if (node.kind === "dir") {
        const expanded = !collapsed.has(node.path);
        rows.push({ node, depth: level, expanded });
        if (expanded) walk(node.children, level + 1);
      } else {
        rows.push({ node, depth: level, expanded: false });
      }
    }
  };
  walk(nodes, depth);
  return rows;
}

/** 计算提交时间相对当前时间的紧凑分段，由界面层按语言翻译。 */
export function formatRelativeCommitTime(unixSec: number, nowSec: number): RelativeTimeParts {
  const diff = Math.max(0, Math.floor(nowSec - unixSec));
  if (diff < 60) return { kind: "justNow" };
  if (diff < 3600) return { kind: "minutes", count: Math.floor(diff / 60) };
  if (diff < 86_400) return { kind: "hours", count: Math.floor(diff / 3600) };
  if (diff < 86_400 * 14) return { kind: "days", count: Math.floor(diff / 86_400) };
  const date = new Date(unixSec * 1000);
  const now = new Date(nowSec * 1000);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const text = date.getFullYear() === now.getFullYear() ? `${mm}-${dd}` : `${date.getFullYear()}-${mm}-${dd}`;
  return { kind: "date", text };
}

/** 固定行高虚拟窗口切片，供超大文件树在滚动时保持 O(1) DOM 数量。 */
export function computeVirtualSlice(
  total: number,
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  overscan = 6,
): VirtualSlice {
  if (total <= 0 || rowHeight <= 0) {
    return { start: 0, end: 0, topPad: 0, bottomPad: 0 };
  }
  const safeTop = Math.max(0, scrollTop);
  const safeView = Math.max(rowHeight, viewportHeight);
  const visibleStart = Math.floor(safeTop / rowHeight);
  const visibleEnd = Math.ceil((safeTop + safeView) / rowHeight);
  const start = Math.max(0, visibleStart - overscan);
  const end = Math.min(total, visibleEnd + overscan);
  return {
    start,
    end,
    topPad: start * rowHeight,
    bottomPad: Math.max(0, (total - end) * rowHeight),
  };
}
