import { arr, int, lit, type Out, obj, opt, type Shape, str } from "./shape.ts";

/**
 * 对话附件与 @ 引用（adr-033）：主人一句话带的图片、文件、粘贴的大段文字、文件夹，和文字里 `@相对路径` 引用的项目文件。
 * 界面、服务、存盘读回都过这里的检查；排序、认 @、判断长文字也在这里，两头算法一致。
 */

export const ATTACHMENT_KINDS = ["image", "file", "text", "folder"] as const;
export type AttachmentKind = (typeof ATTACHMENT_KINDS)[number];

/** 一句话最多带几个附件、几处引用；一个文件最多多大 */
export const MAX_ATTACHMENTS = 10;
export const MAX_REFS = 20;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** 粘贴超过这么多行或字，折成一张「粘贴的文字」卡（product.md 第 149 条） */
export const LONG_PASTE_LINES = 20;
export const LONG_PASTE_CHARS = 2000;
/** @ 列表一次最多回几条 */
export const MAX_FILE_HITS = 50;

/** 附件夹里的文件名：内容哈希 + 扩展名，不许有别的字符（挡住 ../ 这类） */
export const STORED_NAME = /^[0-9a-f]{16,64}\.[a-z0-9]{1,8}$/;

const storedName: Shape<string> = (v) =>
  typeof v === "string" && STORED_NAME.test(v) ? v : undefined;
/** 只记路径的：服务那台电脑上的绝对路径（macOS / Linux 以 / 开头） */
const absPath: Shape<string> = (v) =>
  typeof v === "string" &&
  v.startsWith("/") &&
  v.length <= 4096 &&
  !v.includes("\0")
    ? v
    : undefined;
/** @ 引用：相对工作目录、不往上跑 */
const relPath: Shape<string> = (v) =>
  typeof v === "string" && isRelPath(v) ? v : undefined;

export function isRelPath(p: string): boolean {
  if (
    !p ||
    p.length > 1024 ||
    p.startsWith("/") ||
    p.includes("\0") ||
    p.includes("\\")
  )
    return false;
  return p
    .split("/")
    .every(
      (seg, i, all) =>
        seg !== ".." && seg !== "." && (seg !== "" || i === all.length - 1),
    );
}

const attachmentShape = obj({
  kind: lit(ATTACHMENT_KINDS),
  name: str(255),
  stored: opt(storedName),
  path: opt(absPath),
  mime: opt(str(120)),
  size: opt(int),
  lines: opt(int),
});
export type Attachment = Out<typeof attachmentShape>;

/** 一个附件：传上来的要有 stored，文件夹要有 path，二者只能有其一 */
export const readAttachment: Shape<Attachment> = (v) => {
  const a = attachmentShape(v);
  if (!a?.name.trim()) return undefined;
  if (a.kind === "folder" ? !a.path || a.stored : !a.stored || a.path)
    return undefined;
  if (a.size !== undefined && (a.size < 0 || a.size > MAX_FILE_BYTES))
    return undefined;
  return a;
};
export const readAttachments = (v: unknown): Attachment[] | undefined =>
  arr(readAttachment, MAX_ATTACHMENTS)(v);

const yes: Shape<true> = (v) => (v === true ? true : undefined);
const fileRefShape = obj({ path: relPath, dir: opt(yes) });
export type FileRef = Out<typeof fileRefShape>;
export const readFileRef = fileRefShape;
export const readFileRefs = (v: unknown): FileRef[] | undefined =>
  arr(fileRefShape, MAX_REFS)(v);

/** @ 列表的一条：dir 是文件夹 */
export interface FileHit {
  path: string;
  dir?: true;
}
export const readFileHits = (v: unknown): FileHit[] =>
  arr(fileRefShape, MAX_FILE_HITS)(v) ?? [];

/**
 * 中文标点（中文里常不空格直接接着写，引用到这儿为止）：CJK 标点 U+3000–303F、全角标点。
 * 写成转义：代码里不放中文字（多语言检查）
 */
export const CJK_PUNCT =
  "\\u3000-\\u303F\\uFF01-\\uFF0F\\uFF1A-\\uFF20\\uFF3B-\\uFF40\\uFF5B-\\uFF65";

/**
 * 引用到哪儿为止：空白、@、中文标点。路径里本身有这些字的（`docs/My Notes.md`、`packages/@scope/x.ts`、
 * 带全角括号的文件名）写成带引号的 `@"路径"`，引号里到下一个引号为止
 */
export const REF_PATTERN = new RegExp(
  `(^|\\s)@(?:"([^"\\n]+)"|([^\\s@"${CJK_PUNCT}]+))`,
  "g",
);
const TRAILING = /[,;:!?)"'.]+$/;
const PLAIN_PATH = new RegExp(`^[^\\s@"${CJK_PUNCT}]+$`);

