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
  /** nested[j]：第 j 项里缩进着的子块（子列表、代码块……），没有就是 undefined */
  | { kind: "list"; ordered: boolean; start: number; items: Inline[][]; nested?: (Block[] | undefined)[] }
  | { kind: "quote"; blocks: Block[] }
  | { kind: "table"; headers: Inline[][]; aligns: TableAlign[]; rows: Inline[][][] }
  | { kind: "hr" };

const EXTERNAL = /^https?:\/\/[^\s<>"']+$/i;
/** 不带目录的「文件名.扩展名:行号[:列]」 */
const FILE_LINE = /^[\w.-]+\.\w+:\d{1,8}(?::\d{1,8})?$/;

/** 从 from 开始找配平的那个 )：链接里的 a.ts(30) 不在第一个 ) 就收尾（找茬「打开」#7）；找不到给 -1 */
function closingParen(input: string, from: number): number {
  let depth = 0;
  for (let j = from; j < input.length; j++) {
    const c = input[j];
    if (c === "\n") return -1;
    if (c === "(") depth++;
    else if (c === ")") {
      if (depth === 0) return j;
      depth--;
    }
  }
  return -1;
}
const WORD = /[A-Za-z0-9]/;
/** 从 i 起第一个可能是行内标记开头的字（换行 \ ` [ * _ ~）；按字符码比，不用正则：exec 每次都要分配一个结果 */
function nextSpecial(input: string, i: number): number {
  for (; i < input.length; i++) {
    const c = input.charCodeAt(i);
    if (c === 10 || c === 92 || c === 96 || c === 91 || c === 42 || c === 95 || c === 126) return i;
  }
  return i;
}
const PAIRS = [
  ["**", "strong"],
  ["__", "strong"],
  ["~~", "strike"],
] as const;

/** 先把攒着的普通字收成一段，再放 node；回空串当新的 buf（不用闭包：每次解析都要新建一个） */
function put(out: Inline[], buf: string, node: Inline): string {
  if (buf) out.push({ kind: "text", text: buf });
  out.push(node);
  return "";
}

/** 行内：没闭合的标记按原文留着（流式输出常见），不用回溯的正则 */
export function parseInlines(input: string, depth = 0): Inline[] {
  if (depth > 4) return input ? [{ kind: "text", text: input }] : [];
  const out: Inline[] = [];
  let buf = "";
  let i = 0;
  scan: while (i < input.length) {
    // 普通字一段段地收，只在可能是标记的字上停（逐字判断是流式时解析最大的开销）
    const next = nextSpecial(input, i);
    if (next > i) {
      buf += input.slice(i, next);
      i = next;
      continue;
    }
    const ch = input[i] ?? "";
    if (ch === "\n") {
      buf = put(out, buf, { kind: "break" });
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
        buf = put(out, buf, {
          kind: "code",
          text: inner.startsWith(" ") && /^ .*\S.* $/.test(inner) ? inner.slice(1, -1) : inner,
        });
        i = end + n;
        continue;
      }
    }
    if (ch === "[") {
      const close = input.indexOf("]", i + 1);
      const paren = close !== -1 && input[close + 1] === "(" ? closingParen(input, close + 2) : -1;
      const href = paren === -1 ? "" : input.slice(close + 2, paren).trim();
      if (paren !== -1 && close > i + 1 && href && !/\s/.test(href)) {
        const external = EXTERNAL.test(href);
        // 「文件名:行号」不是协议：a.ts:20 看着像 mailto:，按文件认（找茬「打开」#6）
        if (external || !/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("file:") || FILE_LINE.test(href)) {
          buf = put(out, buf, { kind: "link", text: input.slice(i + 1, close), href, external });
          i = paren + 1;
          continue;
        }
      }
    }
    for (const [mark, kind] of PAIRS) {
      if (!input.startsWith(mark, i)) continue;
      const end = input.indexOf(mark, i + 2);
      if (end > i + 2) {
        buf = put(out, buf, { kind, children: parseInlines(input.slice(i + 2, end), depth + 1) });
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
        buf = put(out, buf, { kind: "em", children: parseInlines(input.slice(i + 1, end), depth + 1) });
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

/** 表格一行拆成格：去掉两头的竖线再按竖线切 */
function cells(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|")) t = t.slice(0, -1);
  return t.split("|").map((c) => c.trim());
}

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

const STARTS = [FENCE, HEADING, HR, UL, OL, QUOTE];
/** 上面几种块的行首只可能是这些字 */
const MAYBE = /^ {0,3}[`~#*_+>\d-]/;
const startsBlock = (lines: readonly string[], i: number) => {
  const l = lines[i] ?? "";
  return (MAYBE.test(l) && STARTS.some((re) => re.test(l))) || (l.includes("|") && !!aligns(lines[i + 1]));
};

/** 围栏的结束行：至少和开头一样长、全是同一个字（``` 或 ~~~） */
function closes(line: string, mark: string): boolean {
  const tr = line.trim();
  if (tr.length < mark.length) return false;
  for (let k = 0; k < tr.length; k++) if (tr[k] !== mark[0]) return false;
  return true;
}

/** 引用、子列表最多套这么多层：再深的当普通文字。没有上限时一长串 > 会递归到栈溢出，对话面板每次打开都崩 */
const MAX_DEPTH = 8;
const indentOf = (line: string) => line.length - line.trimStart().length;

export function parseMarkdown(source: string, depth = 0): Block[] {
  const lines = (source.includes("\r") ? source.replace(/\r\n?/g, "\n") : source).split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i++;
      continue;
    }
    // 行首不可能开块的（绝大多数正文行）就不用把下面几条正则挨个试一遍
    const maybe = MAYBE.test(line);
    const fence = maybe ? FENCE.exec(line) : null;
    if (fence) {
      const mark = fence[1] ?? "```";
      const body: string[] = [];
      let open = true;
      for (i++; i < lines.length; i++) {
        if (closes(lines[i] ?? "", mark)) {
          i++;
          open = false;
          break;
        }
        body.push(lines[i] ?? "");
      }
      // 流式时还没闭合：末尾的换行只是这一行写完了，不多画一行空的（不然每换一行代码块都先长一下再缩回去）
      if (open && body.at(-1) === "") body.pop();
      blocks.push({ kind: "code", lang: (fence[2] ?? "").trim().split(/\s+/)[0] ?? "", code: body.join("\n") });
      continue;
    }
    const heading = maybe ? HEADING.exec(line) : null;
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
    if (maybe && HR.test(line)) {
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
    if (maybe && QUOTE.test(line)) {
      const quoted: string[] = [];
      for (let m = QUOTE.exec(line); m; m = QUOTE.exec(lines[++i] ?? "")) quoted.push(m[1] ?? "");
      const inner = quoted.join("\n");
      blocks.push({
        kind: "quote",
        blocks:
          depth >= MAX_DEPTH
            ? [{ kind: "paragraph", inlines: [{ kind: "text", text: inner }] }]
            : parseMarkdown(inner, depth + 1),
      });
      continue;
    }
    const ordered = maybe ? OL.exec(line) : null;
    if (ordered || (maybe && UL.test(line))) {
      const re = ordered ? OL : UL;
      const items: Inline[][] = [];
      const nested: (Block[] | undefined)[] = [];
      // 比这一级至少多缩 2 格的算这一项里面的：普通字是续行，再起一个列表、代码块就是子块（两级要点是 agent 最常用的写法）
      const inside = indentOf(line) + 2;
      const deeper = (k: number) =>
        k < lines.length && (lines[k] ?? "").trim() !== "" && indentOf(lines[k] ?? "") >= inside;
      for (let m = re.exec(line); m && indentOf(lines[i] ?? "") < inside; m = re.exec(lines[i] ?? "")) {
        const parts = [(ordered ? m[2] : m[1]) ?? ""];
        for (i++; deeper(i) && !startsBlock([(lines[i] ?? "").trimStart()], 0); i++)
          parts.push((lines[i] ?? "").trim());
        items.push(parseInlines(parts.join("\n")));
        if (!deeper(i)) {
          nested.push(undefined);
          continue;
        }
        const cut = indentOf(lines[i] ?? "");
        const child: string[] = [];
        for (; deeper(i); i++) child.push((lines[i] ?? "").slice(Math.min(cut, indentOf(lines[i] ?? ""))));
        const src = child.join("\n");
        nested.push(
          depth >= MAX_DEPTH
            ? [{ kind: "paragraph", inlines: [{ kind: "text", text: src }] }]
            : parseMarkdown(src, depth + 1),
        );
      }
      const start = ordered ? Math.max(1, Number.parseInt(ordered[1] ?? "1", 10) || 1) : 1;
      blocks.push({
        kind: "list",
        ordered: !!ordered,
        start,
        items,
        ...(nested.some(Boolean) ? { nested } : {}),
      });
      continue;
    }
    const para = [line];
    for (i++; i < lines.length && (lines[i] ?? "").trim() !== "" && !startsBlock(lines, i); i++)
      para.push(lines[i] ?? "");
    blocks.push({ kind: "paragraph", inlines: parseInlines(para.join("\n")) });
  }
  return blocks;
}

/** 还在长的最后一块最近一次的结果（几个对话同时在流也只是少命中几次，结果不会错） */
let last: { src: string; out: Block[] } | undefined;

/**
 * 还在长的最后一块：每来一小段都不一样，直接解析（拿它当缓存的键只会白算一遍哈希、白占一格）。
 * 记住最后一次的结果，这块定下来时多半用得上。
 * 试过「最后一行只接了普通字就把上次结果接长」的快路：agent 正文的标记很密，多数时候断不定，
 * 判断的开销比省下的还多（100 轮压测 0.86 → 0.99 µs），所以不做。
 */
export function parseTail(src: string): Block[] {
  if (last?.src === src) return last.out;
  const out = parseMarkdown(src);
  last = { src, out };
  return out;
}

const recent = new Map<string, Block[]>();

/**
 * 定下来的一块：和上一次的 tail 只差末尾的空白（流式时块就是这么定下来的）就直接用那次的结果；
 * 否则查最近 64 块（重开面板、往上翻时同一块再画一次）。
 */
export function parseBlock(src: string): Block[] {
  const t = last;
  if (t?.src.startsWith(src) && t.src.slice(src.length).trim() === "") return t.out;
  const hit = recent.get(src);
  if (hit) return hit;
  const out = parseMarkdown(src);
  recent.set(src, out);
  if (recent.size > 64) recent.delete(recent.keys().next().value ?? "");
  return out;
}
