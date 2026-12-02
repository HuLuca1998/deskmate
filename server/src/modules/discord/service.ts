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

/** 本机没开 Discord 时隔多久重连一次 */
const RECONNECT_MS = 8_000;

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
    this.sync();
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
    this.sync();
  }

  private desiredClientId(): string {
    if (this.settings.clientId) return this.settings.clientId;
    if (this.currentTrack) return playerMetaOf(this.currentTrack.player).appId;
    return DISCORD_DEFAULT_CLIENT_ID;
  }

  private sync(): void {
    clearTimeout(this.pauseTimer);
    if (this.stopped || !this.ipc) return;

    if (!this.settings.enabled) {
      clearTimeout(this.reconnectTimer);
      if (this.ipc.connected) this.ipc.setActivity(null);
      this.ipc.close();
      this.connecting = false;
      this.active = false;
      this.user = null;
      return;
    }

    const targetId = this.desiredClientId();
    if (!this.ipc.connected || this.ipc.clientId !== targetId) {
      this.ensureConnected(targetId);
      return;
    }

    this.pushActivity();
  }

  private ensureConnected(clientId: string): void {
    if (!this.ipc || this.stopped) return;
    if (this.connecting && this.ipc.clientId === clientId) return;
    clearTimeout(this.reconnectTimer);
    this.connecting = true;
    this.active = false;
    this.publish();
    this.ipc.connect(
      clientId,
      (user) => {
        if (this.stopped) return;
        this.connecting = false;
        this.user = user;
        this.pushActivity();
        this.publish();
      },
      () => {
        if (this.stopped) return;
        this.connecting = false;
        this.active = false;
        this.user = null;
        this.publish();
        if (this.settings.enabled) {
          this.reconnectTimer = setTimeout(() => this.sync(), RECONNECT_MS);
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

    this.ipc.setActivity(built.activity);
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
    }
  }

  private publish(): void {
    this.events.publish("discord.changed", this.state());
  }
}
