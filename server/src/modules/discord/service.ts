import {
  buildDiscordActivity,
  DISCORD_DEFAULT_CLIENT_ID,
  type DiscordSettings,
  type DiscordState,
  type DiscordUser,
  patchDiscordSettings,
  pauseClearDelayMs,
  playerMetaOf,
  readDiscordSettings,
} from "../../contract/discord.ts";
import type { MediaState, NowPlaying } from "../../contract/media.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { MediaService } from "../media/service.ts";
import { ArtworkLookup } from "./artwork.ts";
import type { DiscordTransport } from "./ipc.ts";

/** 本机没开 Discord 时隔多久重连一次：从这么久起，每次没连上翻一倍，到上限为止 */
const RECONNECT_MS = 8_000;
const RECONNECT_MAX_MS = 60_000;
/** 连了这么久还没结果才告诉界面「正在连」：没开 Discord 时一下就失败，不值得为它推两次状态 */
const CONNECTING_NOTE_MS = 300;

/**
 * Discord「正在收听」同步服务（product.md 第 71 条、docs/adr-012-Discord正在收听.md）：
 * 订阅 MediaService，按用户设置通过本机 Discord IPC 同步当前歌曲，支持暂停延迟清除与自动重连。
 */
export class DiscordService {
  private readonly file: JsonFile;
  private readonly events: EventHub;
  private readonly media: Pick<MediaService, "state" | "subscribe">;
  private readonly ipc: DiscordTransport | undefined;
  private readonly artwork: ArtworkLookup;
  private readonly now: () => number;
  private settings: DiscordSettings;
  private connecting = false;
  private active = false;
  private user: DiscordUser | null = null;
  private currentTrack: NowPlaying | null = null;
  private pausedCleared = false;
  private pauseTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private connectingNote: ReturnType<typeof setTimeout> | undefined;
  private retryMs = RECONNECT_MS;
  /** 上次推给界面的状态、上次发给 Discord 的动态：一样的不再发 */
  private lastPublished = "";
  private lastActivity: string | undefined;
  private unsubMedia: (() => void) | undefined;
  private stopped = false;

  constructor(deps: {
    file: JsonFile;
    events: EventHub;
    media: Pick<MediaService, "state" | "subscribe">;
    ipc: DiscordTransport | undefined;
    artwork?: ArtworkLookup;
    now?: () => number;
  }) {
    this.file = deps.file;
    this.events = deps.events;
    this.media = deps.media;
    this.ipc = deps.ipc;
    this.artwork = deps.artwork ?? new ArtworkLookup();
    this.now = deps.now ?? Date.now;
    this.settings = readDiscordSettings(this.file.read());
    this.currentTrack = this.media.state().nowPlaying;
  }

  start(): void {
    if (this.stopped) return;
    this.unsubMedia = this.media.subscribe((s) => this.onMedia(s));
    if (this.settings.enabled) this.sync();
  }

