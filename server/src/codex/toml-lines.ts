/**
 * 按行改 TOML（product.md 第 92 条）：只认得出、改得了几种简单的值（单行字符串、布尔、数字），
 * 改哪几行就只动那几行，别的行一个字节都不碰（注释、空行、键的写法、换行符都留着）。
 * 不引 TOML 库：库读进来再写出去会把整份文件重排一遍（adr-002 不加依赖）。
 */

export type Scalar = string | boolean | number;
/** 认得出是个值，但不是这里改得了的写法（多行字符串、数组、内联表、日期……） */
export const COMPLEX = Symbol("complex");
export type Value = Scalar | typeof COMPLEX;

interface Header {
  kind: "header";
  /** 表的路径；`[[…]]` 数组表是 undefined（谁都不匹配） */
  path: string[] | undefined;
  line: number;
}
interface Entry {
  kind: "entry";
  /** 所在的表；顶层是 [] */
  table: string[] | undefined;
  key: string[];
  /** 键在原文里的写法（改值时原样留着） */
  keyText: string;
  indent: string;
  start: number;
  end: number;
  value: Value;
  comment: string;
}
type Item = Header | Entry;

export interface TomlDoc {
  /** 按 \n 拆开；\r 留在行尾，写回去一字不差 */
  lines: string[];
  crlf: boolean;
}

export function parseDoc(text: string): TomlDoc {
  return { lines: text.split("\n"), crlf: text.includes("\r\n") };
}

export function renderDoc(doc: TomlDoc): string {
  return doc.lines.join("\n");
}

const BARE = /^[A-Za-z0-9_-]+$/;
const ESC: Record<string, string> = {
  b: "\b",
  t: "\t",
  n: "\n",
  f: "\f",
  r: "\r",
  '"': '"',
  "\\": "\\",
};

/** 从 i 读一个单行的基本字符串（i 指着开头的引号）；读不了回 undefined */
function basicString(
  s: string,
  i: number,
): { v: string; end: number } | undefined {
  let out = "";
  for (let j = i + 1; j < s.length; j++) {
    const c = s[j] as string;
    if (c === '"') return { v: out, end: j + 1 };
    if (c !== "\\") {
      out += c;
      continue;
    }
    const n = s[j + 1] ?? "";
    if (ESC[n] !== undefined) {
      out += ESC[n];
      j++;
    } else if (n === "u" || n === "U") {
      const len = n === "u" ? 4 : 8;
      const hex = s.slice(j + 2, j + 2 + len);
      if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== len) return undefined;
      out += String.fromCodePoint(Number.parseInt(hex, 16));
      j += 1 + len;
    } else return undefined;
  }
  return undefined;
}

function literalString(
  s: string,
  i: number,
): { v: string; end: number } | undefined {
  const close = s.indexOf("'", i + 1);
  return close < 0 ? undefined : { v: s.slice(i + 1, close), end: close + 1 };
}

const skipWs = (s: string, i: number): number => {
  while (s[i] === " " || s[i] === "\t") i++;
  return i;
};

/** 读点分的键（`a."b.c".d`），回键和读到哪 */
export function readKey(
  s: string,
  i: number,
): { key: string[]; end: number } | undefined {
  const key: string[] = [];
  for (;;) {
    i = skipWs(s, i);
    const c = s[i];
    let part: { v: string; end: number } | undefined;
    if (c === '"') part = basicString(s, i);
    else if (c === "'") part = literalString(s, i);
    else {
      const m = /^[A-Za-z0-9_-]+/.exec(s.slice(i));
      part = m ? { v: m[0], end: i + m[0].length } : undefined;
    }
    if (!part) return undefined;
    key.push(part.v);
    i = skipWs(s, part.end);
    if (s[i] !== ".") return { key, end: i };
    i++;
  }
}

/** 行尾：只剩空白或注释才算干净；回注释（含 #），不干净回 undefined */
function tail(s: string, i: number): string | undefined {
  i = skipWs(s, i);
  if (i >= s.length) return "";
  return s[i] === "#" ? s.slice(i) : undefined;
}

