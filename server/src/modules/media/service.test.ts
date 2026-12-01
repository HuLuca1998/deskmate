import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { ApiError } from "../../contract/api/errors.ts";
import { EventHub } from "../../http/events-hub.ts";
import { type MediaTool, parseStreamLine } from "../../media/media-control.ts";
import { MediaService } from "./service.ts";

const NOW = 1_800_000_000_000;
const song = (title: string, id: string) => ({
  title,
  artist: "a",
  playing: true,
  playbackRate: 1,
  elapsedTimeMicros: 1_000_000,
  timestampEpochMicros: NOW * 1000,
  bundleIdentifier: "p",
  contentItemIdentifier: id,
});

/** 假的 media-control：手动推数据、手动让推送进程退出，get 的回答可以拖着 */
function fakeTool() {
  let push: ((raw: unknown) => void) | undefined;
  let exit: ((reason: string) => void) | undefined;
  const sent: string[][] = [];
  let starts = 0;
  const gets: Array<(v: unknown) => void> = [];
  const tool: MediaTool = {
    stream(onPayload, onExit) {
      starts++;
      push = onPayload;
      exit = onExit;
      return () => {};
    },
    get: () => new Promise((r) => gets.push(r)),
    send: async (args) => {
      sent.push(args);
    },
  };
  return {
    tool,
    sent,
    gets,
    starts: () => starts,
    push: (raw: unknown) => push?.(raw),
    exit: (reason: string) => exit?.(reason),
  };
}

function setup(tool: MediaTool | undefined) {
  const events = new EventHub();
  const published: Array<Record<string, unknown>> = [];
  events.subscribe((e) => {
    if (e.type === "media.changed")
      published.push(e.payload as Record<string, unknown>);
  });
  const service = new MediaService(events, tool, () => NOW);
  return { service, published };
}

test("推送里不带封面；换歌时单独取一次，取到后接口回的带上", async () => {
  const f = fakeTool();
  const { service, published } = setup(f.tool);
  service.start();
  f.push(song("one", "1"));
  assert.equal(published.length, 1);
  assert.equal(
    (published[0]?.nowPlaying as Record<string, unknown> | undefined)?.artwork,
    undefined,
  );
  assert.equal(published[0]?.hasArtwork, false);
  assert.equal(f.gets.length, 1, "换歌了去取封面");
  f.gets[0]?.({
    ...song("one", "1"),
    artworkData: "AAAA",
    artworkMimeType: "image/png",
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(
    service.state().nowPlaying?.artwork,
    "data:image/png;base64,AAAA",
  );
  assert.equal(published.at(-1)?.hasArtwork, true);
  assert.equal(
    (published.at(-1)?.nowPlaying as Record<string, unknown> | undefined)
      ?.artwork,
    undefined,
    "推送里仍然不带",
  );
  f.push(song("one", "1"));
  assert.equal(f.gets.length, 1, "同一首不再取");
});

test("封面取回来时已经换歌了：不要；后一首的封面先到、前一首的晚到时，不被盖掉", async () => {
  const f = fakeTool();
  const { service } = setup(f.tool);
  service.start();
  f.push(song("one", "1"));
  f.push(song("two", "2"));
  f.gets[1]?.({
    ...song("two", "2"),
    artworkData: "NEW",
    artworkMimeType: "image/png",
  });
  await new Promise((r) => setImmediate(r));
  f.gets[0]?.({
    ...song("one", "1"),
    artworkData: "OLD",
    artworkMimeType: "image/png",
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(service.state().nowPlaying?.title, "two");
  assert.equal(
    service.state().nowPlaying?.artwork,
    "data:image/png;base64,NEW",
  );
});

test("推送进程退了会重起；连着起不来 5 次就标成不可用", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const f = fakeTool();
    const { service, published } = setup(f.tool);
    service.start();
    for (let i = 0; i < 4; i++) {
      f.exit("boom");
      mock.timers.tick(5_000);
    }
    assert.equal(f.starts(), 5);
    assert.equal(service.state().available, true);
    f.exit("boom");
    assert.equal(service.state().available, false);
    assert.equal(published.at(-1)?.available, false);
    mock.timers.tick(60_000);
    assert.equal(f.starts(), 5, "放弃以后不再起");
  } finally {
    mock.timers.reset();
  }
});

test("控制播放：动作对上 media-control 的命令；不可用时回 50301", async () => {
  const f = fakeTool();
  const { service } = setup(f.tool);
  await service.control({ action: "toggle" });
  await service.control({ action: "seek", positionMs: 12_500 });
  assert.deepEqual(f.sent, [["toggle-play-pause"], ["seek", "12.500"]]);
  const none = setup(undefined).service;
  await assert.rejects(
    none.control({ action: "next" }),
    (e) => e instanceof ApiError && e.def.code === 50301,
  );
  assert.deepEqual(none.state(), { available: false, nowPlaying: null });
});

test("推送进程的一行：只认 type 为 data 的", () => {
  assert.deepEqual(
    parseStreamLine('{"type":"data","diff":false,"payload":{"title":"x"}}'),
    { title: "x" },
  );
  assert.equal(parseStreamLine('{"type":"error","payload":{}}'), undefined);
  assert.equal(parseStreamLine("not json"), undefined);
});

test("封面晚到：没取到就隔一秒再取，最多再试两次", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const f = fakeTool();
    const { service } = setup(f.tool);
    service.start();
    f.push(song("one", "1"));
    f.gets[0]?.(song("one", "1"));
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(1_000);
    assert.equal(f.gets.length, 2, "第一次没封面，一秒后再取");
    f.gets[1]?.({
      ...song("one", "1"),
      artworkData: "LATE",
      artworkMimeType: "image/png",
    });
    await new Promise((r) => setImmediate(r));
    assert.equal(
      service.state().nowPlaying?.artwork,
      "data:image/png;base64,LATE",
    );
  } finally {
    mock.timers.reset();
  }
});