  stop(): void {
    this.stopped = true;
    this.unsubMedia?.();
    clearTimeout(this.pauseTimer);
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.connectingNote);
    if (this.ipc?.connected) this.ipc.setActivity(null);
    this.ipc?.close();
    this.active = false;
    this.connecting = false;
    this.user = null;
  }

  state(): DiscordState {
    return {
      settings: this.settings,
      status: {
        connected: Boolean(this.ipc?.connected),
        connecting: this.connecting,
        active: this.active,
        user: this.user,
      },
    };
  }

  patch(patch: unknown): DiscordState {
    const next = patchDiscordSettings(this.settings, patch);
    if (JSON.stringify(next) === JSON.stringify(this.settings)) {
      return this.state();
    }
    this.settings = next;
    this.file.write(next);
    this.pausedCleared = false;
    // 主人动了设置：马上试一次，退避从头算
    this.retryMs = RECONNECT_MS;
    this.sync(true);
    this.publish();
    return this.state();
  }

  private onMedia(state: MediaState): void {
    const prev = this.currentTrack;
    this.currentTrack = state.nowPlaying;
    const trackChanged =
      (prev?.trackKey ?? null) !== (this.currentTrack?.trackKey ?? null);
    if (trackChanged || this.currentTrack?.playing) {
      this.pausedCleared = false;
    }
    // 换歌了才值得马上再连一次；别的（每秒一份的进度）等退避到点
    this.sync(trackChanged);
  }

  private desiredClientId(): string {
    if (this.settings.clientId) return this.settings.clientId;
    if (this.currentTrack) return playerMetaOf(this.currentTrack.player).appId;
    return DISCORD_DEFAULT_CLIENT_ID;
  }

  private sync(now = false): void {
    clearTimeout(this.pauseTimer);
    if (this.stopped || !this.ipc) return;

    if (!this.settings.enabled) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
      clearTimeout(this.connectingNote);
      if (this.ipc.connected) this.ipc.setActivity(null);
      this.ipc.close();
      this.connecting = false;
      this.active = false;
      this.user = null;
      return;
    }

    const targetId = this.desiredClientId();
    if (!this.ipc.connected || this.ipc.clientId !== targetId) {
      // 没连上、正在等下一次重连：不为每一份播放状态都去连一次
      if (!this.ipc.connected && this.reconnectTimer && !now) return;
      this.ensureConnected(targetId);
      return;
    }

    this.pushActivity();
  }

  private ensureConnected(clientId: string): void {
    if (!this.ipc || this.stopped) return;
    if (this.connecting && this.ipc.clientId === clientId) return;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.connecting = true;
    this.active = false;
    // 最常见的情况是开关开着、这会儿没开 Discord：连接一下就失败。以前先推「正在连」再推「没连上」，
    // 每 8 秒两条、永远不停——补发窗口十几分钟就被占满，所有连着的页面每 8 秒被叫醒两次
    clearTimeout(this.connectingNote);
    this.connectingNote = setTimeout(() => this.publish(), CONNECTING_NOTE_MS);
    this.ipc.connect(
      clientId,
      (user) => {
        if (this.stopped) return;
        clearTimeout(this.connectingNote);
        this.connecting = false;
        this.user = user;
        this.retryMs = RECONNECT_MS;
        this.lastActivity = undefined;
        this.pushActivity();
        this.publish();
      },
      () => {
        if (this.stopped) return;
        clearTimeout(this.connectingNote);
        this.connecting = false;
        this.active = false;
        this.user = null;
        this.lastActivity = undefined;
        this.publish();
        if (this.settings.enabled) {
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = undefined;
            this.sync();
          }, this.retryMs);
          this.retryMs = Math.min(this.retryMs * 2, RECONNECT_MAX_MS);
        }
      },
    );
  }

  private pushActivity(): void {
    if (!this.ipc?.connected) return;
    clearTimeout(this.pauseTimer);

    const np = this.currentTrack;
    if (!np) {
      this.clearActivity();
      return;
    }

    if (!np.playing) {
      const delay = pauseClearDelayMs(this.settings.pauseBehavior);
      if (delay === 0 || this.pausedCleared) {
        this.pausedCleared = true;
        this.clearActivity();
        return;
      }
      if (delay !== null) {
        this.pauseTimer = setTimeout(() => {
          this.pausedCleared = true;
          this.clearActivity();
          this.publish();
        }, delay);
      }
    }

    const artworkUrl = this.settings.showArtwork
      ? this.artwork.peek(np.trackKey)
      : undefined;
    const built = buildDiscordActivity(np, this.settings, {
      ...(artworkUrl ? { artworkUrl } : {}),
      nowMs: this.now(),
    });
    if (!built) {
      this.clearActivity();
      return;
    }

    // 内容和上次发的一样就不发：播放器每秒报一次进度，Discord 对这个调用有限频，
    // 额度用光了真正要紧的那次（换歌、暂停后清除）会被延后甚至丢掉
    const key = JSON.stringify(built.activity);
    if (key !== this.lastActivity || !this.active) {
      this.ipc.setActivity(built.activity);
      this.lastActivity = key;
    }
    const wasActive = this.active;
    this.active = true;
    if (!wasActive) this.publish();

    if (this.settings.showArtwork && !artworkUrl) {
      const key = np.trackKey;
      void this.artwork.resolve(key, np.title, np.artist).then((found) => {
        if (found && !this.stopped && this.currentTrack?.trackKey === key) {
          this.pushActivity();
        }
      });
    }
  }

  private clearActivity(): void {
    if (!this.ipc?.connected) return;
    if (this.active) {
      this.ipc.setActivity(null);
      this.active = false;
      this.lastActivity = undefined;
    }
  }

  private publish(): void {
    const state = this.state();
    const key = JSON.stringify(state);
    if (key === this.lastPublished) return;
    this.lastPublished = key;
    this.events.publish("discord.changed", state);
  }
}