/**
 * 从第 line 行的 col 读一个值，可能跨行（多行字符串、数组、内联表）。
 * 回值、在哪一行结束、行尾注释。认不出的写法也回 COMPLEX：知道这个键在，就不会再重复加一行。
 */
function readValue(
  lines: string[],
  line: number,
  col: number,
): { value: Value; end: number; comment: string } {
  const complex = (end: number) =>
    ({ value: COMPLEX, end, comment: "" }) as const;
  const s = strip(lines[line] ?? "");
  const i = skipWs(s, col);
  const c = s[i];
  if (s.startsWith('"""', i) || s.startsWith("'''", i)) {
    const q = s.slice(i, i + 3);
    for (let l = line, from = i + 3; l < lines.length; l++, from = 0)
      if (findClose(strip(lines[l] ?? ""), from, q) >= 0) return complex(l);
    return complex(lines.length - 1);
  }
  if (c === '"' || c === "'") {
    const got = c === '"' ? basicString(s, i) : literalString(s, i);
    const comment = got ? tail(s, got.end) : undefined;
    return got && comment !== undefined
      ? { value: got.v, end: line, comment }
      : complex(line);
  }
  if (c === "[" || c === "{")
    return complex(bracketEnd(lines, line, i) ?? line);
  const m = /^[^\s#]+/.exec(s.slice(i));
  if (!m) return complex(line);
  const raw = m[0];
  const comment = tail(s, i + raw.length) ?? "";
  if (raw === "true" || raw === "false")
    return { value: raw === "true", end: line, comment };
  if (/^[+-]?(\d[\d_]*)(\.\d[\d_]*)?([eE][+-]?\d+)?$/.test(raw))
    return { value: Number(raw.replaceAll("_", "")), end: line, comment };
  return complex(line);
}

const strip = (line: string): string =>
  line.endsWith("\r") ? line.slice(0, -1) : line;

/** 多行字符串的收尾引号（基本字符串里 \" 不算） */
function findClose(s: string, from: number, q: string): number {
  for (let j = from; j <= s.length - 3; j++) {
    if (q === '"""' && s[j] === "\\") {
      j++;
      continue;
    }
    if (s.startsWith(q, j)) return j;
  }
  return -1;
}

/** 数组、内联表在哪一行收口：数括号，跳过字符串和注释 */
function bracketEnd(
  lines: string[],
  line: number,
  col: number,
): number | undefined {
  let depth = 0;
  let l = line;
  let j = col;
  while (l < lines.length) {
    const s = strip(lines[l] ?? "");
    let jumped = false;
    for (; j < s.length; j++) {
      const c = s[j];
      if (c === "#") break;
      // 数组里的多行字符串：跨行找到它的收尾，中间那些像「键 = 值」「[表头]」的行都是字符串的内容
      if (s.startsWith('"""', j) || s.startsWith("'''", j)) {
        const q = s.slice(j, j + 3);
        let at = l;
        let close = -1;
        for (let from = j + 3; at < lines.length; at++, from = 0) {
          close = findClose(strip(lines[at] ?? ""), from, q);
          if (close >= 0) break;
        }
        if (close < 0) return lines.length - 1;
        l = at;
        j = close + 3;
        jumped = true;
        break;
      }
      if (c === '"' || c === "'") {
        const got = c === '"' ? basicString(s, j) : literalString(s, j);
        // 数不清了（字符串没收口）：到文件末尾都算这个值。宁可整段锁住，也不把后面的行当成普通行往里改
        if (!got) return lines.length - 1;
        j = got.end - 1;
      } else if (c === "[" || c === "{") depth++;
      else if (c === "]" || c === "}") {
        depth--;
        if (depth === 0) return l;
      }
    }
    if (jumped) continue;
    l++;
    j = 0;
  }
  return undefined;
}

/** 整份文件读成表头和键值；认不出的行跳过（当它不存在，也不去改它） */
export function scan(doc: TomlDoc): Item[] {
  const items: Item[] = [];
  let table: string[] | undefined = [];
  for (let l = 0; l < doc.lines.length; l++) {
    const s = strip(doc.lines[l] ?? "");
    const i = skipWs(s, 0);
    if (i >= s.length || s[i] === "#") continue;
    if (s[i] === "[") {
      const array = s[i + 1] === "[";
      const k = readKey(s, i + (array ? 2 : 1));
      const close = array ? "]]" : "]";
      const ok =
        k &&
        s.startsWith(close, k.end) &&
        tail(s, k.end + close.length) !== undefined;
      table = ok && !array ? k.key : undefined;
      items.push({ kind: "header", path: table, line: l });
      continue;
    }
    const k = readKey(s, i);
    if (!k || s[k.end] !== "=") continue;
    const v = readValue(doc.lines, l, k.end + 1);
    items.push({
      kind: "entry",
      table,
      key: k.key,
      keyText: s.slice(i, k.end).trimEnd(),
      indent: s.slice(0, i),
      start: l,
      end: v.end,
      value: v.value,
      comment: v.comment,
    });
    l = v.end;
  }
  return items;
}

const same = (
  a: readonly string[] | undefined,
  b: readonly string[],
): boolean =>
  a !== undefined && a.length === b.length && a.every((x, i) => x === b[i]);

function findEntry(
  items: Item[],
  table: string[],
  key: string,
): Entry | undefined {
  for (const it of items)
    if (it.kind === "entry" && same(it.table, table) && same(it.key, [key]))
      return it;
  return undefined;
}

export function getValue(
  doc: TomlDoc,
  table: string[],
  key: string,
): Value | undefined {
  return findEntry(scan(doc), table, key)?.value;
}

/** 写成 TOML：字符串一律用基本字符串，控制字符转义 */
export function formatValue(v: Scalar): string {
  if (typeof v === "boolean") return String(v);
  if (typeof v === "number") return String(v);
  let out = '"';
  for (const ch of v) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '"' || ch === "\\") out += `\\${ch}`;
    else if (ch === "\n") out += "\\n";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\r") out += "\\r";
    else if (code < 0x20 || code === 0x7f)
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return `${out}"`;
}

