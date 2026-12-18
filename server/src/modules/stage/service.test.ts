import assert from "node:assert/strict";
import { test } from "node:test";
import type { Rect } from "../../contract/island.ts";
import { readMorph, stageArea, toLocal } from "../../contract/stage.ts";
import { EventHub } from "../../http/events-hub.ts";
import { ClientMotion, STAGE_WATCHDOG_MS } from "./service.ts";

/** 假的客户端和舞台：记下做了什么 */
const CLIENT_BOUNDS = { x: 100, y: 100, width: 800, height: 600 };

function setup(initial: "open" | "closed", where = CLIENT_BOUNDS) {
  const log: string[] = [];
  const areas: Rect[] = [];
  const events = new EventHub();
  const seen: string[] = [];
  events.subscribe((e) => seen.push(e.type));
  let shown = initial === "open";
  let focused = shown;
  const motion = new ClientMotion(
    events,
    {
      client: {
        isShown: () => shown,
        isFocused: () => focused,
        bounds: () => where,
        show: () => {
          shown = true;
          focused = true;
          log.push("show");
        },
        hide: () => {
          shown = false;
          focused = false;
          log.push("hide");
        },
        focus: () => {
          focused = true;
          log.push("focus");
        },
        capture: async () => "data:image/jpeg;base64,AAAA",
      },
      stage: {
        bounds: () => ({ x: 0, y: 0, width: 1512, height: 982 }),
        show: (area) => {
          areas.push(area);
          log.push("stage.show");
        },
        hide: () => log.push("stage.hide"),
      },
      island: () => ({ x: 661, y: 0, width: 190, height: 38 }),
    },
    initial,
  );
  return { motion, log, seen, events, areas, blur: () => (focused = false) };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

test("开：先上舞台、推 stage.open；舞台报长好了才露出真窗口，过一会儿撤舞台", async () => {
  const { motion, log, seen } = setup("closed");
  motion.toggle();
  assert.equal(motion.current, "opening");
  assert.deepEqual(log, ["stage.show"]);
  assert.deepEqual(seen, ["stage.open"]);
  motion.step("opened");
  assert.equal(motion.current, "open");
  assert.deepEqual(log, ["stage.show", "show"]);
  await tick(80);
  assert.ok(seen.includes("stage.clear"));
  motion.step("cleared");
  assert.equal(log.at(-1), "stage.hide");
  motion.stop();
});

test("关：先抓画面、贴到舞台；报准备好了才藏真窗口；缩完收舞台", async () => {
  const { motion, log, seen } = setup("open");
  motion.toggle();
  await tick();
  assert.equal(motion.current, "closing");
  assert.deepEqual(log, ["stage.show"]);
  assert.deepEqual(seen, ["stage.close"]);
  motion.step("closeReady");
  assert.deepEqual(log, ["stage.show", "hide"]);
  motion.step("closed");
  assert.equal(motion.current, "closed");
  assert.ok(seen.includes("stage.clear"));
  motion.step("cleared");
  assert.equal(log.at(-1), "stage.hide");
  motion.stop();
});

test("岛上的按钮：开着但没在最前面，叫到前面而不是关", () => {
  const { motion, log, blur } = setup("open");
  blur();
  motion.toggle();
  assert.equal(motion.current, "open");
  assert.deepEqual(log, ["focus"]);
});

test("不按顺序来的报告不理：没在开的时候报长好了，不露窗口", () => {
  const { motion, log } = setup("closed");
  motion.step("opened");
  motion.step("closeReady");
  assert.equal(motion.current, "closed");
  assert.deepEqual(log, []);
});

test("窗口不在主屏上（舞台画不到）：直接显示，不上舞台", () => {
  const { motion, log } = setup("closed", {
    x: 3000,
    y: 100,
    width: 800,
    height: 600,
  });
  motion.open();
  assert.equal(motion.current, "open");
  assert.deepEqual(log, ["show"]);
});

test("看门狗：舞台一直没报回来，到时间直接跳到终态、收起舞台", {
  timeout: STAGE_WATCHDOG_MS + 2000,
}, async () => {
  const { motion, log } = setup("closed");
  motion.open();
  await tick(STAGE_WATCHDOG_MS + 100);
  assert.equal(motion.current, "open");
  assert.deepEqual(log, ["stage.show", "show", "stage.hide"]);
});

test("形变：舞台只盖岛和客户端那块，坐标换成那块里的、带上次的画面；过期的、外形不对的页面不收", async () => {
  const { motion, events, areas } = setup("open");
  const got: unknown[] = [];
  events.subscribe((e) => got.push(e.payload));
  await motion.close();
  const now = Date.now();
  const morph = readMorph(got[0], now);
  assert.ok(morph);
  const island = { x: 661, y: 0, width: 190, height: 38 };
  const screen = { x: 0, y: 0, width: 1512, height: 982 };
  const area = areas[0];
  assert.ok(area);
  assert.deepEqual(area, stageArea(island, CLIENT_BOUNDS, screen));
  assert.ok(
    area.width < screen.width && area.height < screen.height,
    "不铺满整屏",
  );
  assert.deepEqual(morph?.island, toLocal(island, area));
  assert.deepEqual(morph?.target, toLocal(CLIENT_BOUNDS, area));
  assert.equal(morph?.snapshot, "data:image/jpeg;base64,AAAA");
  assert.equal(readMorph(got[0], now + 5000), undefined, "过期");
  assert.equal(
    readMorph({ ...(got[0] as object), target: { x: 0 } }, now),
    undefined,
  );
  assert.equal(
    readMorph({ ...(got[0] as object), snapshot: "javascript:alert(1)" }, now)
      ?.snapshot,
    null,
  );
  motion.stop();
});

test("灵动岛隐藏时直接显示/隐藏主窗，并在开/关终态触发 Dock 显隐回调", async () => {
  const vis: boolean[] = [];
  const log: string[] = [];
  let shown = true;
  const motion = new ClientMotion(
    new EventHub(),
    {
      client: {
        isShown: () => shown,
        isFocused: () => shown,
        bounds: () => ({ x: 100, y: 100, width: 800, height: 600 }),
        show: () => {
          shown = true;
          log.push("show");
        },
        hide: () => {
          shown = false;
          log.push("hide");
        },
        focus: () => log.push("focus"),
        capture: async () => null,
      },
      stage: {
        bounds: () => ({ x: 0, y: 0, width: 1512, height: 982 }),
        show: () => log.push("stage.show"),
        hide: () => log.push("stage.hide"),
      },
      island: () => ({ x: 661, y: 0, width: 190, height: 38 }),
      islandVisible: () => false,
      onVisibilityChange: (open) => vis.push(open),
    },
    "open",
  );
  await motion.close();
  assert.equal(motion.current, "closed");
  assert.deepEqual(log, ["hide"]);
  assert.deepEqual(vis, [false]);
  motion.open();
  assert.equal(motion.current, "open");
  assert.deepEqual(log, ["hide", "show"]);
  assert.deepEqual(vis, [false, true]);
  motion.stop();
});

test("窗口关久了销毁了：开之前先重建、等画好，再从岛上长出来；重建期间再点不重复建", async () => {
  const { motion, log, seen } = setup("closed");
  const { client } = (
    motion as unknown as { deps: { client: Record<string, unknown> } }
  ).deps;
  let missing = true;
  let builds = 0;
  let finish: () => void = () => {};
  client.missing = () => missing;
  client.prepare = () => {
    builds += 1;
    return new Promise<void>((r) => {
      finish = () => {
        missing = false;
        r();
      };
    });
  };
  motion.open();
  motion.toggle();
  assert.equal(builds, 1, "重建期间再点不重复建");
  assert.deepEqual(log, [], "还没画好不上舞台");
  finish();
  await tick(0);
  assert.equal(motion.current, "opening");
  assert.deepEqual(seen, ["stage.open"]);
  motion.step("opened");
  assert.deepEqual(log, ["stage.show", "show"]);
  motion.stop();
});
