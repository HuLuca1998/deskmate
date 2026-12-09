import assert from "node:assert/strict";
import { test } from "node:test";
import type { Dock } from "../../../../../server/src/contract/workbench.ts";
import {
  CHAT_MIN,
  defaultSideSize,
  detectMinClamp,
  dockOf,
  OVERLAY_MARGIN,
  OVERLAY_WIDTH,
  overflowDocks,
  overlaySize,
  planOpen,
  reconcileAutoCollapse,
  sashDock,
  sideSize,
  slotOf,
  VIEW_MIN,
} from "./slots.ts";

const chat = { left: 241, top: 40, width: 600, height: 500 };

test("在对话的哪一边：左、右看整组在不在对话外侧，其余都算下", () => {
  assert.equal(dockOf({ left: 0, top: 40, width: 240, height: 500 }, chat), "left");
  assert.equal(dockOf({ left: 842, top: 40, width: 300, height: 500 }, chat), "right");
  assert.equal(dockOf({ left: 0, top: 541, width: 1142, height: 200 }, chat), "bottom");
  // 在对话上面的也算下：重开时放下面
  assert.equal(dockOf({ left: 241, top: 0, width: 600, height: 39 }, chat), "bottom");
  // 和对话左右对齐、只在下面的（没有横贯）也是下
  assert.equal(dockOf({ left: 241, top: 541, width: 600, height: 200 }, chat), "bottom");
});

test("记位置：左右记宽、下面记高", () => {
  assert.deepEqual(slotOf({ left: 0, top: 40, width: 240.4, height: 500 }, chat), { dock: "left", size: 240 });
  assert.deepEqual(slotOf({ left: 0, top: 541, width: 1142, height: 199.6 }, chat), { dock: "bottom", size: 200 });
});

test("另起一组的大小：没记过用默认，记过用记的，都收在对话让得出的范围里", () => {
  assert.equal(sideSize("left", chat), 220); // 默认 240，对话只让得出 220
  assert.equal(sideSize("left", { width: 1000, height: 500 }), 240);
  assert.equal(sideSize("right", { width: 1000, height: 500 }), 420);
  assert.equal(sideSize("bottom", { width: 1000, height: 600 }), 192);
  assert.equal(sideSize("right", { width: 1000, height: 500 }, 300), 300);
  assert.equal(sideSize("right", { width: 1000, height: 500 }, 900), 620);
  assert.equal(sideSize("left", { width: 1000, height: 500 }, 50), 200);
});

test("对话让不出地方时 sideSize 返回 undefined", () => {
  assert.equal(sideSize("left", { width: 579, height: 500 }), undefined);
  assert.equal(sideSize("bottom", { width: 1000, height: 359 }), undefined);
  assert.equal(sideSize("bottom", { width: 1000, height: 360 }), 140);
  assert.equal(sideSize("left", { width: Number.NaN, height: 500 }), undefined);
});

test("默认大小与盖层大小计算", () => {
  assert.equal(defaultSideSize("left", { width: 1000, height: 600 }), 240);
  assert.equal(defaultSideSize("right", { width: 1000, height: 600 }), 420);
  assert.equal(defaultSideSize("bottom", { width: 1000, height: 600 }), 192);
  // 容器较小时默认大小不挤破保底
  assert.equal(defaultSideSize("right", { width: 600, height: 600 }), 220);
  // 盖层至少留出 OVERLAY_MARGIN
  assert.equal(overlaySize("right", { width: 600, height: 500 }, 580), 600 - OVERLAY_MARGIN);
  assert.equal(overlaySize("left", { width: 600, height: 500 }, 100), VIEW_MIN.width);
});

test("重开：宽屏停靠或叠进同边；中等窄屏或让不出地方时自动改用盖层", () => {
  const big = { width: 1000, height: 600 };
  assert.deepEqual(planOpen([], big, undefined, "left", big), { kind: "side", dock: "left", size: 240 });
  assert.deepEqual(planOpen([{ id: "ws/git", dock: "bottom" }], big, undefined, "bottom", big), {
    kind: "within",
    reference: "ws/git",
  });
  // 主人把它挪到过右边：回右边，不回清单写的左边
  assert.deepEqual(planOpen([], big, { dock: "right", size: 333 }, "left", big), {
    kind: "side",
    dock: "right",
    size: 333,
  });
  assert.deepEqual(planOpen([{ id: "ws/preview", dock: "right" }], big, { dock: "right", size: 333 }, "left", big), {
    kind: "within",
    reference: "ws/preview",
  });
  // 工作台够宽（>= 640），但左视图已占掉空间、对话只剩 415 宽，开右边视图改为盖层而不是报错
  assert.deepEqual(
    planOpen([{ id: "ws/tree", dock: "left" }], { width: 415, height: 500 }, undefined, "right", {
      width: 655,
      height: 500,
    }),
    {
      kind: "overlay",
      dock: "right",
      size: 275,
    },
  );
  // 工作台窄于 OVERLAY_WIDTH（640）：直接走盖层
  assert.deepEqual(
    planOpen([], { width: OVERLAY_WIDTH - 1, height: 500 }, undefined, "left", {
      width: OVERLAY_WIDTH - 1,
      height: 500,
    }),
    { kind: "overlay", dock: "left", size: 240 },
  );
  // 叠进同边不占新空间（前提是工作台未窄到盖层档）
  assert.deepEqual(planOpen([{ id: "a/b", dock: "left" }], { width: 400, height: 600 }, undefined, "left", big), {
    kind: "within",
    reference: "a/b",
  });
});

