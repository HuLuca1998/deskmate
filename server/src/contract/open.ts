/**
 * 「打开」中介的约定（docs/adr-022-打开中介与对话联动.md）：对话、agent 的工具、插件都只说
 * 「打开这个东西」，由宿主挑一个声明过能处理的插件、把目标送进它的页面。
 * 这里不出现任何插件的名字；只放纯函数，界面、主进程、命令行共用。
 */

export type OpenTarget =
  | { kind: "file"; project: string; path: string; line?: number }
  /** 一个文件夹：在文件树里展开并选中它（插件接口 2.1；对话里点的链接是目录时宿主换成这个） */
  | { kind: "folder"; project: string; path: string }
  /** 一个文件的改动：工作区对 HEAD 的；带了 commit 就是那次提交里的（插件接口 1.10） */
  | { kind: "gitDiff"; project: string; path: string; commit?: string }
  | { kind: "commit"; project: string; oid: string }
  | { kind: "branch"; project: string; name: string };

export type OpenKind = OpenTarget["kind"];
export const OPEN_KINDS: readonly OpenKind[] = [
  "file",
  "folder",
  "gitDiff",
  "commit",
  "branch",
];

/**
 * 谁要打开的，决定宿主抢不抢主人的手：
 * user 主人自己点的——开面板、切过去；agent 主人让 agent 开的——同上；
 * follow agent 干活时顺带碰到的——只送给已经露着的面板，不新开、不切页签（主人没要求就不打断）。
 */
export type OpenSource = "user" | "agent" | "follow";
export const OPEN_SOURCES: readonly OpenSource[] = ["user", "agent", "follow"];

export interface OpenRequest {
  target: OpenTarget;
  source: OpenSource;
  /** 从哪个对话来的：面板开在它右边 */
  session?: string;
}

const MAX_PATH = 4096;
/** 提交号：7 到 40 位小写十六进制（和工作区的 git 接口同一个口径） */
const COMMIT = /^[0-9a-f]{7,40}$/;
const MAX_LINE = 10_000_000;

function text(raw: unknown, max: number): string | undefined {
  return typeof raw === "string" &&
    raw.length > 0 &&
    raw.length <= max &&
    !raw.includes("\0")
    ? raw
    : undefined;
}

/**
 * 项目内的相对路径：正斜杠、不以 / 开头、不含 . 和 .. 段。
 * 给了 root（项目根的绝对路径）时，根里面的绝对路径、file:// 地址也收，转成相对的；根外面的不收。
 */
export function projectPath(raw: string, root?: string): string | undefined {
  let p = raw.trim();
  if (p.startsWith("file://")) {
    try {
      p = decodeURIComponent(p.slice("file://".length));
    } catch {
      return undefined;
    }
  }
  if (root) {
    const base = root.endsWith("/") ? root : `${root}/`;
    if (p === root || p === base) return undefined;
    if (p.startsWith(base)) p = p.slice(base.length);
  }
  if (p.startsWith("/") || p.includes("\\") || /^[a-z][a-z0-9+.-]*:/i.test(p))
    return undefined;
  const parts = p.split("/").filter((s) => s !== "" && s !== ".");
  if (parts.length === 0 || parts.includes("..")) return undefined;
  const out = parts.join("/");
  return out.length <= MAX_PATH && !out.includes("\0") ? out : undefined;
}

/**
 * 「路径 + 行号」的几种写法拆开：`a.ts:12`、`a.ts:12:3`、`a.ts#L12`、`a.ts#L12-L20`、`a.ts(12)`、`a.ts(12,3)`。
 * agent 写文件引用时这几种都常见；拆不出行号的原样当路径。
 */
export function splitLine(raw: string): { path: string; line?: number } {
  const m =
    /^(.*?)(?::(\d{1,8})(?::\d{1,8})?|#L(\d{1,8})(?:-L?\d{1,8})?|\((\d{1,8})(?:,\s?\d{1,8})?\))$/.exec(
      raw,
    );
  if (!m?.[1]) return { path: raw };
  const line = Number(m[2] ?? m[3] ?? m[4]);
  return line >= 1 && line <= MAX_LINE ? { path: m[1], line } : { path: m[1] };
}

