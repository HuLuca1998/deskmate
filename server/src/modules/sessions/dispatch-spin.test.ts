import assert from "node:assert/strict";
import { test } from "node:test";
import { Echoes, TurnCalls } from "../../chat/dispatch/spin.ts";
import { tick, tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";

/** 防空转（adr-026 §3.15）：一轮里反复同一个调用、上下级来回传同样的话、上级看到请求不答 */

type Events = { events: Record<string, unknown>[] };

const call = (id: string, status: "completed" | "failed", input = "x") => [
  { id, title: "curl", kind: "execute" as const, input },
  { id, status },
];

test("同一个调用：连着失败到数算卡住，连着一模一样做到数算轮询；中间换了别的调用就重新数，只在刚到数的那一下报", () => {
  const feed = (c: TurnCalls, ...patches: ReturnType<typeof call>[]) =>
    patches.map((ps) => ps.map((p) => c.add(p)).at(-1)?.kind);
  const limits = { failing: 3, polling: 4 };
  assert.deepEqual(
    feed(
      new TurnCalls(limits),
      call("1", "failed"),
      call("2", "failed"),
      call("3", "failed"),
      call("4", "failed"),
    ),
    [undefined, undefined, "failing", "polling"],
  );
  // 中间夹了一次别的输入：重新数
  assert.deepEqual(
    feed(
      new TurnCalls(limits),
      call("1", "failed"),
      call("2", "failed"),
      call("3", "failed", "y"),
      call("4", "failed"),
      call("5", "failed"),
    ),
    [undefined, undefined, undefined, undefined, undefined],
  );
  // 成功的不算失败；成功的连着一模一样到数是轮询
  assert.deepEqual(
    feed(
      new TurnCalls(limits),
      call("1", "completed"),
      call("2", "failed"),
      call("3", "failed"),
      call("4", "completed"),
    ),
    [undefined, undefined, undefined, "polling"],
  );
  // 退出码不是 0 的算失败；等下级的工具、说不出是什么的调用不认
  const c = new TurnCalls({ failing: 2, polling: 2 });
  assert.equal(
    c.add({ id: "a", title: "make", status: "completed", exit: 2 }),
    undefined,
  );
  assert.equal(
    c.add({ id: "b", title: "make", status: "completed", exit: 2 })?.kind,
    "failing",
  );
  const w = new TurnCalls({ failing: 2, polling: 2 });
  for (const id of ["1", "2", "3"])
    assert.equal(
      w.add({ id, title: "agents__wait", status: "completed" }),
      undefined,
    );
  const n = new TurnCalls({ failing: 2, polling: 2 });
  for (const id of ["1", "2", "3"])
    assert.equal(n.add({ id, status: "failed" }), undefined);
  // 到数之后接着做：不重复报
  assert.deepEqual(
    feed(
      new TurnCalls({ failing: 9, polling: 2 }),
      call("1", "completed"),
      call("2", "completed"),
      call("3", "completed"),
    ),
    [undefined, "polling", undefined],
  );
});

test("来回传同样的话：只数连着一模一样的，换了一句、换了一对都重新数", () => {
  const e = new Echoes();
  assert.deepEqual(
    [e.add("a", "b", "x"), e.add("a", "b", "x"), e.add("b", "a", "x")],
    [1, 2, 1],
  );
  assert.equal(e.add("a", "b", "y"), 1);
  assert.equal(e.add("a", "b", "x"), 1);
  e.forget("b");
  assert.equal(e.add("a", "b", "x"), 1);
});

test("下级同一个调用连着失败：这一轮被停下，对话里记了为什么，上级收到的是出错和原因", async () => {
  const t = await tree({ spin: { failing: 3, polling: 50 } });
  const waiting = t.call(t.lead, "wait", { timeout_s: 5 });
  const child = await t.start(t.lead, "TASK:spin 40 fail");
  const ev = ((await waiting) as Events).events[0];
  assert.equal(ev?.type, "finished");
  assert.equal(ev?.result, "failed");
  assert.match(
    String(ev?.report),
    /same call failed 3 times in a row.*curl example\.test/,
  );
  assert.equal(t.sessions.raw(child)?.job, "failed");
  // 是被停下的，不是自己跑完的
  assert.equal(
    t.sessions.get(child).events.findLast((e) => e.type === "turnEnd")?.stop,
    "cancelled",
  );
  const notes = t.sessions
    .get(child)
    .events.filter(
      (e) => e.type === "notice" && /Deskmate stopped/.test(e.text),
    );
  assert.equal(notes.length, 1);
  // 没到数的不管
  const fine = t.call(t.lead, "wait", { timeout_s: 5 });
  await t.start(t.lead, "TASK:spin 2 fail");
  assert.equal(((await fine) as Events).events[0]?.result, "done");
  t.sessions.shutdown();
});

test("主对话反复轮询：这一轮被停下，原因记在对话里给主人看", async () => {
  const t = await tree({ spin: { failing: 50, polling: 4 } });
  t.sessions.send(t.lead, "TASK:spin 40 ok");
  const note = await until(() =>
    t.sessions
      .get(t.lead)
      .events.find((e) => e.type === "notice" && /polling/.test(e.text)),
  );
  assert.match(note.type === "notice" ? note.text : "", /repeated 4 times/);
  await until(() => (t.sessions.busy(t.lead) ? undefined : true));
  t.sessions.shutdown();
});

test("一模一样的话连着发给同一个下级：第三次不再送；换一句照常送", async () => {
  const t = await tree();
  const child = await t.start(t.lead, "TASK:hold e");
  await t.holding("e");
  const send = (message: string) =>
    t.call(t.lead, "send", { id: child, message });
  assert.equal((await send("do it again")).error, undefined);
  assert.equal((await send("do it again")).error, undefined);
  assert.match(String((await send("do it again")).error), /exact message/);
  assert.equal((await send("try the other way")).error, undefined);
  t.agents.release("e");
  t.sessions.shutdown();
});

test("下级连着交一模一样的汇报：第三次起告诉上级照原样再派没有用", async () => {
  const t = await tree();
  const first = t.call(t.lead, "wait", { timeout_s: 5 });
  const child = await t.start(t.lead, "TASK:echo same");
  const seen = [((await first) as Events).events[0]];
  for (const message of ["TASK:echo same", "TASK:echo same "]) {
    const next = t.call(t.lead, "wait", { timeout_s: 5 });
    await t.call(t.lead, "send", { id: child, message });
    seen.push(((await next) as Events).events[0]);
  }
  assert.deepEqual(
    seen.map((e) => [e?.report, typeof e?.repeated]),
    [
      ["done same", "undefined"],
      ["done same", "undefined"],
      ["done same", "string"],
    ],
  );
  t.sessions.shutdown();
});

test("上级被叫醒了不答：提醒；提醒够了还不答，主对话的开卡片找主人，主人答了下级照着走", async () => {
  const t = await tree({ nudges: 1 });
  const child = await t.start(t.lead, "TASK:perm");
  // 主对话空闲：被叫醒一轮（假 agent 什么都不做就结束），请求还挂着 → 提醒一次 → 再不答找主人
  const card = await until(() => t.owner.list()[0]);
  assert.equal(card.sessionId, t.lead);
  assert.match(
    card.ask.kind === "permission" ? card.ask.title : "",
    /^\[helper worker\] rm b\.txt$/,
  );
  const told = t
    .told(t.lead)
    .flatMap((e) => (e.type === "notice" ? [e.text] : []));
  assert.equal(told.length, 2);
  assert.doesNotMatch(told[0] ?? "", /reminder/);
  assert.match(told[1] ?? "", /Still unanswered \(reminder 1\)/);
  // 找了主人就不再提醒，主对话再结束几轮也不开第二张卡
  t.sessions.send(t.lead, "hello");
  await tick(80);
  assert.equal(t.told(t.lead).filter((e) => e.type === "notice").length, 2);
  assert.equal(t.owner.list().length, 1);
  const done = t.call(t.lead, "wait", { timeout_s: 5 });
  t.owner.answer(card.id, { kind: "permission", optionId: "yes" });
  assert.match(String(((await done) as Events).events[0]?.report), /"yes"/);
  assert.equal(t.sessions.raw(child)?.job, "done");
  t.sessions.shutdown();
});

test("中间一层不答：升给它的上级，由那一层答；原来那一层再答就晚了", async () => {
  const t = await tree({ nudges: 0 });
  const mid = await t.start(t.lead, "TASK:echo m");
  await until(() => (t.sessions.raw(mid)?.job === "done" ? true : undefined));
  const up = t.call(t.lead, "wait", { timeout_s: 5 });
  await up;
  // mid 空闲，再派一个要权限的：mid 被叫醒什么都不做 → 直接升给主对话
  const leaf = await t.start(mid, "TASK:perm");
  const ev = await until(async () => {
    const got = (await t.call(t.lead, "wait", { timeout_s: 1 })) as Events;
    return got.events.find((e) => e.type === "needs_decision");
  });
  assert.ok(ev);
  assert.equal(ev.from, leaf);
  assert.match(String(ev.escalated), /did not answer/);
  assert.match(
    String(
      (
        await t.call(mid, "answer", {
          request_id: ev.request_id,
          decision: "allow",
        })
      ).error,
    ),
    /No such pending request/,
  );
  assert.deepEqual(
    await t.call(t.lead, "answer", {
      request_id: ev.request_id,
      decision: "deny",
    }),
    { answered: ev.request_id },
  );
  await until(() => (t.sessions.raw(leaf)?.job === "done" ? true : undefined));
  assert.deepEqual(t.owner.list(), []);
  t.sessions.shutdown();
});

test("找了主人之后下级被停了：那张卡收掉", async () => {
  const t = await tree({ nudges: 0 });
  const child = await t.start(t.lead, "TASK:perm");
  await until(() => t.owner.list()[0]);
  await t.call(t.lead, "stop", { id: child });
  assert.deepEqual(t.owner.list(), []);
  t.sessions.shutdown();
});

test("放行正等主人确认的时候上级又结束了一轮：不算它没答，不提醒", async () => {
  const t = await tree({ leadMode: "read-only", nudges: 5 });
  const waiting = t.call(t.lead, "wait", { timeout_s: 5 });
  await t.start(t.lead, "TASK:perm");
  const ev = ((await waiting) as Events).events[0];
  const answering = t.call(t.lead, "answer", {
    request_id: ev?.request_id,
    decision: "allow",
  });
  const card = await until(() => t.owner.list()[0]);
  t.sessions.send(t.lead, "hello");
  await tick(80);
  assert.deepEqual(
    t.told(t.lead).filter((e) => e.type === "notice"),
    [],
  );
  t.owner.answer(card.id, { kind: "permission", optionId: "once" });
  assert.deepEqual(await answering, { answered: ev?.request_id });
  t.sessions.shutdown();
});
