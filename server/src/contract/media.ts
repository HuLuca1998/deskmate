/**
 * 正在播放（product.md 第 58 条、docs/adr-010-歌词插件.md §3）：系统播放器组件和插件（ctx.media）看到的都是这一份。
 * 进度不是每帧推，而是「在 atMs 那一刻播到 positionMs，按 rate 往后走」，收的一端自己推算当前位置。
 */

export interface NowPlaying {
  /** 认一首歌的键：换歌了它就变，封面按它取 */
  trackKey: string;
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  /** 在 atMs（Unix 毫秒）那一刻播到哪 */
  positionMs: number;
  atMs: number;
  /** 暂停时是 0 */
  rate: number;
  playing: boolean;
  /** 谁在放：播放器的 bundle id */
  player: string;
  /** 封面，data URL；推送里不带（太大），按 trackKey 单独取 */
  artwork?: string;
}

/** 推送和接口回的：读不了系统的播放信息时 available 为 false，app 照常能用 */
export interface MediaState {
  available: boolean;
  nowPlaying: NowPlaying | null;
}

export type MediaAction =
  | { action: "play" | "pause" | "toggle" | "next" | "previous" }
  | { action: "seek"; positionMs: number };

const ACTIONS = ["play", "pause", "toggle", "next", "previous"] as const;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const str = (v: unknown, max = 500): string | undefined =>
  typeof v === "string" && v.length <= max ? v : undefined;

/** 现在大概播到哪了：按 atMs 往后推，不超过总长 */
export function positionAt(np: NowPlaying, nowMs: number): number {
  const p = np.positionMs + Math.max(0, nowMs - np.atMs) * np.rate;
  return np.durationMs !== undefined ? Math.min(p, np.durationMs) : p;
}

/**
 * media-control（`stream --no-diff --micros --no-artwork` 或 `get --micros`）吐出来的一份，规整成 NowPlaying。
 * 什么都没在放（空对象、没有歌名）回 null；外形不对回 undefined（丢掉这一条，不改现状）。
 * 时间字段用 --micros 的写法：elapsedTimeMicros 是在 timestampEpochMicros 那一刻的位置。
 */
export function fromMediaControl(
  raw: unknown,
  nowMs: number,
): NowPlaying | null | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const title = str(r.title);
  if (!title) return null;
  const elapsed = num(r.elapsedTimeMicros);
  const at = num(r.timestampEpochMicros);
  const playing = r.playing === true;
  const rateRaw = num(r.playbackRate) ?? (playing ? 1 : 0);
  const duration = num(r.durationMicros);
  const player = str(r.bundleIdentifier, 200) ?? "";
  const artist = str(r.artist) ?? "";
  const album = str(r.album);
  const item = str(r.contentItemIdentifier, 200);
  const mime = str(r.artworkMimeType, 40);
  const data = typeof r.artworkData === "string" ? r.artworkData : undefined;
  return {
    trackKey: item || `${player}\n${title}\n${artist}`,
    title,
    artist,
    ...(album ? { album } : {}),
    ...(duration !== undefined && duration > 0
      ? { durationMs: duration / 1000 }
      : {}),
    // 没给时间戳的播放器：当作现在这一刻
    positionMs: elapsed !== undefined ? Math.max(0, elapsed / 1000) : 0,
    atMs: at !== undefined ? at / 1000 : nowMs,
    rate: playing ? Math.max(0, rateRaw) : 0,
    playing,
    player,
    ...(data && mime && /^image\/[a-z0-9.+-]+$/.test(mime)
      ? { artwork: `data:${mime};base64,${data}` }
      : {}),
  };
}

/** 收的一端（界面、插件）：外形对才收 */
export function readNowPlaying(raw: unknown): NowPlaying | null | undefined {
  if (raw === null) return null;
  const r = record(raw);
  if (!r) return undefined;
  const trackKey = str(r.trackKey, 800);
  const title = str(r.title);
  const artist = str(r.artist);
  const positionMs = num(r.positionMs);
  const atMs = num(r.atMs);
  const rate = num(r.rate);
  const player = str(r.player, 200);
  if (
    !trackKey ||
    !title ||
    artist === undefined ||
    positionMs === undefined ||
    atMs === undefined
  )
    return undefined;
  if (
    rate === undefined ||
    rate < 0 ||
    typeof r.playing !== "boolean" ||
    player === undefined
  )
    return undefined;
  const album = str(r.album);
  const durationMs = num(r.durationMs);
  const artwork =
    typeof r.artwork === "string" && r.artwork.startsWith("data:image/")
      ? r.artwork
      : undefined;
  return {
    trackKey,
    title,
    artist,
    ...(album ? { album } : {}),
    ...(durationMs !== undefined && durationMs > 0 ? { durationMs } : {}),
    positionMs,
    atMs,
    rate,
    playing: r.playing,
    player,
    ...(artwork ? { artwork } : {}),
  };
}

export function readMediaState(raw: unknown): MediaState | undefined {
  const r = record(raw);
  if (!r || typeof r.available !== "boolean") return undefined;
  const nowPlaying = readNowPlaying(r.nowPlaying ?? null);
  if (nowPlaying === undefined) return undefined;
  return { available: r.available, nowPlaying };
}

/** 控制播放的请求 */
export function readMediaAction(raw: unknown): MediaAction | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const a = ACTIONS.find((x) => x === r.action);
  if (a) return { action: a };
  if (r.action === "seek") {
    const p = num(r.positionMs);
    return p !== undefined && p >= 0 && p <= 24 * 3600_000
      ? { action: "seek", positionMs: p }
      : undefined;
  }
  return undefined;
}
