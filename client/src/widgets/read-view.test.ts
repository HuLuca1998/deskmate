import assert from "node:assert/strict";
import { test } from "node:test";
import { readWidgetView } from "./read-view.ts";

/** 每种样式一份合格的样本：先确认它们都收，再一项一项改坏 */
const GOOD: Record<string, Record<string, unknown>> = {
  heading: { shape: "heading", title: "早上好", note: "今天三件事" },
  figure: { shape: "figure", value: "12:00", caption: "北京" },
  media: {
    shape: "media",
    title: "歌",
    artist: "人",
    playing: true,
    positionMs: 30_000,
    durationMs: 180_000,
    atMs: 1_700_000_000_000,
    rate: 1,
    artwork: "data:image/png;base64,AAAA",
    available: true,
  },
  toggle: { shape: "toggle", icon: "moon", label: "勿扰", note: "开着", on: true },
  slider: { shape: "slider", icon: "volume", label: "音量", value: 0.3 },
  meter: { shape: "meter", icon: "battery", label: "电量", value: 1, caption: "100%" },
  launcher: { shape: "launcher", items: [{ id: "term", icon: "terminal", label: "终端" }] },
  lyrics: {
    shape: "lyrics",
    line: { text: "昨天", words: [{ text: "昨", startMs: 0, endMs: 300 }] },
    prev: "前一句",
    next: "下一句",
    transparent: true,
    controls: true,
    positionMs: 1200,
    atMs: 1_700_000_000_000,
    rate: 1,
  },
  metrics: {
    shape: "metrics",
    title: "系统总览",
    subtitle: "Apple M4 Pro",
    items: [
      { label: "CPU", value: "34%", sub: "68°", ratio: 0.34, tone: "accent", spark: [0.2, 0.34] },
      { label: "MEM", value: "17%", ratio: 0.17, tone: "ok" },
    ],
  },
};

test("每种样式合格的都收，交出去的和收进来的一样", () => {
  assert.equal(Object.keys(GOOD).length, 9);
  for (const [shape, view] of Object.entries(GOOD)) {
    assert.deepEqual(readWidgetView(view), view, shape);
  }
});

test("多出来的字段丢掉，可选的可以不给", () => {
  assert.deepEqual(readWidgetView({ shape: "figure", value: "1", extra: "<b>x</b>" }), { shape: "figure", value: "1" });
  assert.deepEqual(readWidgetView({ shape: "lyrics", line: { text: "a" }, positionMs: 0, atMs: 0, rate: 0 }), {
    shape: "lyrics",
    line: { text: "a" },
    positionMs: 0,
    atMs: 0,
    rate: 0,
  });
});

test("不认识的种类、不是对象的都不收；page 只能界面层自己给", () => {
  for (const raw of [
    null,
    undefined,
    "figure",
    [],
    {},
    { shape: "html", html: "<script>" },
    { shape: "page", plugin: "a", src: "https://x" },
  ]) {
    assert.equal(readWidgetView(raw), undefined, JSON.stringify(raw));
  }
});

