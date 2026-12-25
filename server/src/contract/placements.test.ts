import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterRetiredPlacements,
  isRetiredWidget,
  MAX_ITEMS,
  placementsFrom,
  RETIRED_WIDGETS,
  readPlace,
  readPlacements,
} from "./placements.ts";

const item = (over: Record<string, unknown> = {}) => ({
  key: "a",
  widget: "system.media",
  x: 0,
  y: 0,
  w: 4,
  h: 2,
  ...over,
});

test("摆法：外形对的收下；编号、组件 id、出界、重复的丢掉；不是数组不收", () => {
  assert.deepEqual(readPlacements([item()], "home"), [item()]);
  const got = readPlacements(
    [
      item(),
      item({ key: "a" }),
      item({ key: "b", widget: "Bad" }),
      item({ key: "c", x: 58 }),
      item({ key: "d", w: 0 }),
      item({ key: "e", key2: 1, y: 1.5 }),
      item({ key: "../x" }),
      "x",
      null,
      item({ key: "f", x: 4 }),
    ],
    "home",
  );
  assert.deepEqual(
    got?.map((p) => p.key),
    ["a", "f"],
  );
  assert.equal(readPlacements({}, "home"), undefined);
});

test("岛上的格子按设置能到的最大来查；数量有上限", () => {
  assert.equal(readPlacements([item({ x: 6 })], "island")?.length, 1);
  assert.equal(readPlacements([item({ y: 5 })], "island")?.length, 0);
  const many = Array.from({ length: MAX_ITEMS + 30 }, (_, i) =>
    item({ key: `k${i}`, w: 1, h: 1, x: i % 21, y: Math.floor(i / 21) % 13 }),
  );
  assert.equal(readPlacements(many, "home")?.length, MAX_ITEMS);
  assert.equal(readPlace("home"), "home");
  assert.equal(readPlace("desk"), undefined);
});

test("已下线的 7 个占位组件在读摆法时直接滤掉；真组件与未装插件组件照常保留", () => {
  const retired = [
    "system.focus",
    "system.wifi",
    "system.bluetooth",
    "system.volume",
    "system.brightness",
    "system.apps",
    "system.battery",
  ];
  assert.equal(RETIRED_WIDGETS.size, retired.length);
  for (const id of retired) {
    assert.equal(isRetiredWidget(id), true, id);
  }
  assert.equal(isRetiredWidget("system.media"), false);
  assert.equal(isRetiredWidget("lyrics.line"), false);
  assert.equal(isRetiredWidget(null), false);
  assert.equal(isRetiredWidget(123), false);

  const raw: unknown[] = [
    item({ key: "media", widget: "system.media", x: 0, y: 0, w: 4, h: 2 }),
    item({ key: "clock", widget: "demo.clock", x: 4, y: 0, w: 2, h: 1 }),
    item({ key: "plugin", widget: "lyrics.line", x: 0, y: 2, w: 4, h: 1 }),
    ...retired.map((widget, i) =>
      item({ key: `old-${i}`, widget, x: i, y: 0, w: 1, h: 1 }),
    ),
    { key: "bad-widget", widget: 42, x: 0, y: 0, w: 1, h: 1 },
    null,
  ];
  for (const place of ["home", "island"] as const) {
    const got = readPlacements(raw, place);
    assert.deepEqual(
      got?.map((p) => p.widget),
      ["system.media", "demo.clock", "lyrics.line"],
      place,
    );
  }
  // 全是已下线组件时返回空数组而非 undefined
  assert.deepEqual(
    readPlacements(
      retired.map((widget, i) =>
        item({ key: `only-${i}`, widget, x: i, y: 0, w: 1, h: 1 }),
      ),
      "island",
    ),
    [],
  );
  assert.deepEqual(
    filterRetiredPlacements([
      item({ key: "keep", widget: "demo.greeting" }),
      item({ key: "drop", widget: "system.wifi" }),
    ]).map((p) => p.key),
    ["keep"],
  );
});

test("界面取回来的摆法：没存过是 null；回了东西却认不出要抛错，不能当成没存过", () => {
  assert.equal(placementsFrom(null, "home"), null);
  assert.deepEqual(placementsFrom([], "home"), []);
  for (const bad of ["nope", 7, { items: 1 }, undefined])
    assert.throws(() => placementsFrom(bad, "home"), /unreadable/);
});
