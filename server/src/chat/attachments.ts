import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import {
  type Attachment,
  type AttachmentKind,
  type FileRef,
  imageMime,
  isTextual,
  MAX_FILE_BYTES,
  STORED_NAME,
} from "../contract/chat/attachments.ts";

/**
 * 对话附件的存盘（adr-031 §2）：<根>/<对话 id>/<内容哈希>.<扩展名>，同一份内容只存一份。
 * 根不给（只放内存的自查、测试）时用系统临时目录下的一个新目录，进程退出不管它。
 */
export class AttachmentStore {
  private root: string | undefined;

  constructor(root: string | undefined) {
    this.root = root;
  }

  private dir(session: string): string {
    this.root ??= fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-attach-"));
    return path.join(this.root, session);
  }

  /** 存一份，回附件的描述。kind=image 时按文件头认，认不出就当文件 */
  save(
    session: string,
    name: string,
    kind: Exclude<AttachmentKind, "folder">,
    type: string | undefined,
    bytes: Buffer,
  ): Attachment {
    if (bytes.byteLength > MAX_FILE_BYTES) throw new ApiError(ERRORS.tooLarge);
    const image =
      kind === "image" ? imageMime(bytes.subarray(0, 16)) : undefined;
    const real: Attachment["kind"] = kind === "image" && !image ? "file" : kind;
    // 图片类型只认文件头验过的：说是图片、其实不是的，客户端报的类型也不留
    const declared = cleanType(type);
    const mime =
      image ??
      (kind === "text"
        ? "text/plain"
        : declared?.startsWith("image/")
          ? undefined
          : declared);
    const ext = extOf(name, mime);
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
    const stored = `${hash}.${ext}`;
    const dir = this.dir(session);
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, stored);
    if (!fs.existsSync(file)) {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, bytes);
      fs.renameSync(tmp, file);
    }
    const out: Attachment = {
      kind: real,
      name: name.slice(0, 255),
      stored,
      size: bytes.byteLength,
    };
    if (mime) out.mime = mime;
    if (real === "text") out.lines = bytes.toString("utf8").split("\n").length;
    return out;
  }

  /** 附件在磁盘上的位置；名字不合规矩或文件不在都当没有 */
  file(session: string, stored: string): string | undefined {
    if (!STORED_NAME.test(stored)) return undefined;
    const file = path.join(this.dir(session), stored);
    return fs.existsSync(file) ? file : undefined;
  }

  /** 删对话：整个附件夹删掉 */
  remove(session: string): void {
    if (this.root)
      fs.rmSync(this.dir(session), { recursive: true, force: true });
  }
}

const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "text/plain": "txt",
};

function cleanType(type: string | undefined): string | undefined {
  const t = type?.split(";")[0]?.trim().toLowerCase();
  return t &&
    /^[a-z]+\/[a-z0-9.+-]{1,100}$/.test(t) &&
    t !== "application/octet-stream"
    ? t
    : undefined;
}

function extOf(name: string, mime: string | undefined): string {
  const fromMime = mime ? MIME_EXT[mime] : undefined;
  if (fromMime) return fromMime;
  const ext = path.extname(name).slice(1).toLowerCase();
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : "bin";
}

/** 内嵌全文的文本文件上限（adr-031 §5） */
const EMBED_MAX = 256 * 1024;

export interface PromptCaps {
  image: boolean;
  embedded: boolean;
}

/** ACP 的内容块（session/prompt 里 text 之后的那些） */
export type ContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string; uri?: string }
  | {
      type: "resource_link";
      uri: string;
      name: string;
      mimeType?: string;
      size?: number;
    }
  | {
      type: "resource";
      resource: { uri: string; text: string; mimeType?: string };
    };

/**
 * 附件和 @ 引用转成内容块（adr-031 §5）。文字里接不住的（agent 不收内嵌）由 tail 接在主人的话后面。
 * 读不到的附件跳过（对话删了一半、手动删了文件），不让整句发不出去。
 */
export function promptBlocks(
  files: readonly Attachment[],
  refs: readonly FileRef[],
  where: { store: AttachmentStore; session: string; cwd: string },
  caps: PromptCaps,
): { blocks: ContentBlock[]; tail: string } {
  const blocks: ContentBlock[] = [];
  let tail = "";
  const link = (
    abs: string,
    name: string,
    extra?: { mimeType?: string; size?: number },
  ): ContentBlock => ({
    type: "resource_link",
    uri: pathToFileURL(abs).href,
    name,
    ...extra,
  });
  for (const f of files) {
    if (f.kind === "folder") {
      if (f.path) blocks.push(link(f.path, f.name));
      continue;
    }
    const abs = f.stored
      ? where.store.file(where.session, f.stored)
      : undefined;
    if (!abs) continue;
    const meta = {
      ...(f.mime ? { mimeType: f.mime } : {}),
      ...(f.size !== undefined ? { size: f.size } : {}),
    };
    if (f.kind === "image") {
      if (caps.image && f.mime)
        blocks.push({
          type: "image",
          data: fs.readFileSync(abs).toString("base64"),
          mimeType: f.mime,
        });
      blocks.push(link(abs, f.name, meta));
      continue;
    }
    const text =
      (f.kind === "text" || isTextual(f)) && (f.size ?? 0) <= EMBED_MAX
        ? readText(abs)
        : undefined;
    if (text !== undefined && caps.embedded) {
      blocks.push({
        type: "resource",
        resource: {
          uri: pathToFileURL(abs).href,
          text,
          mimeType: f.mime ?? "text/plain",
        },
      });
    } else if (text !== undefined && f.kind === "text") {
      tail += `\n\n${text}`;
    } else blocks.push(link(abs, f.name, meta));
  }
  for (const r of refs) {
    const abs = path.resolve(where.cwd, r.path);
    blocks.push(link(abs, r.path));
  }
  return { blocks, tail };
}

/** 读成文字；里面有 NUL 的当二进制，不内嵌 */
function readText(abs: string): string | undefined {
  try {
    const text = fs.readFileSync(abs, "utf8");
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}
