/**
 * 轻量纯函数 Markdown 解析器（无第三方依赖、不生成 HTML）：
 * 支持标题、段落、围栏代码块（含流式未闭合）、有序/无序列表、引用、分割线、表格，
 * 以及行内粗体、斜体、删除线、行内代码、安全链接（只放行 http/https）。
 */

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  | { kind: "strike"; children: Inline[] }
  | { kind: "link"; text: string; href: string }
  | { kind: "break" };

export type TableAlign = "left" | "center" | "right";

export type Block =
  | { kind: "heading"; level: 1 | 2 | 3 | 4; inlines: Inline[] }
  | { kind: "paragraph"; inlines: Inline[] }
  | { kind: "code"; lang: string; code: string }
  | { kind: "list"; ordered: boolean; start: number; items: Inline[][] }
  | { kind: "blockquote"; blocks: Block[] }
  | { kind: "table"; headers: Inline[][]; aligns: TableAlign[]; rows: Inline[][][] }
  | { kind: "hr" };

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  return /^https?:\/\/[^\s<>"']+$/i.test(trimmed);
}

/** 拆行内元素：流式输出时遇到未闭合标记按纯文本回退，不做回溯正则 */
export function parseInlines(input: string, depth = 0): Inline[] {
  if (!input) return [];
  if (depth > 4) return [{ kind: "text", text: input }];
  const out: Inline[] = [];
  let buf = "";
  const flush = () => {
    if (buf) {
      out.push({ kind: "text", text: buf });
      buf = "";
    }
  };

  let i = 0;
  const len = input.length;
  while (i < len) {
    const ch = input[i];

    // 换行
    if (ch === "\n") {
      flush();
      out.push({ kind: "break" });
      i += 1;
      continue;
    }

    // 反斜杠转义
    if (ch === "\\" && i + 1 < len && /[\\`*_{}[\]()#+\-.!~|]/.test(input[i + 1] ?? "")) {
      buf += input[i + 1];
      i += 2;
      continue;
    }

    // 行内代码 `...`
    if (ch === "`") {
      let ticks = 1;
      while (input[i + ticks] === "`") ticks += 1;
      const delim = "`".repeat(ticks);
      const end = input.indexOf(delim, i + ticks);
      if (end !== -1) {
        flush();
        let inner = input.slice(i + ticks, end);
        if (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && inner.trim().length > 0) {
          inner = inner.slice(1, -1);
        }
        out.push({ kind: "code", text: inner });
        i = end + ticks;
        continue;
      }
    }

    // 链接 [text](url)
    if (ch === "[") {
      const closeBracket = input.indexOf("]", i + 1);
      if (closeBracket !== -1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen !== -1) {
          const label = input.slice(i + 1, closeBracket);
          const url = input.slice(closeBracket + 2, closeParen).trim();
          if (label && isSafeUrl(url)) {
            flush();
            out.push({ kind: "link", text: label, href: url });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // 粗体 **...** 或 __...__
    if ((ch === "*" && input[i + 1] === "*") || (ch === "_" && input[i + 1] === "_")) {
      const marker = ch + ch;
      const end = input.indexOf(marker, i + 2);
      if (end > i + 2) {
        flush();
        out.push({ kind: "strong", children: parseInlines(input.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    // 删除线 ~~...~~
    if (ch === "~" && input[i + 1] === "~") {
      const end = input.indexOf("~~", i + 2);
      if (end > i + 2) {
        flush();
        out.push({ kind: "strike", children: parseInlines(input.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    // 斜体 *...* 或 _..._（避免把标识符 foo_bar_baz 误当斜体）
    if (ch === "*" || (ch === "_" && (i === 0 || !/[A-Za-z0-9]/.test(input[i - 1] ?? "")))) {
      const end = input.indexOf(ch, i + 1);
      if (end > i + 1 && input[i + 1] !== " " && input[end - 1] !== " ") {
        const afterOk = ch === "*" || end + 1 >= len || !/[A-Za-z0-9]/.test(input[end + 1] ?? "");
        if (afterOk) {
          flush();
          out.push({ kind: "em", children: parseInlines(input.slice(i + 1, end), depth + 1) });
          i = end + 1;
          continue;
        }
      }
    }

    buf += ch;
    i += 1;
  }

  flush();
  return out;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((c) => c.trim());
}

function parseTableSeparator(line: string): TableAlign[] | undefined {
  if (!line.includes("|")) return undefined;
  const cells = splitTableRow(line);
  if (cells.length === 0) return undefined;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return undefined;
    if (cell.startsWith(":") && cell.endsWith(":")) aligns.push("center");
    else if (cell.endsWith(":")) aligns.push("right");
    else aligns.push("left");
  }
  return aligns;
}

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*)$/;
const HR_RE = /^ {0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const UL_RE = /^ {0,3}[-*+]\s+(.*)$/;
const OL_RE = /^ {0,3}(\d+)\.\s+(.*)$/;
const QUOTE_RE = /^ {0,3}>\s?(.*)$/;

function isBlockStart(lines: readonly string[], idx: number): boolean {
  const line = lines[idx] ?? "";
  if (FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line)) return true;
  if (UL_RE.test(line) || OL_RE.test(line) || QUOTE_RE.test(line)) return true;
  if (idx + 1 < lines.length && line.includes("|") && parseTableSeparator(lines[idx + 1] ?? "") !== undefined) {
    return true;
  }
  return false;
}

/** 块级解析：把整段正文转成结构化块表 */
export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    // 围栏代码块
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1] ?? "```";
      const fenceChar = marker[0] ?? "`";
      const lang = (fence[2] ?? "").trim().split(/\s+/)[0] ?? "";
      const body: string[] = [];
      i += 1;
      while (i < lines.length) {
        const cur = lines[i] ?? "";
        const trimmed = cur.trim();
        if (trimmed.length >= marker.length && [...trimmed].every((c) => c === fenceChar)) {
          i += 1;
          break;
        }
        body.push(cur);
        i += 1;
      }
      blocks.push({ kind: "code", lang, code: body.join("\n") });
      continue;
    }

    // 标题
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const rawLevel = (heading[1] ?? "#").length;
      const level = Math.min(rawLevel, 4) as 1 | 2 | 3 | 4;
      const text = (heading[2] ?? "").replace(/\s+#+\s*$/, "").trim();
      blocks.push({ kind: "heading", level, inlines: parseInlines(text) });
      i += 1;
      continue;
    }

    // 分割线
    if (HR_RE.test(line)) {
      blocks.push({ kind: "hr" });
      i += 1;
      continue;
    }

    // 表格
    if (i + 1 < lines.length && line.includes("|")) {
      const aligns = parseTableSeparator(lines[i + 1] ?? "");
      if (aligns) {
        const headers = splitTableRow(line).map((c) => parseInlines(c));
        const rows: Inline[][][] = [];
        i += 2;
        while (i < lines.length) {
          const rowLine = lines[i] ?? "";
          if (rowLine.trim() === "" || !rowLine.includes("|")) break;
          rows.push(splitTableRow(rowLine).map((c) => parseInlines(c)));
          i += 1;
        }
        blocks.push({ kind: "table", headers, aligns, rows });
        continue;
      }
    }

    // 引用块
    if (QUOTE_RE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length) {
        const m = QUOTE_RE.exec(lines[i] ?? "");
        if (!m) break;
        quoted.push(m[1] ?? "");
        i += 1;
      }
      blocks.push({ kind: "blockquote", blocks: parseMarkdown(quoted.join("\n")) });
      continue;
    }

    // 无序列表
    if (UL_RE.test(line)) {
      const items: Inline[][] = [];
      while (i < lines.length) {
        const m = UL_RE.exec(lines[i] ?? "");
        if (!m) break;
        const parts = [m[1] ?? ""];
        i += 1;
        while (
          i < lines.length &&
          /^ {2,}\S/.test(lines[i] ?? "") &&
          !UL_RE.test(lines[i] ?? "") &&
          !OL_RE.test(lines[i] ?? "")
        ) {
          parts.push((lines[i] ?? "").trim());
          i += 1;
        }
        items.push(parseInlines(parts.join("\n")));
      }
      blocks.push({ kind: "list", ordered: false, start: 1, items });
      continue;
    }

    // 有序列表
    const olStart = OL_RE.exec(line);
    if (olStart) {
      const start = Math.max(1, Number.parseInt(olStart[1] ?? "1", 10) || 1);
      const items: Inline[][] = [];
      while (i < lines.length) {
        const m = OL_RE.exec(lines[i] ?? "");
        if (!m) break;
        const parts = [m[2] ?? ""];
        i += 1;
        while (
          i < lines.length &&
          /^ {2,}\S/.test(lines[i] ?? "") &&
          !UL_RE.test(lines[i] ?? "") &&
          !OL_RE.test(lines[i] ?? "")
        ) {
          parts.push((lines[i] ?? "").trim());
          i += 1;
        }
        items.push(parseInlines(parts.join("\n")));
      }
      blocks.push({ kind: "list", ordered: true, start, items });
      continue;
    }

    // 段落
    const para: string[] = [line];
    i += 1;
    while (i < lines.length) {
      const next = lines[i] ?? "";
      if (next.trim() === "" || isBlockStart(lines, i)) break;
      para.push(next);
      i += 1;
    }
    blocks.push({ kind: "paragraph", inlines: parseInlines(para.join("\n")) });
  }

  return blocks;
}