export const formatKey = (key: string): string =>
  BARE.test(key) ? key : formatValue(key);

/** 这个值改不了（不是简单写法）：调用方决定怎么报 */
export class ComplexValueError extends Error {
  readonly key: string;
  constructor(key: string) {
    super(`complex value: ${key}`);
    this.key = key;
  }
}

/**
 * 改一个键：value 为 null 是删掉。表里没有就加在这张表最后一个键后面；表不存在就在文件末尾新开。
 * 值没变不动文件。回有没有改。
 */
export function setValue(
  doc: TomlDoc,
  table: string[],
  key: string,
  value: Scalar | null,
): boolean {
  const items = scan(doc);
  const nl = doc.crlf ? "\r" : "";
  const hit = findEntry(items, table, key);
  if (hit) {
    if (hit.value === COMPLEX) throw new ComplexValueError(key);
    if (value === hit.value) return false;
    const repl =
      value === null
        ? []
        : [
            `${hit.indent}${hit.keyText} = ${formatValue(value)}${hit.comment ? ` ${hit.comment}` : ""}${nl}`,
          ];
    doc.lines.splice(hit.start, hit.end - hit.start + 1, ...repl);
    return true;
  }
  if (value === null) return false;
  const line = `${formatKey(key)} = ${formatValue(value)}${nl}`;
  const at = insertAt(items, table);
  if (at !== undefined) {
    doc.lines.splice(at, 0, line);
    return true;
  }
  // 这张表其实已经有了，只是不是用 [表头] 写的（点分键、内联表、数组表）：TOML 不许同一张表再用 [表头] 定义一次，
  // 在末尾新开一张就把整份配置写成了非法的，codex 起不来。这种写法这里改不了，让调用方照「这项改不了」报
  if (definedOtherwise(items, doc, table))
    throw new ComplexValueError([...table, key].join("."));
  // 表还没有：在末尾新开一张，和前面隔一个空行
  const last = doc.lines.length - 1;
  if (doc.lines[last] === "") doc.lines.pop();
  if (doc.lines.length > 0 && strip(doc.lines.at(-1) ?? "") !== "")
    doc.lines.push(nl);
  doc.lines.push(`[${table.map(formatKey).join(".")}]${nl}`, line, "");
  return true;
}

