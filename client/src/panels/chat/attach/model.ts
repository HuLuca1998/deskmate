import {
  type Attachment,
  CJK_PUNCT,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  refToken,
} from "../../../../../server/src/contract/chat/attachments.ts";

/**
 * 输入框里附件的纯逻辑（adr-033）：一张卡从选中到传完的几种状态、该当成什么传、图片缩到多大、草稿里怎么存。
 * 不碰 DOM，测试直接跑。
 */

/** 输入框里的一张卡：ready 才发得出去；error 的发送时不带，卡上写原因（词条的键） */
export type Pending = {
  key: string;
  name: string;
  /** 本地预览：图片在传的时候先用本机的 blob 地址画 */
  preview?: string;
} & (
  | { state: "uploading"; kind: "image" | "file" | "text"; size: number; lines?: number }
  | { state: "ready"; file: Attachment }
  | { state: "error"; kind: Attachment["kind"]; error: string }
);

/** 长边超过这么多像素的图片，先在浏览器里缩小再传（模型那边也会缩，传原图只是白占流量） */
export const MAX_IMAGE_EDGE = 2000;
/** 浏览器自己画得出来、也值得缩的图片类型 */
const SHRINKABLE = new Set(["image/png", "image/jpeg", "image/webp"]);
const IMAGES = new Set([...SHRINKABLE, "image/gif"]);

/** 一个选中的文件该当成什么传；传不了的回词条的键 */
export function classify(file: { type: string; size: number }): { kind: "image" | "file" } | { error: string } {
  if (file.size > MAX_FILE_BYTES) return { error: "chat:attach.tooBig" };
  if (file.size === 0) return { error: "chat:attach.empty" };
  return { kind: IMAGES.has(file.type) ? "image" : "file" };
}

/** 缩到多大：长边不超过 max，不放大；不用缩回 undefined */
export function shrinkTo(
  width: number,
  height: number,
  type: string,
  max = MAX_IMAGE_EDGE,
): { width: number; height: number } | undefined {
  if (!SHRINKABLE.has(type) || width <= 0 || height <= 0) return undefined;
  const edge = Math.max(width, height);
  if (edge <= max) return undefined;
  const k = max / edge;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** 粘贴进来的图片常没有像样的名字（image.png）：按时间起一个，和截图的名字一个路数；prefix 是词条翻出来的「粘贴的图片」 */
export function pastedName(prefix: string, type: string, now: Date): string {
  const ext = type === "image/jpeg" ? "jpg" : (type.split("/")[1] ?? "png");
  const p = (n: number) => String(n).padStart(2, "0");
  return `${prefix} ${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}.${p(now.getMinutes())}.${p(now.getSeconds())}.${ext}`;
}

/** 文件卡上的类型小字：扩展名大写，最多 4 个字母 */
export function extLabel(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : "";
}

/** 还能加几个 */
export const room = (list: readonly Pending[]) => Math.max(0, MAX_ATTACHMENTS - list.length);

/** 发得出去的那些 */
export const readyFiles = (list: readonly Pending[]): Attachment[] =>
  list.flatMap((p) => (p.state === "ready" ? [p.file] : []));

export const isUploading = (list: readonly Pending[]) => list.some((p) => p.state === "uploading");

/** 已经在服务那边的附件变回输入框里的卡（草稿读回、放回输入框改、排队拿回） */
export function fromFiles(files: readonly Attachment[], seed = 0): Pending[] {
  return files.map((file, i) => ({
    key: `f${seed}-${i}-${file.stored ?? file.path}`,
    name: file.name,
    state: "ready",
    file,
  }));
}

/**
 * 把已经传好的几个并进输入框现有的卡里（放回输入框改、排着的拿回来、没发出去的放回）：
 * 已经在的不重复（按服务存的名字或路径认），正在传的、传坏的原样留着；front 是放在最前面。
 * 装不下的（超过一句话能带的上限）不并，over 是没并进去的个数，由调用方告诉主人
 */
export function mergeReady(
  list: readonly Pending[],
  files: readonly Attachment[],
  front: boolean,
  seed = 0,
): { list: Pending[]; over: number } {
  const idOf = (f: Attachment) => f.stored ?? f.path;
  const have = new Set(list.flatMap((p) => (p.state === "ready" ? [idOf(p.file)] : [])));
  const fresh: Attachment[] = [];
  for (const f of files) {
    if (have.has(idOf(f))) continue;
    have.add(idOf(f));
    fresh.push(f);
  }
  const fit = fresh.slice(0, room(list));
  const added = fromFiles(fit, seed);
  return { list: front ? [...added, ...list] : [...list, ...added], over: fresh.length - fit.length };
}

const MENTION = new RegExp(`(^|\\s)@([^\\s@${CJK_PUNCT}]*)$`);

/** 光标前正在打的 @：start 是 @ 的位置，q 是 @ 后面已经打的字；不在打 @ 回 undefined */
export function mentionAt(text: string, caret: number): { start: number; q: string } | undefined {
  const m = MENTION.exec(text.slice(0, caret));
  if (!m) return undefined;
  const q = m[2] ?? "";
  return { start: caret - q.length - 1, q };
}

/** 选中一个文件：把正在打的 @… 换成 @路径；文件后面补个空格接着写，文件夹不补，好接着往里选 */
export function insertMention(
  text: string,
  at: { start: number; q: string },
  path: string,
  dir: boolean,
): { text: string; caret: number } {
  const end = at.start + 1 + at.q.length;
  const rest = text.slice(end);
  const pad = dir || rest.startsWith(" ") ? "" : " ";
  // 路径里有空格、@、中文标点的写成带引号的：不然输入框里看着像引用了，发出去只认到第一个空格为止
  const token = `${refToken(path)}${pad}`;
  return { text: text.slice(0, at.start) + token + rest, caret: at.start + token.length + (pad || dir ? 0 : 1) };
}

/**
 * @ 列表上现在画着的结果是不是「上一个关键字」的：新关键字的结果回来之前列表先留着旧的（不闪），
 * 搜的字本身也比输入慢半拍。这时回车不能直接选——打得快的人会选到别的文件，不细看就发出去了。
 */
export function mentionResultsStale(typed: string, searched: string, placeholder: boolean): boolean {
  return placeholder || typed !== searched;
}