/** 一个路径写进文字里的样子：普通的是 @路径，带空格、@、中文标点的加引号（路径里有引号的没法写，照普通的写） */
export function refToken(path: string): string {
  return PLAIN_PATH.test(path) || path.includes('"')
    ? `@${path}`
    : `@"${path}"`;
}

/**
 * 文字里的 @ 引用：前面是开头或空白，@ 后面一直到空白或中文标点（尾巴上的英文标点不算路径），或者一对引号里的整段。
 * at、end 是这个引用在文字里从哪到哪（含 @ 和引号）
 */
export function findRefs(
  text: string,
): { at: number; path: string; end: number }[] {
  const out: { at: number; path: string; end: number }[] = [];
  for (const m of text.matchAll(REF_PATTERN)) {
    const quoted = m[2] !== undefined;
    const path = quoted ? (m[2] ?? "") : (m[3] ?? "").replace(TRAILING, "");
    if (!path || !isRelPath(path.replace(/\/$/, "") || ".")) continue;
    const at = (m.index ?? 0) + (m[1]?.length ?? 0);
    out.push({ at, path, end: at + 1 + path.length + (quoted ? 2 : 0) });
  }
  return out;
}

/** 粘贴的文字要不要折成卡 */
export function isLongPaste(text: string): boolean {
  return (
    text.length > LONG_PASTE_CHARS || text.split("\n").length > LONG_PASTE_LINES
  );
}

/** 按文件头认图片类型：png、jpeg、gif、webp；认不出回 undefined */
export function imageMime(head: Uint8Array): string | undefined {
  const at = (i: number) => head[i] ?? -1;
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47)
    return "image/png";
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg";
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38)
    return "image/gif";
  const tag = (i: number) =>
    String.fromCharCode(at(i), at(i + 1), at(i + 2), at(i + 3));
  if (tag(0) === "RIFF" && tag(8) === "WEBP") return "image/webp";
  return undefined;
}

/**
 * @ 列表的排序（adr-033 §6）：路径前缀 > 文件名开头 > 文件名包含 > 路径包含 > 字母按顺序出现；
 * 同分时浅的在前、再按路径。q 以 / 结尾时只列那个文件夹直接下面的东西，文件夹在前。
 */
export function rankPaths(
  q: string,
  all: readonly FileHit[],
  limit = MAX_FILE_HITS,
): FileHit[] {
  const lq = q.toLowerCase();
  const depth = (p: string) => p.replace(/\/$/, "").split("/").length;
  if (lq.endsWith("/")) {
    return all
      .filter((x) => {
        const p = x.path.toLowerCase();
        if (!p.startsWith(lq) || p === lq) return false;
        return !p.slice(lq.length).replace(/\/$/, "").includes("/");
      })
      .sort(
        (a, b) =>
          Number(Boolean(b.dir)) - Number(Boolean(a.dir)) ||
          a.path.localeCompare(b.path),
      )
      .slice(0, limit);
  }
  const seg = lq.split("/").pop() ?? "";
  const scored: { hit: FileHit; s: number }[] = [];
  for (const hit of all) {
    const p = hit.path.toLowerCase();
    const name = p.replace(/\/$/, "").split("/").pop() ?? "";
    let s = 0;
    if (p.startsWith(lq)) s = 100;
    else if (seg && name.startsWith(seg)) s = 80;
    else if (seg && name.includes(seg)) s = 60;
    else if (p.includes(lq)) s = 40;
    else if (inOrder(lq, p)) s = 10;
    if (s) scored.push({ hit, s: s - depth(hit.path) * 0.5 });
  }
  scored.sort((a, b) => b.s - a.s || a.hit.path.localeCompare(b.hit.path));
  return scored.slice(0, limit).map((x) => x.hit);
}

function inOrder(q: string, s: string): boolean {
  let i = 0;
  for (const c of s) if (c === q[i]) i++;
  return q.length > 0 && i === q.length;
}

/** 从一串文件路径推出文件夹（每个文件的各级上级），文件夹以 / 结尾 */
export function withFolders(files: readonly string[]): FileHit[] {
  const dirs = new Set<string>();
  for (const f of files) {
    const parts = f.split("/");
    for (let i = 1; i < parts.length; i++)
      dirs.add(`${parts.slice(0, i).join("/")}/`);
  }
  return [
    ...[...dirs].map((path) => ({ path, dir: true as const })),
    ...files.map((path) => ({ path })),
  ];
}

const TEXT_EXT =
  /\.(txt|md|markdown|json|jsonl|ya?ml|toml|ini|csv|tsv|log|xml|html?|css|scss|less|[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sh|zsh|bash|sql|lua|vue|svelte|diff|patch)$/i;

/** 按类型和扩展名看是不是文字文件：交给 agent 时内嵌全文，界面里点开直接看 */
export function isTextual(f: {
  mime?: string | undefined;
  name: string;
}): boolean {
  return (
    Boolean(f.mime?.startsWith("text/")) ||
    f.mime === "application/json" ||
    TEXT_EXT.test(f.name)
  );
}
