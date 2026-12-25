import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Presence } from "./presence.ts";
import { SessionState } from "./session-state.ts";
import { lastRunStore, Triggers } from "./triggers.ts";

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
    pathRetryMs: 50,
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
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"] });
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
    // macOS 的 fs.watch 刚挂上那一小会儿收不到变化：全量并行跑时这里偶尔整批漏掉，等它挂稳再写
    await delay(200);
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

test("要听的路径还不存在：隔一会儿再试，建出来先跑一次，之后的变化照样听到；关了就不再试", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "trig-"));
  const dir = path.join(root, "later");
  const s = setup();
  try {
    s.triggers.arm("b", [{ command: "scan", paths: [dir] }]);
    await delay(120);
    assert.deepEqual(s.runs, [], "还不存在时不跑");
    fs.mkdirSync(dir);
    for (let i = 0; i < 100 && s.runs.length === 0; i++) await delay(20);
    assert.deepEqual(s.runs, ["b:scan"], "建出来先跑一次");
    fs.writeFileSync(path.join(dir, "a"), "1");
    for (let i = 0; i < 100 && s.runs.length < 2; i++) await delay(20);
    assert.equal(s.runs.length, 2, "之后的变化听到了");
    s.triggers.disarm("b");
    fs.rmSync(dir, { recursive: true, force: true });
    await delay(200);
    fs.mkdirSync(dir);
    await delay(200);
    assert.equal(s.runs.length, 2, "关了还在试");
  } finally {
    s.stop();
    fs.rmSync(root, { recursive: true, force: true });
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

test("不带 visible 的定时触发器记着上次跑的时间：重启不从头计时，过了点的 30 秒后补一次", async (t) => {
  t.mock.timers.enable({
    apis: ["setInterval", "setTimeout", "Date"],
    now: 10_000_000,
  });
  const saved: Record<string, unknown>[] = [];
  const file = {
    data: { "infra:prune:21600000": 10_000_000 - 7 * 3600_000 } as unknown,
    read() {
      return this.data;
    },
    write(v: unknown) {
      this.data = v;
      saved.push(v as never);
    },
  };
  const presence = new Presence();
  const runs: string[] = [];
  const triggers = new Triggers({
    presence,
    run: async (id, command) => {
      runs.push(`${id}:${command}`);
    },
    lastRun: lastRunStore(file),
    log: () => {},
  });
  try {
    // 上次是 7 小时前、每 6 小时：已经过点，30 秒后补
    triggers.arm("infra", [{ command: "prune", everyMs: 6 * 3600_000 }]);
    // 上次是 1 小时前（读回来的）：5 小时后才跑
    file.data = {
      ...(file.data as object),
      "mon:sample:21600000": 10_000_000 - 3600_000,
    };
    const fresh = new Triggers({
      presence,
      run: async (id, command) => {
        runs.push(`${id}:${command}`);
      },
      lastRun: lastRunStore(file),
      log: () => {},
    });
    fresh.arm("mon", [{ command: "sample", everyMs: 6 * 3600_000 }]);
    // 从没跑过的：记下现在，满一个间隔才跑
    triggers.arm("new", [{ command: "tick", everyMs: 60_000 }]);
    t.mock.timers.tick(29_999);
    await delay(0);
    assert.deepEqual(runs, []);
    t.mock.timers.tick(1);
    await delay(0);
    assert.deepEqual(runs, ["infra:prune"]);
    t.mock.timers.tick(30_000);
    await delay(0);
    assert.deepEqual(runs, ["infra:prune", "new:tick"]);
    t.mock.timers.tick(5 * 3600_000 - 60_000);
    await delay(0);
    assert.ok(
      (runs as string[]).includes("mon:sample"),
      "上次 1 小时前的 5 小时后跑",
    );
    // 跑过就存下时间
    const last = saved.at(-1) as Record<string, number>;
    assert.ok((last["infra:prune:21600000"] ?? 0) > 10_000_000);
    fresh.stop();
  } finally {
    triggers.stop();
    presence.stop();
  }
});

test("lastRunStore：读坏了当没跑过", () => {
  const s = lastRunStore({
    read: () => ({ a: "x", b: 5, c: Number.NaN }),
    write: () => {},
  });
  assert.equal(s.get("a"), undefined);
  assert.equal(s.get("b"), 5);
  assert.equal(s.get("c"), undefined);
  assert.equal(
    lastRunStore({ read: () => [1], write: () => {} }).get("0"),
    undefined,
  );
});

test("按对话的页面状态：报的页面关了就清它报的那几条；别的页面后来报了同一条的不清", () => {
  const s = new SessionState();
  s.set("w", "s1", "view.tree", { file: "a" }, "f1");
  s.set("w", "s1", "view.git", { branch: "main" }, "f1");
  s.set("w", "s1", "view.preview", { file: "b" }, "f2");
  s.set("w", "s2", "view.tree", { file: "c" }, "f3");
  s.set("w", "s2", "view.tree", { file: "d" }, "f4");
  s.closed("w", "f1");
  assert.equal(s.get("w", "s1", "view.tree"), null);
  assert.equal(s.get("w", "s1", "view.git"), null);
  assert.deepEqual(
    s.get("w", "s1", "view.preview"),
    { file: "b" },
    "别的页面报的不动",
  );
  s.closed("w", "f3");
  assert.deepEqual(
    s.get("w", "s2", "view.tree"),
    { file: "d" },
    "f4 后来报了同一条：归它",
  );
  s.closed("w", "f4");
  assert.equal(s.get("w", "s2", "view.tree"), null);
});

test("chatDeleted：命令收删掉的对话；上一次没跑完时攒着，一个不丢", async () => {
  const presence = new Presence();
  const got: unknown[] = [];
  let finish = () => {};
  const triggers = new Triggers({
    presence,
    run: (_id, command, background, params) => {
      got.push([command, background, params]);
      return new Promise<void>((r) => {
        finish = r;
      });
    },
    log: () => {},
  });
  try {
    triggers.arm("board", [{ command: "forget", chatDeleted: true }]);
    triggers.arm("other", [{ command: "x", settings: true }]);
    triggers.chatDeleted("a");
    triggers.chatDeleted("b");
    triggers.chatDeleted("c");
    assert.deepEqual(got, [["forget", true, { sessions: ["a"] }]]);
    finish();
    await delay(0);
    assert.deepEqual(got[1], ["forget", true, { sessions: ["b", "c"] }]);
    assert.equal(got.length, 2);
  } finally {
    triggers.stop();
    presence.stop();
  }
});

test("路径一直在变（日志、构建在写）：不等它安静下来，攒够最长等待就先跑一次", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trig-busy-"));
  const s = setup();
  try {
    s.triggers.arm("b", [{ command: "scan", paths: [dir] }]);
    await delay(200);
    let during = 0;
    // 每 100 毫秒写一次，连写 3 秒：间隔一直小于去抖的 300 毫秒
    for (let i = 0; i < 30; i++) {
      fs.writeFileSync(path.join(dir, "busy.log"), String(i));
      await delay(100);
      during = s.runs.length;
    }
    assert.ok(during >= 1, `还在写的时候就该跑过了，实际 ${during} 次`);
  } finally {
    s.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
