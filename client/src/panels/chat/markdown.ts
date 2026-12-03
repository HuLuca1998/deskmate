import { FENCE } from "../../../../server/src/contract/chat/blocks.ts";

/**
 * agent 正文的 Markdown → 块表（纯函数，不生成 HTML，界面按块画成 React 元素）。
 * 标题、段落、围栏代码（流式没闭合的也算）、列表、引用、分割线、表格；行内粗体、斜体、删除线、代码、链接。
 * 链接只有 http(s) 能点；别的（多是项目里的文件路径）只显示文字，悬停看地址。
 * 正文先在叠的时候按空行切成块（contract/chat/blocks.ts），这里一次只解析一块。
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong" | "em" | "strike"; children: Inline[] }
  | { kind: "link"; text: string; href: string; external: boolean }
  | { kind: "break" };

export type TableAlign = "left" | "center" | "right";

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3 | 4; inlines: Inline[] }
  | { kind: "paragraph"; inlines: Inline[] }
  | { kind: "code"; lang: string; code: string }
  | { kind: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "table"; headers: Inline[][]; aligns: TableAlign[]; rows: Inline[][][] }
  | { kind: "hr" };

const EXTERNAL = /^https?:\/\/[^\s<>"']+$/i;
const WORD = /[A-Za-z0-9]/;
const SPECIAL = /[\n\\`[*_~]/g;
const PAIRS = [
  ["**", "strong"],
  ["__", "strong"],
  ["~~", "strike"],
] as const;

/** 行内：没闭合的标记按原文留着（流式输出常见），不用回溯的正则 */
export function parseInlines(input: string, depth = 0): Inline[] {
  if (depth > 4) return input ? [{ kind: "text", text: input }] : [];
  const out: Inline[] = [];
  let buf = "";
  const push = (node: Inline) => {
    if (buf) out.push({ kind: "text", text: buf });
    buf = "";
    out.push(node);
  };
  let i = 0;
  scan: while (i < input.length) {
    // 普通字一段段地收，只在可能是标记的字上停（逐字判断是流式时解析最大的开销）
    SPECIAL.lastIndex = i;
    const next = SPECIAL.exec(input)?.index ?? input.length;
    if (next > i) {
      buf += input.slice(i, next);
      i = next;
      continue;
    }
    const ch = input[i] ?? "";
    if (ch === "\n") {
      push({ kind: "break" });
      i++;
      continue;
    }
    if (ch === "\\" && /[\\`*_{}[\]()#+\-.!~|]/.test(input[i + 1] ?? "")) {
      buf += input[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      let n = 1;
      while (input[i + n] === "`") n++;
      const end = input.indexOf("`".repeat(n), i + n);
      if (end !== -1) {
        const inner = input.slice(i + n, end);
        push({ kind: "code", text: /^ .*\S.* $/.test(inner) ? inner.slice(1, -1) : inner });
        i = end + n;
        continue;
      }
    }
    if (ch === "[") {
      const close = input.indexOf("]", i + 1);
      const paren = close !== -1 && input[close + 1] === "(" ? input.indexOf(")", close + 2) : -1;
      const href = paren === -1 ? "" : input.slice(close + 2, paren).trim();
      if (paren !== -1 && close > i + 1 && href && !/\s/.test(href)) {
        const external = EXTERNAL.test(href);
        if (external || !/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("file:")) {
          push({ kind: "link", text: input.slice(i + 1, close), href, external });
          i = paren + 1;
          continue;
        }
      }
    }
    for (const [mark, kind] of PAIRS) {
      if (!input.startsWith(mark, i)) continue;
      const end = input.indexOf(mark, i + 2);
      if (end > i + 2) {
        push({ kind, children: parseInlines(input.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue scan;
      }
    }
    // 斜体：_ 两边不能挨着字母数字（foo_bar_baz 不是斜体）
    if (ch === "*" || (ch === "_" && !WORD.test(input[i - 1] ?? ""))) {
      const end = input.indexOf(ch, i + 1);
      if (
        end > i + 1 &&
        input[i + 1] !== " " &&
        input[end - 1] !== " " &&
        (ch === "*" || !WORD.test(input[end + 1] ?? ""))
      ) {
        push({ kind: "em", children: parseInlines(input.slice(i + 1, end), depth + 1) });
        i = end + 1;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  if (buf) out.push({ kind: "text", text: buf });
  return out;
}

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());

function aligns(line: string | undefined): TableAlign[] | undefined {
  if (!line?.includes("|")) return undefined;
  const out: TableAlign[] = [];
  for (const c of cells(line)) {
    if (!/^:?-{2,}:?$/.test(c)) return undefined;
    out.push(c.endsWith(":") ? (c.startsWith(":") ? "center" : "right") : "left");
  }
  return out;
}

const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
const HR = /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const UL = /^ {0,3}[-*+]\s+(.*)$/;
const OL = /^ {0,3}(\d+)\.\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;

const startsBlock = (lines: readonly string[], i: number) => {
  const l = lines[i] ?? "";
  return [FENCE, HEADING, HR, UL, OL, QUOTE].some((re) => re.test(l)) || (l.includes("|") && !!aligns(lines[i + 1]));
};

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1] ?? "```";
      const body: string[] = [];
      for (i++; i < lines.length; i++) {
        const tr = (lines[i] ?? "").trim();
        if (tr.length >= mark.length && [...tr].every((c) => c === mark[0])) {
          i++;
          break;
        }
        body.push(lines[i] ?? "");
      }
      blocks.push({ kind: "code", lang: (fence[2] ?? "").trim().split(/\s+/)[0] ?? "", code: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min((heading[1] ?? "#").length, 4) as 1 | 2 | 3 | 4;
      blocks.push({
        kind: "heading",
        level,
        inlines: parseInlines((heading[2] ?? "").replace(/\s+#+\s*$/, "").trim()),
      });
      i++;
      continue;
    }
    if (HR.test(line)) {
      blocks.push({ kind: "hr" });
      i++;
      continue;
    }
    const al = line.includes("|") ? aligns(lines[i + 1]) : undefined;
    if (al) {
      const rows: Inline[][][] = [];
      for (i += 2; i < lines.length && (lines[i] ?? "").includes("|") && (lines[i] ?? "").trim(); i++)
        rows.push(cells(lines[i] ?? "").map((c) => parseInlines(c)));
      blocks.push({ kind: "table", headers: cells(line).map((c) => parseInlines(c)), aligns: al, rows });
      continue;
    }
    if (QUOTE.test(line)) {
      const quoted: string[] = [];
      for (let m = QUOTE.exec(line); m; m = QUOTE.exec(lines[++i] ?? "")) quoted.push(m[1] ?? "");
      blocks.push({ kind: "quote", blocks: parseMarkdown(quoted.join("\n")) });
      continue;
    }
    const ordered = OL.exec(line);
    if (ordered || UL.test(line)) {
      const re = ordered ? OL : UL;
      const items: Inline[][] = [];
      for (let m = re.exec(line); m; m = re.exec(lines[i] ?? "")) {
        const parts = [(ordered ? m[2] : m[1]) ?? ""];
        // 缩进的续行接在这一项后面
        for (
          i++;
          i < lines.length && /^ {2,}\S/.test(lines[i] ?? "") && !UL.test(lines[i] ?? "") && !OL.test(lines[i] ?? "");
          i++
        )
          parts.push((lines[i] ?? "").trim());
        items.push(parseInlines(parts.join("\n")));
      }
      const start = ordered ? Math.max(1, Number.parseInt(ordered[1] ?? "1", 10) || 1) : 1;
      blocks.push({ kind: "list", ordered: !!ordered, start, items });
      continue;
    }
    const para = [line];
    for (i++; i < lines.length && (lines[i] ?? "").trim() !== "" && !startsBlock(lines, i); i++)
      para.push(lines[i] ?? "");
    blocks.push({ kind: "paragraph", inlines: parseInlines(para.join("\n")) });
  }
  return blocks;
}

const recent = new Map<string, Block[]>();

/**
 * 解析一块，记住最近 64 块的结果：流式时还在长的那块定下来时，内容和上一次的 tail 一样，不用再解析。
 * 末尾的空白不算（tail 常带着后面的空行，只多了空行就不用重解析）。
 */
export function parseBlock(src: string): Block[] {
  const key = src.trimEnd();
  const hit = recent.get(key);
  if (hit) return hit;
  const out = parseMarkdown(key);
  recent.set(key, out);
  if (recent.size > 64) recent.delete(recent.keys().next().value ?? "");
  return out;
}
