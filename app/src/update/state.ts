/**
 * 更新的状态：主进程算、页面画（docs/adr-006-版本与更新.md）。
 * 页面收到的当外来数据，readUpdateState 逐项查过才用。
 */

/** 一个版本的更新说明 */
export interface ReleaseNote {
  version: string;
  notes: string;
  publishedAt: string;
  url: string;
}

/** 检查的结果 */
export interface UpdateInfo {
  currentVersion: string;
  /** 发布仓库 owner/repo；null 是没配置（开发态、没打进 build-info.json） */
  repo: string | null;
  latestVersion: string | null;
  hasUpdate: boolean;
  /** 当前版本到最新版本之间的每一版，从新到旧，最多 MAX_PENDING 条 */
  pending: ReleaseNote[];
  /** 更早的还有几版没列出来 */
  pendingMore: number;
  checkedAt: string | null;
  checkError: string | null;
  /** 是从 .app 里跑的，能一键更新；开发态只提示不安装 */
  canApply: boolean;
  checking: boolean;
}

export const UPDATE_PHASES = [
  "idle",
  "downloading",
  "paused",
  "unpacking",
  "installing",
  "restarting",
  "failed",
] as const;
export type UpdatePhase = (typeof UPDATE_PHASES)[number];

/** 一键更新进行到哪了 */
export interface UpdateProgress {
  phase: UpdatePhase;
  /** 正在装的是哪一版 */
  version: string | null;
  downloaded: number;
  /** 总字节数；不知道是 0 */
  total: number;
  /** 最近几秒的平均速度，字节/秒 */
  speed: number;
  /** 给人看的一句话（断线续传中……） */
  message: string;
  error: string | null;
}

export interface UpdateState {
  info: UpdateInfo;
  progress: UpdateProgress;
}

export const MAX_PENDING = 5;

export const IDLE_PROGRESS: UpdateProgress = {
  phase: "idle",
  version: null,
  downloaded: 0,
  total: 0,
  speed: 0,
  message: "",
  error: null,
};

type Raw = Record<string, unknown>;
const isRaw = (v: unknown): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 20_000): string | undefined =>
  typeof v === "string" && v.length <= max ? v : undefined;
const strOrNull = (v: unknown, max = 2_000): string | null | undefined =>
  v === null ? null : str(v, max);
const count = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;

function readNote(raw: unknown): ReleaseNote | undefined {
  if (!isRaw(raw)) return undefined;
  const version = str(raw.version, 64);
  const notes = str(raw.notes);
  const publishedAt = str(raw.publishedAt, 64);
  const url = str(raw.url, 2_000);
  if (version === undefined || notes === undefined) return undefined;
  if (publishedAt === undefined || url === undefined) return undefined;
  return { version, notes, publishedAt, url };
}

function readInfo(raw: unknown): UpdateInfo | undefined {
  if (!isRaw(raw) || !Array.isArray(raw.pending)) return undefined;
  const pending = raw.pending.slice(0, MAX_PENDING).map(readNote);
  const info = {
    currentVersion: str(raw.currentVersion, 64),
    repo: strOrNull(raw.repo, 200),
    latestVersion: strOrNull(raw.latestVersion, 64),
    hasUpdate: raw.hasUpdate,
    pendingMore: count(raw.pendingMore),
    checkedAt: strOrNull(raw.checkedAt, 64),
    checkError: strOrNull(raw.checkError),
    canApply: raw.canApply,
    checking: raw.checking,
  };
  if (
    info.currentVersion === undefined ||
    info.repo === undefined ||
    info.latestVersion === undefined ||
    typeof info.hasUpdate !== "boolean" ||
    info.pendingMore === undefined ||
    info.checkedAt === undefined ||
    info.checkError === undefined ||
    typeof info.canApply !== "boolean" ||
    typeof info.checking !== "boolean" ||
    pending.some((n) => n === undefined)
  ) {
    return undefined;
  }
  return {
    currentVersion: info.currentVersion,
    repo: info.repo,
    latestVersion: info.latestVersion,
    hasUpdate: info.hasUpdate,
    pendingMore: info.pendingMore,
    checkedAt: info.checkedAt,
    checkError: info.checkError,
    canApply: info.canApply,
    checking: info.checking,
    pending: pending as ReleaseNote[],
  };
}

function readProgress(raw: unknown): UpdateProgress | undefined {
  if (!isRaw(raw)) return undefined;
  const phase = UPDATE_PHASES.find((p) => p === raw.phase);
  const version = strOrNull(raw.version, 64);
  const downloaded = count(raw.downloaded);
  const total = count(raw.total);
  const speed = count(raw.speed);
  const message = str(raw.message, 2_000);
  const error = strOrNull(raw.error);
  if (
    phase === undefined ||
    version === undefined ||
    downloaded === undefined ||
    total === undefined ||
    speed === undefined ||
    message === undefined ||
    error === undefined
  ) {
    return undefined;
  }
  return { phase, version, downloaded, total, speed, message, error };
}

/** 主进程发来的更新状态；有一项不对就整份不收 */
export function readUpdateState(raw: unknown): UpdateState | undefined {
  if (!isRaw(raw)) return undefined;
  const info = readInfo(raw.info);
  const progress = readProgress(raw.progress);
  return info && progress ? { info, progress } : undefined;
}
