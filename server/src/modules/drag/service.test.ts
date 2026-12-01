import assert from "node:assert/strict";
import { test } from "node:test";
import { readDragState, readDragUpdate } from "../../contract/drag.ts";
import { EventHub } from "../../http/events-hub.ts";
import { DragService, RELEASE_MS } from "./service.ts";

function setup(
  client: { x: number; y: number; width: number; height: number } | null = {
    x: 100,
    y: 100,
    width: 800,
    height: 600,
  },
) {
  const events = new EventHub();
  const log: string[] = [];
  const seen: unknown[] = [];
  events.subscribe((e) => seen.push(e.payload));
  const drag = new DragService(events, {
    layer: { show: () => log.push("show"), hide: () => log.push("hide") },
    islandPanel: () => ({ x: 540, y: 0, width: 432, height: 205 }),
    clientBounds: () => client ?? undefined,
  });
  return { drag, log, seen };
}

const at = (
  phase: "start" | "move" | "end" | "cancel",
  x: number,
  y: number,
) => ({
  phase,
  widget: "system.wifi",
  w: 1,
  h: 1,
  x,
  y,
});

test("在哪：岛的面板上算岛（岛压在客户端上面也先算岛），客户端窗口上算首页，别处算别处", () => {
  const { drag } = setup();
  assert.equal(
    drag.update(at("start", 600, 150))?.over,
    "island",
    "这一点在岛的面板里，也在客户端窗口里",
  );
  assert.equal(drag.update(at("move", 300, 400))?.over, "home");
  assert.equal(drag.update(at("move", 1400, 900))?.over, "free");
  drag.stop();
});

test("影子层：开始时露，松手 0.2 秒后藏；没开始就报来的移动不理", async () => {
  const { drag, log, seen } = setup();
  assert.equal(drag.update(at("move", 1, 1)), null);
  drag.update(at("start", 1, 1));
  drag.update(at("end", 1, 1));
  assert.deepEqual(log, ["show"]);
  await new Promise((r) => setTimeout(r, RELEASE_MS + 50));
  assert.deepEqual(log, ["show", "hide"]);
  assert.equal(seen.length, 2);
  assert.equal(drag.update(at("move", 1, 1)), null, "松手之后的移动不理");
});

test("首页的倍数跟着推出去，夹在范围里；客户端藏着时不算首页", () => {
  const { drag } = setup(null);
  drag.reportScale(0.62);
  assert.equal(drag.update(at("start", 300, 400))?.homeScale, 0.62);
  assert.equal(drag.update(at("move", 300, 400))?.over, "free");
  drag.reportScale(99);
  assert.equal(drag.update(at("move", 300, 400))?.homeScale, 3);
  drag.stop();
});

test("收的一端：外形不对、组件 id 不对、尺寸越界的不收", () => {
  assert.ok(readDragUpdate(at("move", 1, 2)));
  assert.equal(
    readDragUpdate({ ...at("move", 1, 2), phase: "fly" }),
    undefined,
  );
  assert.equal(
    readDragUpdate({ ...at("move", 1, 2), widget: "../x" }),
    undefined,
  );
  assert.equal(readDragUpdate({ ...at("move", 1, 2), w: 0 }), undefined);
  assert.equal(
    readDragUpdate({ ...at("move", 1, 2), x: Number.NaN }),
    undefined,
  );
  assert.equal(
    readDragState({ ...at("move", 1, 2), over: "home" }),
    undefined,
    "没有倍数",
  );
  assert.equal(
    readDragState({ ...at("move", 1, 2), over: "sky", homeScale: 1 }),
    undefined,
  );
  assert.equal(
    readDragState({ ...at("move", 1, 2), over: "home", homeScale: 1 })?.over,
    "home",
  );
});

test("后发先到的旧移动丢掉：影子不往回跳；开始、松手不丢", () => {
  const { drag, seen } = setup();
  drag.update({ ...at("start", 10, 10), seq: 0 });
  drag.update({ ...at("move", 30, 10), seq: 2 });
  drag.update({ ...at("move", 20, 10), seq: 1 });
  drag.update({ ...at("end", 30, 10), seq: 3 });
  assert.deepEqual(
    seen.map((p) => (p as { x: number }).x),
    [10, 30, 30],
  );
  drag.stop();
});