/** 对话里出现的一段文字（工具给的路径、正文里的链接）→ 打开目标；不在这个项目里的给 undefined */
export function fileTarget(
  raw: string,
  project: string,
  root?: string,
): OpenTarget | undefined {
  // Markdown 链接里的路径常是百分号编码的（my%20file.ts、中文）：先解开，解不开按原样（找茬「打开」#8）
  if (/%[0-9a-f]{2}/i.test(raw) && !raw.startsWith("file://")) {
    try {
      raw = decodeURIComponent(raw);
    } catch {
      /* 不是合法的编码，按原样 */
    }
  }
  const whole = projectPath(raw, root);
  // 文件名本身就带冒号、括号的：整串是个合法路径时也可能只是巧合，先按「带行号」拆，拆不出再用整串
  const split = splitLine(raw);
  const path = split.line === undefined ? whole : projectPath(split.path, root);
  if (!path) return undefined;
  return {
    kind: "file",
    project,
    path,
    ...(split.line === undefined ? {} : { line: split.line }),
  };
}

/** 收的一端逐项检查（硬规矩 4）：外形不对给 undefined */
export function readOpenTarget(raw: unknown): OpenTarget | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const project = text(r.project, 128);
  if (!project) return undefined;
  switch (r.kind) {
    case "file": {
      const path = typeof r.path === "string" ? projectPath(r.path) : undefined;
      if (!path) return undefined;
      if (r.line === undefined) return { kind: "file", project, path };
      return typeof r.line === "number" &&
        Number.isInteger(r.line) &&
        r.line >= 1 &&
        r.line <= MAX_LINE
        ? { kind: "file", project, path, line: r.line }
        : undefined;
    }
    case "folder": {
      const path = typeof r.path === "string" ? projectPath(r.path) : undefined;
      return path ? { kind: "folder", project, path } : undefined;
    }
    case "gitDiff": {
      const path = typeof r.path === "string" ? projectPath(r.path) : undefined;
      if (!path) return undefined;
      if (r.commit === undefined) return { kind: "gitDiff", project, path };
      return typeof r.commit === "string" && COMMIT.test(r.commit)
        ? { kind: "gitDiff", project, path, commit: r.commit }
        : undefined;
    }
    case "commit":
      return typeof r.oid === "string" && /^[0-9a-f]{7,64}$/.test(r.oid)
        ? { kind: "commit", project, oid: r.oid }
        : undefined;
    case "branch": {
      const name = text(r.name, 255);
      return name && !/[\s~^:?*[\\]/.test(name) && !name.startsWith("-")
        ? { kind: "branch", project, name }
        : undefined;
    }
    default:
      return undefined;
  }
}

export function readOpenRequest(raw: unknown): OpenRequest | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const target = readOpenTarget(r.target);
  const source = OPEN_SOURCES.find((s) => s === r.source);
  if (!target || !source) return undefined;
  const session = text(r.session, 128);
  return { target, source, ...(session ? { session } : {}) };
}

/** 挑处理者要看的那一点点清单内容 */
export interface OpenerManifest {
  id: string;
  menu: readonly { id: string }[];
  opens?: readonly { kind: string; exts?: readonly string[]; menu?: string }[];
}

/**
 * 谁来处理：按插件列表的顺序，第一个声明了这种目标（声明了扩展名的还要对上）的插件。
 * 开哪个菜单页：声明里写了 menu 的用它，没写用第一个菜单项；插件没有菜单页就处理不了。
 */
export function pickOpener(
  plugins: readonly OpenerManifest[],
  target: OpenTarget,
): { plugin: string; menu: string } | undefined {
  const path = "path" in target ? target.path.toLowerCase() : undefined;
  for (const p of plugins) {
    for (const o of p.opens ?? []) {
      if (o.kind !== target.kind) continue;
      if (o.exts?.length && !(path && o.exts.some((e) => path.endsWith(e))))
        continue;
      const menu = p.menu.find((m) => m.id === o.menu) ?? p.menu[0];
      if (menu) return { plugin: p.id, menu: menu.id };
    }
  }
  return undefined;
}