test("缺字段、类型不对、范围不对的都不收", () => {
  const bad: [string, Record<string, unknown>][] = [
    ["heading", { title: 1 }],
    ["heading", { note: 2 }],
    ["figure", { value: undefined }],
    ["figure", { value: "x".repeat(41) }],
    ["figure", { caption: false }],
    ["media", { playing: "yes" }],
    ["media", { available: undefined }],
    ["media", { positionMs: -1 }],
    ["media", { durationMs: Number.NaN }],
    ["media", { rate: -1 }],
    ["media", { atMs: "now" }],
    ["media", { artwork: "https://evil.example/cover.png" }],
    ["toggle", { icon: "rocket" }],
    ["toggle", { on: 1 }],
    ["slider", { value: Number.NaN }],
    ["meter", { caption: undefined }],
    ["launcher", { items: "x" }],
    ["launcher", { items: [{ id: "a", icon: "nope", label: "a" }] }],
    [
      "launcher",
      {
        items: [
          { id: "a", icon: "sun", label: "a" },
          { id: "a", icon: "sun", label: "b" },
        ],
      },
    ],
    ["launcher", { items: Array.from({ length: 17 }, (_, i) => ({ id: `a${i}`, icon: "sun", label: "a" })) }],
    ["lyrics", { line: "昨天" }],
    ["lyrics", { line: { text: "a", words: [{ text: "a", startMs: 5, endMs: 1 }] } }],
    ["lyrics", { line: { text: "a", words: [{ text: "a", startMs: 0 }] } }],
    ["lyrics", { rate: -1 }],
    ["lyrics", { positionMs: -5 }],
    ["lyrics", { atMs: Number.POSITIVE_INFINITY }],
    ["lyrics", { next: 3 }],
    ["lyrics", { prev: 1 }],
    ["lyrics", { transparent: "yes" }],
    ["lyrics", { controls: 1 }],
    ["metrics", { items: [] }],
    ["metrics", { items: Array.from({ length: 5 }, (_, i) => ({ label: `m${i}`, value: "1" })) }],
    ["metrics", { items: [{ label: "CPU", value: "1%", ratio: 1.5 }] }],
    ["metrics", { items: [{ label: "CPU", value: "1%", tone: "rainbow" }] }],
    ["metrics", { items: [{ label: "CPU", value: "1%", spark: [0.5, 2] }] }],
  ];
  for (const [shape, patch] of bad) {
    assert.equal(readWidgetView({ ...GOOD[shape], ...patch }), undefined, `${shape} ${JSON.stringify(patch)}`);
  }
  assert.equal(readWidgetView({ ...GOOD.heading, title: "x".repeat(201) }), undefined, "太长的字");
});

test("歌词的整首 lines：按开始时间排好、逐字时间合法才收；坏一句整份不收", () => {
  const base = { shape: "lyrics", line: { text: "" }, positionMs: 0, atMs: 0, rate: 1 };
  const good = [
    { text: "一", startMs: 0, words: [{ text: "一", startMs: 0, endMs: 500 }] },
    { text: "二", startMs: 900 },
  ];
  const ok = readWidgetView({ ...base, lines: good, trackKey: "k1" });
  assert.deepEqual(ok && "lines" in ok ? ok.lines : undefined, good);
  assert.equal(ok && "trackKey" in ok ? ok.trackKey : undefined, "k1");
  assert.equal(readWidgetView({ ...base, trackKey: 7 }), undefined);
  for (const bad of [
    [
      { text: "一", startMs: 900 },
      { text: "二", startMs: 0 },
    ],
    [{ text: "一", startMs: -1 }],
    [{ text: "一", startMs: 0, words: [{ text: "x", startMs: 5, endMs: 1 }] }],
    [{ text: 1, startMs: 0 }],
    Array.from({ length: 401 }, (_, i) => ({ text: "x", startMs: i })),
    "nope",
  ])
    assert.equal(readWidgetView({ ...base, lines: bad }), undefined, JSON.stringify(bad).slice(0, 60));
});

test("歌词的整首 lines：每句可带 prev / next（空串收下，太长或不是字不收）", () => {
  const base = { shape: "lyrics", line: { text: "x" }, positionMs: 0, atMs: 0, rate: 1 };
  const ok = readWidgetView({ ...base, lines: [{ text: "a", startMs: 0, next: "译文", prev: "" }] });
  assert.deepEqual(ok && "lines" in ok ? ok.lines : undefined, [{ text: "a", startMs: 0, next: "译文", prev: "" }]);
  assert.equal(readWidgetView({ ...base, lines: [{ text: "a", startMs: 0, next: 3 }] }), undefined);
  assert.equal(readWidgetView({ ...base, lines: [{ text: "a", startMs: 0, prev: "x".repeat(600) }] }), undefined);
});