/** 目标表有没有被别的写法定义过：上层表里的点分键（x.name = …、model_providers.x.name = …）、内联表（x = { … }）、数组表（[[…]]） */
function definedOtherwise(
  items: Item[],
  doc: TomlDoc,
  table: string[],
): boolean {
  if (table.length === 0) return false;
  const prefix = (a: readonly string[], b: readonly string[]) =>
    a.length <= b.length && a.every((x, i) => x === b[i]);
  for (const it of items) {
    if (it.kind !== "entry" || it.table === undefined) continue;
    // 只看写在目标表上层的键
    if (it.table.length >= table.length || !prefix(it.table, table)) continue;
    const full = [...it.table, ...it.key];
    if (prefix(full, table) || prefix(table, full)) return true;
  }
  const name = table.map(formatKey).join(".");
  return doc.lines.some((raw) => {
    const s = raw.trim();
    if (!s.startsWith("[[")) return false;
    const inner = s.slice(2, s.indexOf("]]") < 0 ? undefined : s.indexOf("]]"));
    const path = inner.replace(/\s+/g, "");
    return (
      path === name ||
      path.startsWith(`${name}.`) ||
      name.startsWith(`${path}.`)
    );
  });
}

/** 表里该插在哪一行；表不存在回 undefined（顶层总是存在） */
function insertAt(items: Item[], table: string[]): number | undefined {
  let inTable = table.length === 0;
  let at: number | undefined = inTable ? 0 : undefined;
  for (const it of items) {
    if (it.kind === "header") {
      if (inTable && table.length === 0) return at;
      inTable = same(it.path, table);
      if (inTable) at = it.line + 1;
      continue;
    }
    if (inTable) at = it.end + 1;
  }
  return at;
}

/** prefix 下面一层的表名：`[model_providers.x]`、`[model_providers.x.auth]` 都算出 x */
export function childTables(doc: TomlDoc, prefix: string[]): string[] {
  const out: string[] = [];
  for (const it of scan(doc))
    if (
      it.kind === "header" &&
      it.path &&
      it.path.length > prefix.length &&
      same(it.path.slice(0, prefix.length), prefix)
    ) {
      const name = it.path[prefix.length] as string;
      if (!out.includes(name)) out.push(name);
    }
  return out;
}

export function hasTable(doc: TomlDoc, path: string[]): boolean {
  return scan(doc).some((it) => it.kind === "header" && same(it.path, path));
}

/** 删掉 prefix 开头的每一张表（表头到下一个表头之前） */
export function removeTables(doc: TomlDoc, prefix: string[]): boolean {
  const heads = scan(doc).filter((it): it is Header => it.kind === "header");
  const cut: [number, number][] = [];
  const going = (h: Header | undefined): boolean =>
    h?.path !== undefined &&
    h.path.length >= prefix.length &&
    same(h.path.slice(0, prefix.length), prefix);
  heads.forEach((h, i) => {
    if (!going(h)) return;
    const next = heads[i + 1];
    // 下一张表也要删：贴在它表头上方的注释是它的，跟着一起删（留着的话会挂到再下一张不相干的表头上）；
    // 下一张表留着：那几行注释归它，不动
    cut.push([
      h.line,
      going(next) ? (next?.line ?? 0) : tableEnd(doc, next?.line),
    ]);
  });
  for (const [from, to] of cut.reverse()) doc.lines.splice(from, to - from);
  if (cut.length > 0 && doc.lines.length === 0) doc.lines.push("");
  return cut.length > 0;
}

/**
 * 一张表切到哪一行为止（不含）：到下一个表头，但紧贴在下一个表头上方的那几行注释归下一张表，不跟着删。
 * 主人习惯在表头上方写说明（「# main provider, do not touch」）
 */
function tableEnd(doc: TomlDoc, nextHead: number | undefined): number {
  if (nextHead === undefined) return doc.lines.length;
  let end = nextHead;
  while (
    end > 0 &&
    strip(doc.lines[end - 1] ?? "")
      .trimStart()
      .startsWith("#")
  )
    end--;
  return end;
}
