import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Presence } from "./presence.ts";
import { SessionState } from "./session-state.ts";
import { Triggers } from "./triggers.ts";

/** 插件接口 3.0 的触发器（adr-034 §2.4）：宿主替插件听，到时候跑命令；写了 visible 的只在组件露着时听 */

function setup() {
  const presence = new Presence();
  const runs: string[] = [];
  let mediaFn: ((s: unknown) => void) | undefined;
  let mediaSubs = 0;
  const triggers = new Triggers({
    presence,
    run: async (id, command) => {
      runs.push(`${id}:${command}`);
    },
    media: () => ({
      subscribe(fn) {
        mediaSubs += 1;
        mediaFn = fn;
        return () => {
          mediaSubs -= 1;
          mediaFn = undefined;
        };
      },
    }),
    log: () => {},
  });
  return {
    presence,
    triggers,
    runs,
    media: (s: unknown) => mediaFn?.(s),
    mediaSubs: () => mediaSubs,
    stop() {
      triggers.stop();
      presence.stop();
    },
  };
}

test("visible 的触发器：组件露出来先跑一次、露着时按间隔跑；藏了、关了就停", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const s = setup();
  try {
    s.triggers.arm("mon", [
      { command: "sample", visible: ["cpu"], everyMs: 1000 },
    ]);
    t.mock.timers.tick(5000);
    assert.deepEqual(s.runs, [], "没人看不跑");
    s.presence.report("mon", "cell-1", true, "cpu");
    await delay(0);
    assert.deepEqual(s.runs, ["mon:sample"], "露出来先补一次");
    t.mock.timers.tick(1000);
    await delay(0);
    t.mock.timers.tick(1000);
    await delay(0);
    assert.equal(s.runs.length, 3);
    // 窗口藏了：不跑
    s.presence.report("mon", "cell-1", false, "cpu");
    t.mock.timers.tick(5000);
    await delay(0);
    assert.equal(s.runs.length, 3);
    // 别的组件露着不算
    s.presence.report("mon", "cell-2", true, "mem");
    t.mock.timers.tick(5000);
    await delay(0);
    assert.equal(s.runs.length, 3);
    // 再露出来、然后格子拆了
    s.presence.report("mon", "cell-1", true, "cpu");
    await delay(0);
    assert.equal(s.runs.length, 4);
    s.presence.report("mon", "cell-1", null);
    t.mock.timers.tick(5000);
    await delay(0);
    assert.equal(s.runs.length, 4);
  } finally {
    s.stop();
  }
});

test("不带 visible 的定时触发器：插件开着就按间隔跑，disarm 就停", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const s = setup();
  try {
    s.triggers.arm("infra", [{ command: "prune", everyMs: 60_000 }]);
    assert.deepEqual(s.runs, [], "开着时不先跑");
    t.mock.timers.tick(60_000);
    await delay(0);
    assert.deepEqual(s.runs, ["infra:prune"]);
    s.triggers.disarm("infra");
    t.mock.timers.tick(600_000);
    await delay(0);
    assert.equal(s.runs.length, 1);
  } finally {
    s.stop();
  }
});

test("正在播放：只在组件露着时订（没人看就退订，media-control 也就能停）", async () => {
  const s = setup();
  try {
    s.triggers.arm("lyrics", [
      { command: "song", media: true, visible: ["two-lines"] },
    ]);
    assert.equal(s.mediaSubs(), 0);
    s.presence.report("lyrics", "c", true, "two-lines");
    await delay(0);
    assert.equal(s.mediaSubs(), 1);
    s.media({ playing: true });
    await delay(0);
    assert.deepEqual(s.runs, ["lyrics:song", "lyrics:song"]);
    s.presence.report("lyrics", "c", null);
    assert.equal(s.mediaSubs(), 0);
  } finally {
    s.stop();
  }
});

test("改了设置才跑 settings 触发器；上一次没跑完不叠，跑完补一次", async () => {
  const presence = new Presence();
  const runs: string[] = [];
  let release = () => {};
  const triggers = new Triggers({
    presence,
    run: (_id, command) => {
      runs.push(command);
      return new Promise<void>((r) => {
        release = r;
      });
    },
    log: () => {},
  });
  try {
    triggers.arm("p", [{ command: "apply", settings: true }]);
    triggers.settingsChanged("other");
    assert.deepEqual(runs, []);
    triggers.settingsChanged("p");
    triggers.settingsChanged("p");
    triggers.settingsChanged("p");
    assert.deepEqual(runs, ["apply"], "在跑的时候不叠");
    release();
    await delay(0);
    await delay(0);
    assert.deepEqual(runs, ["apply", "apply"], "跑完补一次");
    release();
    await delay(0);
    assert.equal(runs.length, 2);
  } finally {
    triggers.stop();
    presence.stop();
  }
});

test("路径变了：合一批再跑；路径还不存在不报错", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trig-"));
  const s = setup();
  try {
    s.triggers.arm("b", [
      { command: "scan", paths: [dir, path.join(dir, "missing")] },
    ]);
    fs.writeFileSync(path.join(dir, "a"), "1");
    fs.writeFileSync(path.join(dir, "b"), "2");
    for (let i = 0; i < 100 && s.runs.length === 0; i++) await delay(20);
    await delay(400);
    assert.deepEqual(s.runs, ["b:scan"]);
  } finally {
    s.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("页面露没露着：页面和组件格子分开数，变了才通知，关了的页面通知 onClosed", () => {
  const p = new Presence();
  const changes: string[] = [];
  const closed: string[] = [];
  p.onChange((id) => changes.push(id));
  p.onClosed((id, frame) => closed.push(`${id}/${frame}`));
  try {
    p.report("a", "f1", true);
    p.report("a", "f1", true);
    p.report("a", "w1", true, "cpu");
    assert.deepEqual(p.pages("a"), { open: 1, visible: 1 });
    assert.deepEqual([...p.widgets("a")], ["cpu"]);
    assert.deepEqual(changes, ["a", "a"], "重报一样的不通知");
    p.report("a", "f1", null);
    assert.deepEqual(closed, ["a/f1"]);
    assert.deepEqual(p.pages("a"), { open: 0, visible: 0 });
  } finally {
    p.stop();
  }
});

test("按对话的页面状态：每个插件最多记 50 个对话，最久没动的先丢；太大不收", () => {
  const s = new SessionState();
  for (let i = 0; i < 51; i++) s.set("p", `s${i}`, "k", i);
  assert.equal(s.get("p", "s0", "k"), null, "最早的被挤掉");
  assert.equal(s.get("p", "s50", "k"), 50);
  // 动过的挪到最后
  s.set("p", "s1", "k", "again");
  s.set("p", "new", "k", 1);
  assert.equal(s.get("p", "s1", "k"), "again");
  assert.equal(s.get("p", "s2", "k"), null);
  assert.throws(() => s.set("p", "s1", "big", "x".repeat(70_000)), RangeError);
  s.set("p", "s1", "k", null);
  assert.equal(s.get("p", "s1", "k"), null);
  s.forget("p");
  assert.equal(s.get("p", "s50", "k"), null);
});
