import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  fromMediaControl,
  type MediaAction,
  type MediaState,
  type NowPlaying,
} from "../../contract/media.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { MediaTool } from "../../media/media-control.ts";

/** 推送进程退了以后多久重起；连着起不来这么多次就当这台电脑用不了 */
const RESTART_MS = 5_000;
const MAX_QUICK_FAILURES = 5;
/** 起来以后撑过这么久才算「起来了」，失败计数清零 */
const HEALTHY_AFTER_MS = 30_000;
/** 封面没到时隔多久再取 */
const ARTWORK_RETRY_MS = 1_000;

/**
 * 正在播放（product.md 第 58 条、docs/adr-010-歌词插件.md §3、docs/adr-011-读正在播放.md）：
 * 这一份是 app 这一层的，系统播放器组件和插件（ctx.media）都从这里拿，不做成插件。
 * 推送里不带封面（太大，推送流还要留最近 200 条续传）；换歌了单独取一次，按 trackKey 缓存，接口回的带。
 */
export class MediaService {
  private readonly events: EventHub;
  private readonly tool: MediaTool | undefined;
  private readonly now: () => number;
  private current: NowPlaying | null = null;
  private artwork: { key: string; data?: string } | undefined;
  private available: boolean;
  private stopStream: (() => void) | undefined;
  private restartTimer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private stopped = false;
  private readonly listeners = new Set<(s: MediaState) => void>();

  constructor(
    events: EventHub,
    tool: MediaTool | undefined,
    now: () => number = Date.now,
  ) {
    this.events = events;
    this.tool = tool;
    this.now = now;
    this.available = tool !== undefined;
  }

  start(): void {
    if (!this.tool || this.stopped) return;
    const startedAt = this.now();
    this.stopStream = this.tool.stream(
      (raw) => this.receive(raw),
      (reason) => {
        this.stopStream = undefined;
        if (this.stopped) return;
        this.failures =
          this.now() - startedAt > HEALTHY_AFTER_MS ? 1 : this.failures + 1;
        if (this.failures >= MAX_QUICK_FAILURES) {
          this.available = false;
          this.current = null;
          this.changed();
          console.error(`media-control gave up: ${reason}`);
          return;
        }
        this.restartTimer = setTimeout(() => this.start(), RESTART_MS);
      },
    );
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.restartTimer);
    this.stopStream?.();
  }

  /** 现在的样子，带封面（有的话） */
  state(): MediaState {
    const np = this.current;
    const art =
      np && this.artwork?.key === np.trackKey ? this.artwork.data : undefined;
    return {
      available: this.available,
      nowPlaying: np ? { ...np, ...(art ? { artwork: art } : {}) } : null,
    };
  }

  async control(a: MediaAction): Promise<MediaState> {
    if (!this.tool || !this.available)
      throw new ApiError(ERRORS.mediaUnavailable);
    const args =
      a.action === "seek"
        ? ["seek", (a.positionMs / 1000).toFixed(3)]
        : [
            {
              play: "play",
              pause: "pause",
              toggle: "toggle-play-pause",
              next: "next-track",
              previous: "previous-track",
            }[a.action],
          ];
    try {
      await this.tool.send(args);
    } catch {
      throw new ApiError(ERRORS.mediaUnavailable);
    }
    return this.state();
  }

  /** 插件那边订阅；返回停止的函数 */
  subscribe(fn: (s: MediaState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** 推送进程交来一份 */
  receive(raw: unknown): void {
    const np = fromMediaControl(raw, this.now());
    if (np === undefined) return;
    // 收到数据说明推送进程是好的
    this.failures = 0;
    const trackChanged =
      (np?.trackKey ?? null) !== (this.current?.trackKey ?? null);
    this.current = np;
    this.changed();
    if (np && trackChanged) void this.fetchArtwork(np.trackKey);
  }

  /**
   * 换歌后取封面。系统的封面常比歌名晚到，而不带封面的推送流不会为它再通知一次（Fable 审查第 14 条）：
   * 没取到就隔一会儿再试，最多三次
   */
  private async fetchArtwork(key: string, attempt = 0): Promise<void> {
    if (!this.tool) return;
    if (attempt === 0) this.artwork = { key };
    try {
      const full = fromMediaControl(await this.tool.get(), this.now());
      // 取回来时已经换歌了：这张不是现在这首的，不要
      if (!full || full.trackKey !== key || this.current?.trackKey !== key)
        return;
      if (full.artwork) {
        this.artwork = { key, data: full.artwork };
        this.changed();
        return;
      }
    } catch {
      // 这次没取到：下面按次数再试
    }
    if (attempt < 2 && !this.stopped && this.current?.trackKey === key) {
      setTimeout(
        () => void this.fetchArtwork(key, attempt + 1),
        ARTWORK_RETRY_MS,
      );
    }
  }

  /** 推送：主人那条流里不带封面，只说「封面有了」；插件那边同样不带，要时按 trackKey 取 */
  private changed(): void {
    // current 来自推送进程（--no-artwork），本来就不带封面
    const light: MediaState = {
      available: this.available,
      nowPlaying: this.current,
    };
    const hasArtwork = Boolean(
      this.current &&
        this.artwork?.key === this.current.trackKey &&
        this.artwork.data,
    );
    this.events.publish("media.changed", { ...light, hasArtwork });
    for (const fn of this.listeners) fn(light);
  }
}
