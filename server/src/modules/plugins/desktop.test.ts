import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../contract/api/errors.ts";
import { readDesktopCards } from "../../contract/plugins/info.ts";
import { readManifest } from "../../contract/plugins/manifest.ts";
import { EventHub } from "../../http/events-hub.ts";
import { DesktopCards } from "./desktop.ts";

const parsed = readManifest({
  id: "lyrics",
  name: "歌词",
  description: "d",
  version: "0.1.0",
  engines: { deskmate: "^1.0" },
  contributes: {
    desktop: [
      {
        id: "card",
        title: "桌面歌词",
        page: "card.html",
        width: 420,
        height: 320,
      },
    ],
  },
});
assert.ok(parsed.ok);
const manifest = parsed.manifest;

function setup() {
  const events = new EventHub();
  const pushed: string[][] = [];
  events.subscribe((e) => {
    if (e.type === "plugins.desktopChanged")
      pushed.push(readDesktopCards(e.payload));
  });
  const calls: string[] = [];
  const gone = new Map<string, () => void>();
  const cards = new DesktopCards(events, {
    open: (key, _p, _c, size, onGone) => {
      calls.push(`open ${key} ${size.width}x${size.height}`);
      gone.set(key, onGone);
    },
    close: (key) => {
      calls.push(`close ${key}`);
      gone.get(key)?.();
    },
    focus: (key) => calls.push(`focus ${key}`),
  });
  return { cards, calls, pushed };
}

const codeOf = (fn: () => unknown): number | undefined => {
  try {
    fn();
  } catch (e) {
    return e instanceof ApiError ? e.def.code : -1;
  }
  return undefined;
};

test("桌面卡片：按清单的大小开；再开一次叫到前面；关掉推送", () => {
  const s = setup();
  assert.deepEqual(s.cards.show("lyrics", "card", manifest), {
    cards: ["lyrics.card"],
  });
  s.cards.show("lyrics", "card", manifest);
  assert.deepEqual(s.calls, ["open lyrics.card 420x320", "focus lyrics.card"]);
  s.cards.hide("lyrics", "card");
  assert.deepEqual(s.cards.list(), { cards: [] });
  assert.deepEqual(s.pushed, [["lyrics.card"], []]);
});

test("桌面卡片：插件没开回 40401，清单里没有的卡片回 40001", () => {
  const s = setup();
  assert.equal(
    codeOf(() => s.cards.show("lyrics", "card", undefined)),
    40401,
  );
  assert.equal(
    codeOf(() => s.cards.show("lyrics", "nope", manifest)),
    40001,
  );
  assert.deepEqual(s.calls, []);
});

test("插件停了：只关它自己的卡片", () => {
  const s = setup();
  s.cards.show("lyrics", "card", manifest);
  s.cards.show("other", "card", { ...manifest, id: "other" });
  s.cards.closePlugin("lyrics");
  assert.deepEqual(s.cards.list(), { cards: ["other.card"] });
});

test("开着的卡片列表：格式不对的丢掉、重复的只留一个", () => {
  assert.deepEqual(
    readDesktopCards({ cards: ["a.b", "a.b", "bad", 3, "Up.x"] }),
    ["a.b"],
  );
  assert.deepEqual(readDesktopCards(null), []);
});

test("插件自己开卡片：一分钟最多 3 次；主人开不受限", () => {
  const s = setup();
  for (let i = 0; i < 3; i++) {
    s.cards.show("lyrics", "card", manifest, true);
    s.cards.hide("lyrics", "card");
  }
  assert.equal(
    codeOf(() => s.cards.show("lyrics", "card", manifest, true)),
    42901,
  );
  assert.deepEqual(
    s.cards.show("lyrics", "card", manifest),
    { cards: ["lyrics.card"] },
    "主人开照样能开",
  );
});
