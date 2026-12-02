import type { NowPlaying } from "./media.ts";

/**
 * Discord「正在收听」同步约定（product.md 第 71 条、docs/adr-012-Discord正在收听.md）：
 * 设置、实时连接状态、从 NowPlaying 拼出 Discord SET_ACTIVITY 负载的纯函数都在这里，
 * 主进程和界面共用，不引 Node、不引 Electron。
 */

export type DiscordLineField = "title" | "artist" | "album" | "none";
export type DiscordDisplayField = "title" | "artist" | "player";
export type DiscordPauseBehavior = "immediate" | "10s" | "30s" | "keep";

export const DISCORD_LINE_FIELDS: readonly DiscordLineField[] = [
  "title",
  "artist",
  "album",
  "none",
];
export const DISCORD_DISPLAY_FIELDS: readonly DiscordDisplayField[] = [
  "title",
  "artist",
  "player",
];
export const DISCORD_PAUSE_BEHAVIORS: readonly DiscordPauseBehavior[] = [
  "immediate",
  "10s",
  "30s",
  "keep",
];

/** 内置公开 Discord Application ID（非密钥，只对本机 Discord 客户端发 SET_ACTIVITY，adr-012） */
export const DISCORD_DEFAULT_CLIENT_ID = "1556324467305742436";

export interface DiscordPlayerMeta {
  id: string;
  name: string;
  appId: string;
  browser?: boolean;
}

/** 常见播放器：bundle id → 名称与公开 Discord App ID */
export const DISCORD_PLAYERS: readonly DiscordPlayerMeta[] = [
  {
    id: "com.netease.163music",
    name: "NetEase Cloud Music",
    appId: "1556512689260339362",
  },
  {
    id: "com.tencent.QQMusicMac",
    name: "QQ Music",
    appId: "1556510591831777280",
  },
  { id: "com.apple.Music", name: "Apple Music", appId: "1556509707059990559" },
  { id: "com.spotify.client", name: "Spotify", appId: "1556510419072589824" },
  {
    id: "com.kugou.mac",
    name: "KuGou Music",
    appId: "1556514113377542205",
  },
  {
    id: "com.luna.music",
    name: "Soda Music",
    appId: "1556515434419724338",
  },
  {
    id: "com.google.Chrome",
    name: "Chrome",
    appId: DISCORD_DEFAULT_CLIENT_ID,
    browser: true,
  },
  {
    id: "com.apple.Safari",
    name: "Safari",
    appId: DISCORD_DEFAULT_CLIENT_ID,
    browser: true,
  },
  {
    id: "company.thebrowser.Browser",
    name: "Arc",
    appId: DISCORD_DEFAULT_CLIENT_ID,
    browser: true,
  },
  {
    id: "com.microsoft.edgemac",
    name: "Edge",
    appId: DISCORD_DEFAULT_CLIENT_ID,
    browser: true,
  },
  {
    id: "org.mozilla.firefox",
    name: "Firefox",
    appId: DISCORD_DEFAULT_CLIENT_ID,
    browser: true,
  },
];

export const DISCORD_BROWSER_IDS: readonly string[] = DISCORD_PLAYERS.filter(
  (p) => p.browser,
).map((p) => p.id);

export interface DiscordSettings {
  enabled: boolean;
  line1: DiscordLineField;
  line2: DiscordLineField;
  line3: DiscordLineField;
  addPrefix: boolean;
  listeningName: DiscordDisplayField;
  statusDisplay: DiscordDisplayField;
  showArtwork: boolean;
  showProgress: boolean;
  pauseBehavior: DiscordPauseBehavior;
  hideBrowsers: boolean;
  /** 可选：自定义 Discord Application ID（纯数字），留空用内置默认 */
  clientId: string;
}

export const DEFAULT_DISCORD_SETTINGS: DiscordSettings = {
  enabled: false,
  line1: "title",
  line2: "artist",
  line3: "album",
  addPrefix: true,
  listeningName: "player",
  statusDisplay: "title",
  showArtwork: true,
  showProgress: true,
  pauseBehavior: "10s",
  hideBrowsers: true,
  clientId: "",
};

export interface DiscordUser {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string;
}

export interface DiscordStatus {
  connected: boolean;
  connecting: boolean;
  active: boolean;
  user: DiscordUser | null;
}

export interface DiscordState {
  settings: DiscordSettings;
  status: DiscordStatus;
}

