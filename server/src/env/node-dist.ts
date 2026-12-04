import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { type Fetch, nodeLts } from "./latest.ts";

/**
 * Deskmate 自己装的 node（adr-018 §4 `private-node`）：从 nodejs.org 下最新的 LTS，
 * 按官方 SHASUMS256.txt 校验，解到工具目录下的 node/。不要 Homebrew、不要密码。
 */

export const nodeArch = (arch: string): "arm64" | "x64" =>
  arch === "arm64" ? "arm64" : "x64";

export function tarballName(version: string, arch: string): string {
  return `node-${version}-darwin-${nodeArch(arch)}.tar.gz`;
}

/** 从 SHASUMS256.txt 里找某个文件的 sha256 */
export function shaFor(sums: string, file: string): string | undefined {
  for (const line of sums.split("\n")) {
    const m = /^([0-9a-f]{64})\s+(\S+)$/.exec(line.trim());
    if (m && m[2] === file) return m[1];
  }
  return undefined;
}

async function bytes(
  fetcher: Fetch,
  url: string,
  signal: AbortSignal,
): Promise<Buffer> {
  const res = await fetcher(url, { signal });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

function untar(file: string, dir: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/tar", ["-xzf", file, "-C", dir], { signal }, (err) =>
      err ? reject(err) : resolve(),
    );
  });
}

/** 装或更新：先解到旁边的临时目录，好了再换上，半路失败不留半截 */
export async function installPrivateNode(opts: {
  tools: string;
  arch: string;
  fetch: Fetch;
  log(line: string): void;
  signal: AbortSignal;
}): Promise<string> {
  const lts = await nodeLts(opts.fetch);
  if (!lts) throw new Error("nodejs.org: cannot read the release list");
  const file = tarballName(lts.version, opts.arch);
  const base = `https://nodejs.org/dist/${lts.version}`;
  opts.log(`download ${base}/${file}`);
  const [sums, tarball] = await Promise.all([
    bytes(opts.fetch, `${base}/SHASUMS256.txt`, opts.signal),
    bytes(opts.fetch, `${base}/${file}`, opts.signal),
  ]);
  const want = shaFor(sums.toString("utf8"), file);
  const got = createHash("sha256").update(tarball).digest("hex");
  if (!want || want !== got) throw new Error(`checksum mismatch for ${file}`);
  opts.log(`sha256 ok ${got.slice(0, 16)}…`);
  fs.mkdirSync(opts.tools, { recursive: true });
  const stage = fs.mkdtempSync(path.join(opts.tools, ".node-"));
  try {
    const archive = path.join(stage, file);
    fs.writeFileSync(archive, tarball);
    await untar(archive, stage, opts.signal);
    const unpacked = path.join(stage, file.replace(/\.tar\.gz$/, ""));
    const target = path.join(opts.tools, "node");
    const old = `${target}.old`;
    fs.rmSync(old, { recursive: true, force: true });
    if (fs.existsSync(target)) fs.renameSync(target, old);
    fs.renameSync(unpacked, target);
    fs.rmSync(old, { recursive: true, force: true });
    opts.log(`installed node ${lts.version} → ${target}`);
    return lts.version;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