test("变小了收哪几边：先右后左，够了就停；下面只看高度", () => {
  const all = new Set(["left", "right", "bottom"] as const);
  assert.deepEqual(overflowDocks({ width: 780, height: 600 }, all), []);
  assert.deepEqual(overflowDocks({ width: 779, height: 600 }, all), ["right"]);
  assert.deepEqual(overflowDocks({ width: 579, height: 600 }, all), ["right", "left"]);
  assert.deepEqual(overflowDocks({ width: 579, height: 600 }, new Set(["left"] as const)), ["left"]);
  assert.deepEqual(overflowDocks({ width: 300, height: 600 }, new Set(["bottom"] as const)), []);
  assert.deepEqual(overflowDocks({ width: 900, height: 359 }, all), ["bottom"]);
  assert.deepEqual(overflowDocks({ width: 900, height: 360 }, all), []);
});

test("自动收起与拉宽恢复：收起记入集合，拉宽放得下才按左→右→下恢复", () => {
  const docks: Record<string, Dock> = { tree: "left", preview: "right", git: "bottom" };
  const dockOfKey = (k: string) => docks[k];
  // 拉窄到 700：左右同时开需要 780，先收 preview（右）
  const shrunk = reconcileAutoCollapse(
    { width: 700, height: 600 },
    [
      { id: "tree", dock: "left" },
      { id: "preview", dock: "right" },
    ],
    [],
    dockOfKey,
  );
  assert.deepEqual(shrunk, { toClose: ["preview"], toRestore: [], nextCollapsed: ["preview"] });

  // 再拉窄到 500：连 tree 也收起
  const narrower = reconcileAutoCollapse(
    { width: 500, height: 600 },
    [{ id: "tree", dock: "left" }],
    shrunk.nextCollapsed,
    dockOfKey,
  );
  assert.deepEqual(narrower, { toClose: ["tree"], toRestore: [], nextCollapsed: ["preview", "tree"] });

  // 拉宽到 680（>= OVERLAY_WIDTH 但 < 780）：只恢复 tree（左），preview 留在队列里
  const mid = reconcileAutoCollapse({ width: 680, height: 600 }, [], narrower.nextCollapsed, dockOfKey);
  assert.deepEqual(mid, { toClose: [], toRestore: ["tree"], nextCollapsed: ["preview"] });

  // 再拉宽到 860：preview 也恢复
  const wide = reconcileAutoCollapse(
    { width: 860, height: 600 },
    [{ id: "tree", dock: "left" }],
    mid.nextCollapsed,
    dockOfKey,
  );
  assert.deepEqual(wide, { toClose: [], toRestore: ["preview"], nextCollapsed: [] });
});

test("分隔缝归属与最小尺寸碰壁判定", () => {
  assert.equal(sashDock({ left: 236, top: 40, width: 10, height: 500 }, chat, "horizontal"), "left");
  assert.equal(sashDock({ left: 837, top: 40, width: 10, height: 500 }, chat, "horizontal"), "right");
  assert.equal(sashDock({ left: 0, top: 536, width: 1000, height: 10 }, chat, "vertical"), "bottom");

  // 左视图已到最小宽度，继续往左拖超出 8px 触发碰壁
  assert.equal(
    detectMinClamp({ dock: "left", pointerPos: 185, sashCenter: 200, viewSize: VIEW_MIN.width, chatSize: 600 }),
    true,
  );
  // 往回拖不触发
  assert.equal(
    detectMinClamp({ dock: "left", pointerPos: 215, sashCenter: 200, viewSize: VIEW_MIN.width, chatSize: 600 }),
    false,
  );
  // 对话已到最小宽度，继续往左挤对话（右边分隔缝往左拖）触发碰壁
  assert.equal(
    detectMinClamp({ dock: "right", pointerPos: 370, sashCenter: 380, viewSize: 400, chatSize: CHAT_MIN.width }),
    true,
  );
  // 底部视图已到最小高度，继续往下拖触发碰壁
  assert.equal(
    detectMinClamp({ dock: "bottom", pointerPos: 420, sashCenter: 400, viewSize: VIEW_MIN.height, chatSize: 400 }),
    true,
  );
});
