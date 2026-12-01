import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import type { MediaState, NowPlaying } from "../../../../server/src/contract/media.ts";
import { qk } from "../../lib/query-keys.ts";
import type { WidgetView } from "../registry.ts";
import { MEDIA, mediaView, progressAt } from "./media.ts";
import { applyMediaEvent, type MediaCommand, mediaFeed } from "./media-feed.ts";

const t = (key: string) => key;
const song = (over: Partial<NowPlaying> = {}): NowPlaying => ({
  trackKey: "k1",
  title: "晚风",
  artist: "某人",
  durationMs: 200_000,
  positionMs: 50_000,
  atMs: 1_000_000,
  rate: 1,
  playing: true,
  player: "com.apple.Music",
  ...over,
});
type Media = Extract<WidgetView, { shape: "media" }>;
const asMedia = (v: WidgetView) => {
  assert.equal(v.shape, "media");
  return v as Media;
};

test("读不到、没在放：整格照常画，标题换成「没有在播放」，读不到的按钮置灰", () => {
  const off = asMedia(mediaView({ available: false, nowPlaying: null }, { t }));
  assert.deepEqual(
    [off.title, off.artist, off.available, off.playing],
    ["widgets:media.idle", "widgets:media.unavailable", false, false],
  );
  const idle = asMedia(mediaView({ available: true, nowPlaying: null }, { t }));
  assert.deepEqual([idle.title, idle.artist, idle.available], ["widgets:media.idle", "", true]);
});

test("在放：歌名、歌手、进度原样交，不知道总长记 0；封面有才带", () => {
  const v = asMedia(mediaView({ available: true, nowPlaying: song({ artwork: "data:image/png;base64,AA" }) }, { t }));
  assert.deepEqual(
    [v.title, v.artist, v.positionMs, v.durationMs, v.atMs, v.rate, v.artwork],
    ["晚风", "某人", 50_000, 200_000, 1_000_000, 1, "data:image/png;base64,AA"],
  );
  const noLen = asMedia(mediaView({ available: true, nowPlaying: song({ durationMs: undefined }) }, { t }));
  assert.equal(noLen.durationMs, 0);
  assert.equal("artwork" in noLen, false);
});

test("进度：按 atMs、rate 往后推，夹在 0～1；暂停不走，不知道总长是 0", () => {
  const v = asMedia(mediaView({ available: true, nowPlaying: song() }, { t }));
  assert.equal(progressAt(v, 1_000_000), 0.25);
  assert.equal(progressAt(v, 1_050_000), 0.5);
  assert.equal(progressAt(v, 9_000_000), 1);
  assert.equal(progressAt(v, 900_000), 0.25, "时钟比 atMs 早也不往回退");
  assert.equal(progressAt({ ...v, rate: 0 }, 1_050_000), 0.25);
  assert.equal(progressAt({ ...v, durationMs: 0 }, 1_050_000), 0);
});

test("按钮：播放暂停、上一首、下一首转成控制命令；没接上时不出错", () => {
  const sent: MediaCommand[] = [];
  MEDIA.act?.({ type: "press", id: "play" });
  mediaFeed.setController((c) => sent.push(c));
  MEDIA.act?.({ type: "press", id: "play" });
  MEDIA.act?.({ type: "press", id: "prev" });
  MEDIA.act?.({ type: "press", id: "next" });
  MEDIA.act?.({ type: "toggle" });
  assert.deepEqual(sent, ["toggle", "previous", "next"]);
  mediaFeed.setController(undefined);
});

test("数据源：换了才通知，组件 view 读到的是最新的", () => {
  let told = 0;
  const off = MEDIA.subscribe?.(() => told++);
  const s: MediaState = { available: true, nowPlaying: song() };
  mediaFeed.set(s);
  mediaFeed.set(s);
  assert.equal(told, 1);
  assert.equal(asMedia(MEDIA.view({ w: 4, h: 2 }, { locale: "zh-CN", t })).title, "晚风");
  off?.();
});

test("推送 media.changed：写进缓存；同一首歌的封面留着；封面有了而手里没有就作废重取", () => {
  const q = new QueryClient();
  q.setQueryData<MediaState>(qk.media, { available: true, nowPlaying: song({ artwork: "data:image/png;base64,OLD" }) });
  // 同一首歌，推送不带封面：封面留着，不重取
  applyMediaEvent(q, { available: true, nowPlaying: song({ positionMs: 60_000 }), hasArtwork: true });
  const kept = q.getQueryData<MediaState>(qk.media);
  assert.equal(kept?.nowPlaying?.artwork, "data:image/png;base64,OLD");
  assert.equal(kept?.nowPlaying?.positionMs, 60_000);
  assert.equal(q.getQueryState(qk.media)?.isInvalidated, false);
  // 换歌：旧封面不能留；封面还没好（hasArtwork false）不重取
  applyMediaEvent(q, { available: true, nowPlaying: song({ trackKey: "k2", title: "雨" }), hasArtwork: false });
  assert.equal(q.getQueryData<MediaState>(qk.media)?.nowPlaying?.artwork, undefined);
  assert.equal(q.getQueryState(qk.media)?.isInvalidated, false);
  // 新歌的封面好了：作废，重取一次带封面的
  applyMediaEvent(q, { available: true, nowPlaying: song({ trackKey: "k2", title: "雨" }), hasArtwork: true });
  assert.equal(q.getQueryState(qk.media)?.isInvalidated, true);
  // 外形不对的不收
  applyMediaEvent(q, { available: "yes" });
  assert.equal(q.getQueryData<MediaState>(qk.media)?.nowPlaying?.title, "雨");
});
