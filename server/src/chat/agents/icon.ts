import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * agent 的图标（adr-019 §3）：从主人装的那个 app 里读 macOS 菜单栏用的单色模板图，不放进仓库。
 * 有的 app 把图打在 app.asar 里：asar 的目录表是文件头里的一段 JSON，按偏移读出来就行。
 */

/** 图标在哪个 app 的哪里：file 是 app 里的相对路径；asarEntry 给了就说明 file 是个 asar，图在它里面 */
export interface AgentIcon {
  app: string;
  file: string;
  asarEntry?: string;
}

const MAX_BYTES = 64 * 1024;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * 从 asar 里取一个文件（不解压）；格式不对、太大、找不到都回 undefined。
 * Electron 的 fs 把 .asar 当目录，打开它会失败：读的这一下关掉 asar 支持（同步读完马上恢复）。
 * 单测在 Node 里跑没有这层，量到 2026-12-07 自查截图里 Antigravity 图标退回了通用图标。
 */
export function readAsarEntry(
  asar: string,
  entry: string,
  max = MAX_BYTES,
): Buffer | undefined {
  const proc = process as { noAsar?: boolean };
  const noAsar = proc.noAsar;
  proc.noAsar = true;
  let fd: number | undefined;
  try {
    fd = fs.openSync(asar, "r");
    const head = Buffer.alloc(16);
    if (fs.readSync(fd, head, 0, 16, 0) !== 16) return undefined;
    const pickle = head.readUInt32LE(4);
    const jsonLen = head.readUInt32LE(12);
    if (jsonLen > 64 * 1024 * 1024) return undefined;
    const json = Buffer.alloc(jsonLen);
    if (fs.readSync(fd, json, 0, jsonLen, 16) !== jsonLen) return undefined;
    let node: unknown = JSON.parse(json.toString("utf8"));
    for (const part of entry.split("/")) {
      node = isRec(node) && isRec(node.files) ? node.files[part] : undefined;
    }
    if (!isRec(node) || typeof node.size !== "number") return undefined;
    const offset = Number(node.offset);
    if (!Number.isSafeInteger(offset) || node.size > max) return undefined;
    const out = Buffer.alloc(node.size);
    const n = fs.readSync(fd, out, 0, node.size, 8 + pickle + offset);
    return n === node.size ? out : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    proc.noAsar = noAsar;
  }
}

/** 读成 data: 地址；只认 PNG、不超过 64 KB */
export function readIcon(
  icon: AgentIcon,
  roots: readonly string[] = [
    "/Applications",
    path.join(os.homedir(), "Applications"),
  ],
): string | undefined {
  for (const root of roots) {
    const file = path.join(root, icon.app, icon.file);
    let data: Buffer | undefined;
    if (icon.asarEntry) data = readAsarEntry(file, icon.asarEntry);
    else {
      try {
        data =
          fs.statSync(file).size <= MAX_BYTES
            ? fs.readFileSync(file)
            : undefined;
      } catch {
        data = undefined;
      }
    }
    if (data?.subarray(0, 8).equals(PNG))
      return `data:image/png;base64,${data.toString("base64")}`;
  }
  return undefined;
}
