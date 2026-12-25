import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { DiscordActivity, DiscordUser } from "../../contract/discord.ts";
import type { MediaState, NowPlaying } from "../../contract/media.ts";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import type { ArtworkLookup } from "./artwork.ts";
import {
  type DiscordTransport,
  encodeFrame,
  FrameDecoder,
  OP_FRAME,
  OP_HANDSHAKE,
} from "./ipc.ts";
import { DiscordService } from "./service.ts";

const NOW = 1_800_000_000_000;
const song = (playing = true): NowPlaying => ({
  trackKey: "t1",
  title: "The Forum",
  artist: "MULA",
  album: "Rome",
  durationMs: 180_000,
  positionMs: 10_000,
  atMs: NOW,
  rate: playing ? 1 : 0,
  playing,
  player: "com.netease.163music",
});

function fakeTransport() {
  let clientId = "";
  let connected = false;
  let user: DiscordUser | null = null;
  let onReadyCb: ((u: DiscordUser | null) => void) | undefined;
  let onCloseCb: (() => void) | undefined;
  const activities: Array<DiscordActivity | null> = [];
  const connects: string[] = [];

  const transport: DiscordTransport = {
    get clientId() {
      return clientId;
    },
    get connected() {
      return connected;
    },
    get user() {
      return user;
    },
    connect(id, onReady, onClose) {
      clientId = id;
      connects.push(id);
      onReadyCb = onReady;
      onCloseCb = onClose;
    },
    setActivity(a) {
      activities.push(a);
    },
    close() {
      connected = false;
      user = null;
    },
  };

  return {
    transport,
    activities,
    connects,
    ready(u: DiscordUser = { id: "1", username: "luca", displayName: "Luca" }) {
      connected = true;
      user = u;
      onReadyCb?.(u);
    },
    drop() {
      connected = false;
      user = null;
      onCloseCb?.();
    },
  };
}

test("Discord IPC 帧编解码：分片拼接与多帧拆解", () => {
  const f1 = encodeFrame(OP_HANDSHAKE, { v: 1, client_id: "123" });
  const f2 = encodeFrame(OP_FRAME, { evt: "READY", data: { ok: true } });
  const combined = Buffer.concat([f1, f2]);
  const dec = new FrameDecoder();
  assert.deepEqual(dec.push(combined.subarray(0, 5)), []);
  assert.deepEqual(dec.push(combined.subarray(5)), [
    { op: OP_HANDSHAKE, data: { v: 1, client_id: "123" } },
    { op: OP_FRAME, data: { evt: "READY", data: { ok: true } } },
  ]);
});

test("DiscordService：开启即连并推送动态；暂停 10 秒后清除；关闭清空并断开", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const events = new EventHub();
    let mediaState: MediaState = { available: true, nowPlaying: song(true) };
    const listeners = new Set<(s: MediaState) => void>();
    const media = {
      state: () => mediaState,
      subscribe: (fn: (s: MediaState) => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
    const fake = fakeTransport();
    const artwork = {
      peek: () => "https://example.com/a.jpg",
      resolve: async () => "https://example.com/a.jpg",
    } as unknown as ArtworkLookup;
    const svc = new DiscordService({
      file: new JsonFile(undefined, "d.json"),
      events,
      media,
      ipc: fake.transport,
      artwork,
      now: () => NOW,
    });
    svc.start();
    assert.equal(fake.connects.length, 0, "默认关闭不连");

    svc.patch({ enabled: true, pauseBehavior: "10s" });
    assert.equal(fake.connects.length, 1);
    fake.ready();
    assert.equal(svc.state().status.connected, true);
    assert.equal(svc.state().status.active, true);
    assert.equal(fake.activities.length, 1);
    assert.equal(fake.activities[0]?.details, "The Forum");

    // 暂停：先保留，10 秒后清除
    mediaState = { available: true, nowPlaying: song(false) };
    for (const fn of listeners) fn(mediaState);
    assert.equal(svc.state().status.active, true);
    mock.timers.tick(9_999);
    assert.equal(svc.state().status.active, true);
    mock.timers.tick(1);
    assert.equal(svc.state().status.active, false);
    assert.equal(fake.activities.at(-1), null);

    // 关闭总开关
    svc.patch({ enabled: false });
    assert.equal(svc.state().status.connected, false);
  } finally {
    mock.timers.reset();
  }
});

function world() {
  const events = new EventHub();
  const pushed: string[] = [];
  events.subscribe((e) => {
    if (e.type === "discord.changed") pushed.push(e.type);
  });
  let mediaState: MediaState = { available: true, nowPlaying: song(true) };
  const listeners = new Set<(s: MediaState) => void>();
  const fake = fakeTransport();
  const svc = new DiscordService({
    file: new JsonFile(undefined, "d.json"),
    events,
    media: {
      state: () => mediaState,
      subscribe: (fn: (s: MediaState) => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
    ipc: fake.transport,
    artwork: {
      peek: () => "https://example.com/a.jpg",
      resolve: async () => "https://example.com/a.jpg",
    } as unknown as ArtworkLookup,
    now: () => NOW,
  });
  const media = (np: NowPlaying) => {
    mediaState = { available: true, nowPlaying: np };
    for (const fn of listeners) fn(mediaState);
  };
  return { svc, fake, pushed, media };
}

test("开着同步但本机没开 Discord：重连越隔越久，不为每次没连上推两条状态，也不为每一份播放进度去连一次", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const w = world();
    w.svc.start();
    w.svc.patch({ enabled: true });
    w.fake.drop();
    const base = w.pushed.length;
    let closed = w.fake.connects.length;
    // 五分钟里每秒来一份播放进度，每次连接都立刻失败
    for (let s = 0; s < 300; s++) {
      mock.timers.tick(1000);
      w.media({
        ...song(true),
        positionMs: 10_000 + s * 1000,
        atMs: NOW + s * 1000,
      });
      while (w.fake.connects.length > closed) {
        closed = w.fake.connects.length;
        w.fake.drop();
      }
    }
    assert.ok(w.fake.connects.length <= 9, `连了 ${w.fake.connects.length} 次`);
    assert.ok(w.fake.connects.length >= 4, "还是会接着试");
    assert.equal(w.pushed.length - base, 0, "状态没变就不推");
    w.svc.stop();
  } finally {
    mock.timers.reset();
  }
});

test("同一份播放状态来十次：只发一次动态；换了歌才再发", () => {
  const w = world();
  w.svc.start();
  w.svc.patch({ enabled: true });
  w.fake.ready();
  for (let i = 0; i < 10; i++) w.media(song(true));
  assert.equal(w.fake.activities.length, 1);
  w.media({ ...song(true), trackKey: "t2", title: "Next" });
  assert.equal(w.fake.activities.length, 2);
  assert.equal(w.fake.activities.at(-1)?.details, "Next");
  w.svc.stop();
});
