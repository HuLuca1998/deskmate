import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import { fileTarget, type OpenTarget, splitLine } from "../../../../server/src/contract/open.ts";

/**
 * 对话里哪些文字点得开、agent 正碰哪个文件（docs/adr-022-打开中介与对话联动.md §5、§6）。纯函数。
 * 对话不认识谁来显示：只把「项目 + 项目内路径 + 行号」交给外壳的打开中介。
 */

/**
 * 拆分展示文字里的行号尾巴（`a.ts:228`、`a.ts#L12-L20`、`a.ts(12)`），界面把行号弱化显示。
 * 复用 contract 的 splitLine，和打开目标的行号认法完全一致。
 */
export function splitRefLabel(text: string): { main: string; suffix?: string } {
  const { path, line } = splitLine(text);
  return line === undefined ? { main: text } : { main: path, suffix: text.slice(path.length) };
}

/** 不带目录时也认作文件名的常见扩展名：`ctx.open`、`e.g` 这种不该变成链接 */
const KNOWN_EXT =
  /\.(md|mdx|txt|ts|tsx|js|jsx|mjs|cjs|json|jsonc|jsonl|css|scss|html|vue|svelte|py|go|rs|rb|java|kt|swift|c|h|cc|cpp|hpp|cs|php|sh|zsh|sql|toml|ya?ml|ini|env|lock|xml|svg|png|jpe?g|gif|webp|pdf|csv|xlsx?)$/i;

/**
 * 行内代码像不像一个文件：agent 习惯把路径写在反引号里（`server/src/a.ts:228`）。
 * 没有空白；带目录的要求最后一段有扩展名，不带目录的要求是常见扩展名。行号的几种写法都认。
 */
export function codeTarget(text: string, project: string, root: string | undefined): OpenTarget | undefined {
  if (text.length > 512 || /[\s`'"<>|*?]/.test(text)) return undefined;
  const target = fileTarget(text, project, root);
  if (target?.kind !== "file") return undefined;
  const name = target.path.slice(target.path.lastIndexOf("/") + 1);
  if (target.path.includes("/") ? !/[^.]\.[a-z0-9]{1,8}$/i.test(name) : !KNOWN_EXT.test(name)) return undefined;
  return target;
}

/** 这些工具碰到的文件值得「跟过去看」；搜索、跑命令、联网一次带出一堆路径，跟了只会把画面晃花 */
const FOLLOWED = new Set(["read", "edit", "move"]);

/**
 * agent 这一轮最近碰的那个文件：从后往前、到主人上一句话为止，找第一条读、改、挪的工具调用，
 * 取它的第一个项目内路径。不越过主人的话：不然每次发话都被拉回上一轮的文件。
 * key 是那条调用的 id：同一条调用只跟一次。
 */
export function followTarget(
  items: readonly ChatItem[],
  project: string,
  root: string | undefined,
): { key: string; target: OpenTarget } | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item?.kind === "user") return undefined;
    if (item?.kind !== "tools") continue;
    for (let j = item.tools.length - 1; j >= 0; j--) {
      const tool = item.tools[j];
      if (!tool || !FOLLOWED.has(tool.toolKind)) continue;
      for (const path of [...tool.diffs.map((d) => d.path), ...tool.paths]) {
        const target = fileTarget(path, project, root);
        if (target) return { key: tool.id, target };
      }
    }
  }
  return undefined;
}

/** 一轮里 agent 碰过的一个文件；edited 是改过（有 diff 或是改、删、挪的调用），否则只是读过 */
export interface TurnFile {
  target: OpenTarget;
  edited: boolean;
}

/**
 * 「本轮涉及 N 个文件」（adr-020 §6）：最后一条主人的话之后，工具调用报过的项目内文件，按第一次出现的顺序、不重复。
 * 只列文件、不算行数——agent 报的读写不分、shell 改的可能没报，算出来的增删是假数。
 */
export function turnFiles(items: readonly ChatItem[], project: string, root: string | undefined): TurnFile[] {
  const from = items.findLastIndex((item) => item.kind === "user") + 1;
  const seen = new Map<string, TurnFile>();
  for (const item of items.slice(from)) {
    if (item.kind !== "tools") continue;
    for (const tool of item.tools) {
      if (tool.toolKind === "search" || tool.toolKind === "execute" || tool.toolKind === "fetch") continue;
      const edited = new Set(tool.diffs.map((d) => d.path));
      const wrote = tool.toolKind === "edit" || tool.toolKind === "delete" || tool.toolKind === "move";
      for (const path of [...edited, ...tool.paths]) {
        const target = fileTarget(path, project, root);
        if (target?.kind !== "file") continue;
        const old = seen.get(target.path);
        const next = edited.has(path) || wrote;
        if (old) old.edited ||= next;
        else seen.set(target.path, { target: { kind: "file", project, path: target.path }, edited: next });
      }
    }
  }
  return [...seen.values()];
}

/**
 * 当前这一轮的工具签名：流式输出正文、思考时它不变，用来避免每来一个字就重算 turnFiles。
 * 只有最后一条 user 之后的工具调用增减、种类或路径/diff 数变化时才变；没工具时返回空串。
 */
export function turnFilesKey(items: readonly ChatItem[]): string {
  const from = items.findLastIndex((item) => item.kind === "user") + 1;
  const parts: string[] = [];
  for (let i = from; i < items.length; i++) {
    const item = items[i];
    if (item?.kind !== "tools") continue;
    for (const t of item.tools) {
      if (t.toolKind === "search" || t.toolKind === "execute" || t.toolKind === "fetch") continue;
      parts.push(`${t.id}:${t.toolKind}:${t.paths.length}:${t.diffs.length}`);
    }
  }
  return parts.length > 0 ? `${from}|${parts.join(",")}` : "";
}

/**
 * 轮末文件列表的短显示名：默认只留文件名；多个文件重名时往前多带几级父目录直到分得清。
 */
export function fileLabels(paths: readonly string[]): string[] {
  const segs = paths.map((p) => p.split("/"));
  const depth = paths.map(() => 1);
  for (;;) {
    const groups = new Map<string, number[]>();
    segs.forEach((s, i) => {
      const label = s.slice(-(depth[i] ?? 1)).join("/");
      const list = groups.get(label);
      if (list) list.push(i);
      else groups.set(label, [i]);
    });
    let grew = false;
    for (const ids of groups.values()) {
      if (ids.length < 2) continue;
      for (const i of ids) {
        if ((depth[i] ?? 1) < (segs[i]?.length ?? 1)) {
          depth[i] = (depth[i] ?? 1) + 1;
          grew = true;
        }
      }
    }
    if (!grew) return segs.map((s, i) => s.slice(-(depth[i] ?? 1)).join("/"));
  }
}