export interface DiscordActivity {
  type: 2;
  name: string;
  details?: string;
  state?: string;
  /** Discord RPC status_display_type: 0=name, 1=state, 2=details */
  status_display_type: 0 | 1 | 2;
  timestamps?: { start: number; end?: number };
  assets?: { large_image?: string; large_text?: string };
}

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

const oneOf =
  <T>(list: readonly T[]) =>
  (v: unknown): v is T =>
    list.some((x) => x === v);

const isLine = oneOf(DISCORD_LINE_FIELDS);
const isDisplay = oneOf(DISCORD_DISPLAY_FIELDS);
const isPause = oneOf(DISCORD_PAUSE_BEHAVIORS);
const CLIENT_ID_RE = /^[0-9]{17,22}$/;

const readClientId = (v: unknown, fallback: string): string => {
  if (typeof v !== "string") return fallback;
  const trimmed = v.trim();
  if (trimmed === "") return "";
  return CLIENT_ID_RE.test(trimmed) ? trimmed : fallback;
};

export function readDiscordSettings(raw: unknown): DiscordSettings {
  const r = record(raw);
  if (!r) return { ...DEFAULT_DISCORD_SETTINGS };
  return {
    enabled:
      typeof r.enabled === "boolean"
        ? r.enabled
        : DEFAULT_DISCORD_SETTINGS.enabled,
    line1: isLine(r.line1) ? r.line1 : DEFAULT_DISCORD_SETTINGS.line1,
    line2: isLine(r.line2) ? r.line2 : DEFAULT_DISCORD_SETTINGS.line2,
    line3: isLine(r.line3) ? r.line3 : DEFAULT_DISCORD_SETTINGS.line3,
    addPrefix:
      typeof r.addPrefix === "boolean"
        ? r.addPrefix
        : DEFAULT_DISCORD_SETTINGS.addPrefix,
    listeningName: isDisplay(r.listeningName)
      ? r.listeningName
      : DEFAULT_DISCORD_SETTINGS.listeningName,
    statusDisplay: isDisplay(r.statusDisplay)
      ? r.statusDisplay
      : DEFAULT_DISCORD_SETTINGS.statusDisplay,
    showArtwork:
      typeof r.showArtwork === "boolean"
        ? r.showArtwork
        : DEFAULT_DISCORD_SETTINGS.showArtwork,
    showProgress:
      typeof r.showProgress === "boolean"
        ? r.showProgress
        : DEFAULT_DISCORD_SETTINGS.showProgress,
    pauseBehavior: isPause(r.pauseBehavior)
      ? r.pauseBehavior
      : DEFAULT_DISCORD_SETTINGS.pauseBehavior,
    hideBrowsers:
      typeof r.hideBrowsers === "boolean"
        ? r.hideBrowsers
        : DEFAULT_DISCORD_SETTINGS.hideBrowsers,
    clientId: readClientId(r.clientId, DEFAULT_DISCORD_SETTINGS.clientId),
  };
}

export function patchDiscordSettings(
  current: DiscordSettings,
  patch: unknown,
): DiscordSettings {
  const r = record(patch);
  if (!r) return current;
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : current.enabled,
    line1: isLine(r.line1) ? r.line1 : current.line1,
    line2: isLine(r.line2) ? r.line2 : current.line2,
    line3: isLine(r.line3) ? r.line3 : current.line3,
    addPrefix:
      typeof r.addPrefix === "boolean" ? r.addPrefix : current.addPrefix,
    listeningName: isDisplay(r.listeningName)
      ? r.listeningName
      : current.listeningName,
    statusDisplay: isDisplay(r.statusDisplay)
      ? r.statusDisplay
      : current.statusDisplay,
    showArtwork:
      typeof r.showArtwork === "boolean" ? r.showArtwork : current.showArtwork,
    showProgress:
      typeof r.showProgress === "boolean"
        ? r.showProgress
        : current.showProgress,
    pauseBehavior: isPause(r.pauseBehavior)
      ? r.pauseBehavior
      : current.pauseBehavior,
    hideBrowsers:
      typeof r.hideBrowsers === "boolean"
        ? r.hideBrowsers
        : current.hideBrowsers,
    clientId: readClientId(r.clientId, current.clientId),
  };
}

