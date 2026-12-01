import { MAX_PENDING, type ReleaseNote } from "../../contract/update-state.ts";

/**
 * GitHub Releases 的整理：版本比较、待更新的每一版、挑哪个下载包。全是纯函数。
 * 发布脚本是 scripts/release-macos.sh，tag 形如 v0.2.0，下载包名带芯片架构。
 */

export interface ReleaseAsset {
  name: string;
  url: string;
  size: number;
}

export interface Release {
  /** 去掉 v 的版本号 */
  version: string;
  notes: string;
  publishedAt: string;
  url: string;
  assets: ReleaseAsset[];
}

const VERSION = /^\d+\.\d+\.\d+$/;

/** a 比 b 旧吗。只认 x.y.z，逐段按数字比 */
export function versionLess(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function readAsset(raw: unknown): ReleaseAsset | undefined {
  if (!isRaw(raw)) return undefined;
  const { name, browser_download_url: url, size } = raw;
  if (typeof name !== "string" || typeof url !== "string") return undefined;
  // 只认 https；本机地址留给自测时用本地造的发布服务（adr-006「还没验证的」）
  if (!url.startsWith("https://") && !url.startsWith("http://127.0.0.1:")) {
    return undefined;
  }
  return { name, url, size: typeof size === "number" ? size : 0 };
}

/**
 * GitHub 的 /releases 回的东西（外来数据）：草稿、预发布、tag 不是 vX.Y.Z 的都不算，
 * 认不出的项丢掉。按版本从新到旧排——GitHub 按发布时间排，补发的旧版本会插在中间。
 */
export function readReleases(raw: unknown): Release[] {
  if (!Array.isArray(raw)) return [];
  const out: Release[] = [];
  for (const item of raw) {
    if (!isRaw(item) || item.draft === true || item.prerelease === true)
      continue;
    if (typeof item.tag_name !== "string") continue;
    const version = item.tag_name.replace(/^v/, "");
    if (!VERSION.test(version)) continue;
    const assets = Array.isArray(item.assets)
      ? item.assets.map(readAsset).filter((a) => a !== undefined)
      : [];
    out.push({
      version,
      notes: typeof item.body === "string" ? item.body.slice(0, 20_000) : "",
      publishedAt:
        typeof item.published_at === "string" ? item.published_at : "",
      url: typeof item.html_url === "string" ? item.html_url : "",
      assets,
    });
  }
  return out.sort((a, b) =>
    versionLess(a.version, b.version)
      ? 1
      : versionLess(b.version, a.version)
        ? -1
        : 0,
  );
}

/** 比当前新的每一版的说明，从新到旧，最多 MAX_PENDING 条；更早的只计数 */
export function pendingNotes(
  releases: readonly Release[],
  current: string,
): { pending: ReleaseNote[]; more: number } {
  const newer = releases.filter((r) => versionLess(current, r.version));
  return {
    pending: newer
      .slice(0, MAX_PENDING)
      .map(({ version, notes, publishedAt, url }) => ({
        version,
        notes,
        publishedAt,
        url,
      })),
    more: Math.max(0, newer.length - MAX_PENDING),
  };
}

/** 挑这台机器能用的下载包：名字里带 darwin-<arch> 的 zip */
export function pickAsset(
  release: Release,
  arch: string,
): ReleaseAsset | undefined {
  return release.assets.find(
    (a) => a.name.endsWith(".zip") && a.name.includes(`darwin-${arch}`),
  );
}

/** 发布仓库的写法：owner/repo */
export function isRepo(value: unknown): value is string {
  return (
    typeof value === "string" && /^[\w.-]{1,100}\/[\w.-]{1,100}$/.test(value)
  );
}
