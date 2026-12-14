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

interface ManifestPackage {
  name: string;
  size: number;
  sha256: string;
}

/** 一份发布中两种安装包的版本和校验信息。 */
export interface UpdateManifest {
  version: string;
  electron: string;
  shell?: string;
  arch: string;
  app: ManifestPackage;
  full: ManifestPackage;
}

const MAC_ARCHES = ["arm64", "x64", "x86_64"];

/** manifest 的文件名和版本绑定，架构在下载后与本机核对。 */
export function pickManifest(
  release: Release,
  arch: string,
): ReleaseAsset | undefined {
  if (!MAC_ARCHES.includes(arch)) return undefined;
  return release.assets.find(
    (asset) => asset.name === `Deskmate-${release.version}-manifest.json`,
  );
}

/** 构建信息和发布清单里的 SHA-256 统一成小写。 */
export function readSha256(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-f\d]{64}$/i.test(value)
    ? value.toLowerCase()
    : undefined;
}

function readPackage(raw: unknown, name: string): ManifestPackage | undefined {
  if (!isRaw(raw) || raw.name !== name) return undefined;
  const { size } = raw;
  const sha256 = readSha256(raw.sha256);
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0)
    return undefined;
  return sha256 ? { name, size, sha256 } : undefined;
}

/** 逐项校验外部 manifest，包名必须和版本、架构吻合。 */
export function readManifest(raw: unknown): UpdateManifest | undefined {
  if (!isRaw(raw)) return undefined;
  const { version, electron, arch } = raw;
  if (typeof version !== "string" || !VERSION.test(version)) return undefined;
  if (typeof electron !== "string" || !VERSION.test(electron)) return undefined;
  if (typeof arch !== "string" || !MAC_ARCHES.includes(arch)) return undefined;
  const app = readPackage(raw.app, `Deskmate-${version}-app.tar.gz`);
  const full = readPackage(raw.full, `Deskmate-${version}-darwin-${arch}.zip`);
  if (!app || !full) return undefined;
  const manifest = { version, electron, arch, app, full };
  if (!("shell" in raw)) return manifest;
  const shell = readSha256(raw.shell);
  return shell ? { ...manifest, shell } : undefined;
}

/** 优先比外壳指纹，旧安装或旧发布缺指纹时才比 Electron。 */
export function pickPatch(
  release: Release,
  manifest: UpdateManifest | undefined,
  local: { electron: string | undefined; shell: string | null },
): ReleaseAsset | undefined {
  if (!manifest) return undefined;
  const compatible =
    manifest.shell && local.shell
      ? manifest.shell === local.shell
      : manifest.electron === local.electron;
  if (!compatible) return undefined;
  return release.assets.find((asset) => asset.name === manifest.app.name);
}
