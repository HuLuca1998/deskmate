import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_ITEMS, readPlace, readPlacements } from "./placements.ts";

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
