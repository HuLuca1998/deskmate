import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fromMediaControl,
  positionAt,
  readMediaAction,
  readMediaState,
  readNowPlaying,
} from "./media.ts";

const NOW = 1_800_000_000_000;
const raw = {
  title: "成全",
  artist: "江辰",
  album: "成全",
  playing: true,
  playbackRate: 1,
  elapsedTimeMicros: 206_000_000,
  timestampEpochMicros: (NOW - 2_000) * 1000,
  durationMicros: 220_000_000,
  bundleIdentifier: "com.netease.163music",
  contentItemIdentifier: "abc",
};

test("media-control 的一份：时间按微秒换成毫秒，没在放回 null，外形不对回 undefined", () => {
  const np = fromMediaControl(raw, NOW);
  assert.ok(np);
  assert.equal(np.positionMs, 206_000);
  assert.equal(np.atMs, NOW - 2_000);
  assert.equal(np.durationMs, 220_000);
  assert.equal(np.rate, 1);
  assert.equal(np.trackKey, "abc");
  assert.equal(np.player, "com.netease.163music");
  assert.equal(fromMediaControl({}, NOW), null, "空对象是什么都没在放");
  assert.equal(fromMediaControl(null, NOW), undefined);
  assert.equal(fromMediaControl("x", NOW), undefined);
});

test("暂停时 rate 是 0；没有 contentItemIdentifier 时按播放器、歌名、歌手认歌", () => {
  const { contentItemIdentifier, ...rest } = raw;
  const np = fromMediaControl({ ...rest, playing: false }, NOW);
  assert.equal(np?.rate, 0);
  assert.equal(np?.trackKey, "com.netease.163music\n成全\n江辰");
});

test("封面：图片类型才拼成 data URL", () => {
  const withArt = fromMediaControl(
    { ...raw, artworkData: "AAAA", artworkMimeType: "image/jpeg" },
    NOW,
  );
  assert.equal(withArt?.artwork, "data:image/jpeg;base64,AAAA");
  const bad = fromMediaControl(
    { ...raw, artworkData: "AAAA", artworkMimeType: "text/html" },
    NOW,
  );
  assert.equal(bad?.artwork, undefined);
});

test("推算现在的位置：按 rate 往后走，不超过总长，暂停不动", () => {
  const np = fromMediaControl(raw, NOW);
  assert.ok(np);
  assert.equal(positionAt(np, NOW), 208_000);
  assert.equal(positionAt(np, NOW + 60_000), 220_000, "不超过总长");
  assert.equal(positionAt({ ...np, rate: 0 }, NOW + 60_000), 206_000);
  assert.equal(positionAt(np, NOW - 10_000), 206_000, "时钟往回走时不倒退");
});

test("收的一端：外形对才收；封面只认 data:image/", () => {
  const np = fromMediaControl(raw, NOW);
  assert.deepEqual(readNowPlaying(np), np);
  assert.equal(readNowPlaying({ ...np, rate: -1 }), undefined);
  assert.equal(readNowPlaying({ ...np, playing: "yes" }), undefined);
  assert.equal(
    readNowPlaying({ ...np, artwork: "javascript:alert(1)" })?.artwork,
    undefined,
  );
  assert.equal(readNowPlaying(null), null);
  assert.deepEqual(readMediaState({ available: false, nowPlaying: null }), {
    available: false,
    nowPlaying: null,
  });
  assert.equal(
    readMediaState({ available: true, nowPlaying: { title: 1 } }),
    undefined,
  );
});

test("控制播放的请求", () => {
  assert.deepEqual(readMediaAction({ action: "next" }), { action: "next" });
  assert.deepEqual(readMediaAction({ action: "seek", positionMs: 1500 }), {
    action: "seek",
    positionMs: 1500,
  });
  assert.equal(readMediaAction({ action: "seek", positionMs: -1 }), undefined);
  assert.equal(readMediaAction({ action: "seek" }), undefined);
  assert.equal(readMediaAction({ action: "rm -rf" }), undefined);
  assert.equal(readMediaAction(null), undefined);
});
