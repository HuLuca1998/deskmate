import type { MediaState } from "../../../../server/src/contract/media.ts";
import type { WidgetContext, WidgetSpec, WidgetView } from "../registry.ts";
import { mediaFeed } from "./media-feed.ts";

type Media = Extract<WidgetView, { shape: "media" }>;

/** 在 now 这一刻播到哪（0～1），和 contract/media.ts 的 positionAt 同一种推法；不知道总长时是 0 */
export function progressAt(view: Media, now: number): number {
  if (view.durationMs <= 0) return 0;
  const p = view.positionMs + Math.max(0, now - view.atMs) * view.rate;
  return Math.min(1, Math.max(0, p / view.durationMs));
}

/** 这一刻该画成什么：读不到、没在放的整格照常画，标题换成「没有在播放」 */
export function mediaView(s: MediaState, { t }: Pick<WidgetContext, "t">): WidgetView {
  const np = s.nowPlaying;
  if (!np) {
    return {
      shape: "media",
      title: t("widgets:media.idle"),
      artist: s.available ? "" : t("widgets:media.unavailable"),
      playing: false,
      positionMs: 0,
      durationMs: 0,
      atMs: 0,
      rate: 0,
      available: s.available,
    };
  }
  return {
    shape: "media",
    title: np.title,
    artist: np.artist,
    playing: np.playing,
    positionMs: np.positionMs,
    durationMs: np.durationMs ?? 0,
    atMs: np.atMs,
    rate: np.rate,
    ...(np.artwork ? { artwork: np.artwork } : {}),
    available: s.available,
  };
}

/**
 * 正在播放（product.md 第 57、58 条）：这台电脑上正在放的歌（adr-011，主进程经 media-control 读系统的 MediaRemote）。
 * 封面、歌名、歌手、进度，上一首 / 播放暂停 / 下一首直接控制系统的播放。
 * 数据从 media-feed.ts 来；进度不靠这里每秒重画，界面按 atMs、rate 每帧自己推（views/media-view.tsx）。
 */
export const MEDIA: WidgetSpec = {
  id: "system.media",
  name: "widgets:media.name",
  description: "widgets:media.description",
  sizes: [
    { w: 4, h: 2 },
    { w: 2, h: 2 },
    { w: 2, h: 1 },
  ],
  view: (_size, ctx) => mediaView(mediaFeed.get(), ctx),
  subscribe: (notify) => mediaFeed.subscribe(notify),
  act(action) {
    if (action.type !== "press") return;
    if (action.id === "play") mediaFeed.control("toggle");
    if (action.id === "next") mediaFeed.control("next");
    if (action.id === "prev") mediaFeed.control("previous");
  },
};
