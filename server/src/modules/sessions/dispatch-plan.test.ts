import assert from "node:assert/strict";
import { test } from "node:test";
import { tick, tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";

/** 暂停子树、报告计划（adr-026 §3.6、§3.11）。装配见 dispatch-harness.test.ts */

test("暂停一个下级：连它名下的一起停手，活还算在做、不往上报；上级再发话它就接着干，干完才交活", async () => {
  const t = await tree();
  const mid = await t.start(t.lead, "TASK:hold pm");
  await t.holding("pm");
  const leaf = await t.start(mid, "TASK:hold pl");
  await t.holding("pl");
  const r = await t.call(t.lead, "pause", { id: mid });
  assert.deepEqual(r.paused, [leaf, mid]);
  await until(() => (t.sessions.busy(mid) ? undefined : true));
  await until(() => (t.sessions.busy(leaf) ? undefined : true));
  await tick();
  // 不是被停：活还算在做，谁也没被通知
  assert.equal(t.sessions.raw(mid)?.job, "working");
  assert.equal(t.sessions.raw(leaf)?.job, "working");
  assert.deepEqual(t.told(t.lead), []);
  assert.equal(t.told(mid).length, 1);
  // 别人的下级暂停不了
  const other = (await t.sessions.create(t.project.id, "codex")).id;
  assert.match(
    String((await t.call(other, "pause", { id: mid })).error),
    /No such helper/,
  );
  // 上级先让最底层换个活，再让中间层接着干：最底层交活把中间层叫醒，中间层再交活
  assert.match(
    String(
      (await t.call(mid, "send", { id: leaf, message: "TASK:echo leaf2" }))
        .delivery,
    ),
    /started now/,
  );
  await until(() => (t.sessions.raw(leaf)?.job === "done" ? true : undefined));
  const woke = await until(() => t.told(t.lead)[0]);
  assert.match(woke.text, /"type": "finished"/);
  assert.equal(t.sessions.raw(mid)?.job, "done");
  t.sessions.shutdown();
});

test("暂停期间排着的话不发：等上级发话才动；已经交了活的不算暂停", async () => {
  const t = await tree();
  const done = await t.start(t.lead, "TASK:echo d");
  await until(() => (t.sessions.raw(done)?.job === "done" ? true : undefined));
  assert.deepEqual((await t.call(t.lead, "pause", { id: done })).paused, []);
  const child = await t.start(t.lead, "TASK:hold pq");
  await t.holding("pq");
  await t.call(t.lead, "send", { id: child, message: "TASK:echo queued" });
  await t.call(t.lead, "pause", { id: child });
  await until(() => (t.sessions.busy(child) ? undefined : true));
  await tick();
  // 排着的那句没有趁这一轮结束发出去
  assert.equal(t.told(child).length, 1);
  await t.call(t.lead, "send", { id: child, message: "TASK:echo now" });
  await until(() => (t.sessions.raw(child)?.job === "done" ? true : undefined));
  t.sessions.shutdown();
});

test("报告计划：记进自己的对话；派活时说明对应哪一步，下级的计划上级看得到；最底层也能报", async () => {
  const t = await tree({ maxDepth: 1 });
  assert.deepEqual(
    await t.call(t.lead, "plan", {
      steps: [
        { text: "read the code", status: "completed" },
        { text: "write tests", status: "in_progress" },
        { text: "", status: "pending" },
        { text: "ship", status: "weird" },
      ],
    }),
    { recorded: 3 },
  );
  const plan = t.sessions.get(t.lead).events.findLast((e) => e.type === "plan");
  assert.deepEqual(plan?.entries, [
    { content: "read the code", status: "completed" },
    { content: "write tests", status: "in_progress" },
    { content: "ship", status: "pending" },
  ]);
  assert.match(
    String((await t.call(t.lead, "plan", { steps: "nope" })).error),
    /steps must be a list/,
  );
  // 派活带上对应哪一步
  const r = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:hold pp",
    step: "write tests",
  });
  const child = String(r.id);
  assert.equal(t.sessions.raw(child)?.step, "write tests");
  assert.equal(
    t.sessions.list().find((s) => s.id === child)?.step,
    "write tests",
  );
  // 最底层没有派遣工具，但能报计划；上级看一眼看得到
  assert.deepEqual(
    t.dispatch.tools(child).map((x) => x.name),
    ["agents__plan"],
  );
  await t.call(child, "plan", {
    steps: [{ text: "unit tests for parser", status: "in_progress" }],
  });
  const look = await t.call(t.lead, "peek", { id: child });
  assert.deepEqual(look.plan, [
    { content: "unit tests for parser", status: "in_progress" },
  ]);
  t.sessions.shutdown();
});