export function readDiscordState(raw: unknown): DiscordState | undefined {
  const r = record(raw);
  const st = record(r?.status);
  if (
    !r ||
    !st ||
    typeof st.connected !== "boolean" ||
    typeof st.connecting !== "boolean" ||
    typeof st.active !== "boolean"
  ) {
    return undefined;
  }
  const u = record(st.user);
  let user: DiscordUser | null = null;
  if (
    u &&
    typeof u.id === "string" &&
    typeof u.username === "string" &&
    typeof u.displayName === "string"
  ) {
    const rawAvatar = typeof u.avatarUrl === "string" ? u.avatarUrl : undefined;
    const avatarUrl =
      rawAvatar &&
      (rawAvatar.startsWith("https://") ||
        (rawAvatar.length <= 400_000 &&
          /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
            rawAvatar,
          )))
        ? rawAvatar
        : undefined;
    user = {
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      ...(avatarUrl ? { avatarUrl } : {}),
    };
  }
  return {
    settings: readDiscordSettings(r.settings),
    status: {
      connected: st.connected,
      connecting: st.connecting,
      active: st.active,
      user,
    },
  };
}

/** 播放器元数据：认得出的返回规范名字和对应的公开 App ID */
export function playerMetaOf(bundleId: string): DiscordPlayerMeta {
  const hit = DISCORD_PLAYERS.find((p) => p.id === bundleId);
  if (hit) return hit;
  const tail = bundleId.split(".").at(-1) || "Music";
  return { id: bundleId, name: tail, appId: DISCORD_DEFAULT_CLIENT_ID };
}

/** 暂停后多久清除动态（毫秒）；null 表示一直保留 */
export function pauseClearDelayMs(b: DiscordPauseBehavior): number | null {
  if (b === "immediate") return 0;
  if (b === "10s") return 10_000;
  if (b === "30s") return 30_000;
  return null;
}

/** Discord 要求文本至少 2 个字符、最多 128 个字符 */
function fitDiscordText(text: string | undefined): string | undefined {
  const t = text?.trim();
  if (!t) return undefined;
  if (t.length === 1) return `${t} `;
  return t.length > 128 ? `${t.slice(0, 127)}…` : t;
}

function lineText(
  field: DiscordLineField,
  np: NowPlaying,
  addPrefix: boolean,
): string | undefined {
  if (field === "none") return undefined;
  if (field === "title") return fitDiscordText(np.title);
  if (field === "artist") {
    if (!np.artist.trim()) return undefined;
    return fitDiscordText(addPrefix ? `by ${np.artist}` : np.artist);
  }
  if (!np.album?.trim()) return undefined;
  return fitDiscordText(addPrefix ? `on ${np.album}` : np.album);
}

/** 从正在播放 + 设置拼出 Discord SET_ACTIVITY 负载；返回 null 表示不推送 */
export function buildDiscordActivity(
  np: NowPlaying | null,
  settings: DiscordSettings,
  opts: { artworkUrl?: string; nowMs: number },
): { appId: string; activity: DiscordActivity } | null {
  if (!settings.enabled || !np) return null;
  const player = playerMetaOf(np.player);
  if (settings.hideBrowsers && player.browser) return null;

  const appId = settings.clientId || player.appId;
  const name =
    settings.listeningName === "title"
      ? (fitDiscordText(np.title) ?? player.name)
      : settings.listeningName === "artist"
        ? (fitDiscordText(np.artist) ?? player.name)
        : player.name;

  const details = lineText(settings.line1, np, settings.addPrefix);
  const state = lineText(settings.line2, np, settings.addPrefix);
  const largeText = lineText(settings.line3, np, settings.addPrefix);

  const statusDisplayType: 0 | 1 | 2 =
    settings.statusDisplay === "title" && details
      ? 2
      : settings.statusDisplay === "artist" && state
        ? 1
        : 0;

  let timestamps: DiscordActivity["timestamps"];
  if (settings.showProgress && np.playing && np.rate > 0) {
    const elapsed = np.positionMs + Math.max(0, opts.nowMs - np.atMs) * np.rate;
    const start = Math.round(opts.nowMs - elapsed);
    const end =
      np.durationMs && np.durationMs > 0
        ? Math.round(start + np.durationMs / np.rate)
        : undefined;
    timestamps = end ? { start, end } : { start };
  }

  const assets: DiscordActivity["assets"] =
    (settings.showArtwork && opts.artworkUrl) || largeText
      ? {
          ...(settings.showArtwork && opts.artworkUrl
            ? { large_image: opts.artworkUrl }
            : {}),
          ...(largeText ? { large_text: largeText } : {}),
        }
      : undefined;

  return {
    appId,
    activity: {
      type: 2,
      name,
      ...(details ? { details } : {}),
      ...(state ? { state } : {}),
      status_display_type: statusDisplayType,
      ...(timestamps ? { timestamps } : {}),
      ...(assets ? { assets } : {}),
    },
  };
}
