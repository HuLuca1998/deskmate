import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { JobEvent } from "../../contract/jobs.ts";
import { items, until } from "../sessions/harness.test.ts";
import { reboot, world } from "./jobs-harness.test.ts";

/** app 重启之后活单的状态对不对得上（adr-036 §8.4、2026-12-28 补记）：排着的话、答过的提问、没着落的权限请求、取事件的游标 */

const got = (w: { ctx: { agents: { seen: { prompts: string[] } } } }) =>
  w.ctx.agents.seen.prompts;

test("名额满时排着的活单：重启后还在队里，名额空出来自己开始，任务书照发", async () => {
  const w = await world({ total: 1 });
  await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold one",
    workspace: "shared",
  });
  const b = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo two",
    workspace: "shared",
  });
  assert.equal(b.state, "queued");
  await until(() => got(w).some((p) => p.includes("TASK:hold one")));
  const w2 = await reboot(w);
  // 在跑的那一路断了、名额空了：排着的这一路不用管理者重发
  const prompt = await until(
    () => got(w2).find((p) => p.includes("TASK:echo two")),
    4000,
  );
  assert.match(prompt, /\[Task from the manager\]/, "发的是整份任务书");
  const job = w2.store.job(String(b.job));
  assert.equal(job?.turn, 1);
  assert.ok(
    !w2.events.some((e) => e.job === b.job && /DEQUEUED/.test(e.line)),
    "没有被踢出队",
  );
});

test("排着的那句话放不回去（旧版本写的存盘里没有它）：回到空着，用叫醒级的事件告诉管理者重发", async () => {
  const w = await world({ total: 1 });
  const b = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo first",
    workspace: "shared",
  });
  await until(() => w.store.job(String(b.job))?.outcome === "no_report");
  await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold busy",
    workspace: "shared",
  });
  await until(() => got(w).some((p) => p.includes("TASK:hold busy")));
  const sent = await w.call("jobs__send", { job: b.job, message: "more" });
  assert.equal(sent.state, "queued");
  const w2 = await reboot(w, (file) => {
    for (const j of file.jobs) delete j.pending;
  });
  const job = w2.store.job(String(b.job));
  assert.equal(job?.life, "idle");
  const all = w2.jobs.events(w2.m.id, 0).events as JobEvent[];
  const ev = all.find((e) => e.job === b.job && /DEQUEUED/.test(e.line));
  assert.ok(ev, "有一条 DEQUEUED");
  assert.equal(ev.level, "wake", "管理者要被叫醒：这一路不会自己开始");
});

test("验收在跑时管理者答了提问：答复先排着；这时重启，下一次续派答复先送到，不是存盘说答过了、agent 没收到", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold v",
    workspace: "shared",
  });
  const s = String(r.session);
  await until(() => got(w).some((p) => p.includes("TASK:hold v")));
  // 提问没等到答复（它接着干了），之后活单进了验收
  const asked = await w.task(s, "task__ask", {
    question: "Change the API?",
    options: ["yes", "no"],
    no_default: true,
  });
  assert.equal(asked.json?.answered, false);
  const job = w.store.job(String(r.job));
  assert.ok(job);
  job.life = "verifying";
  const a = await w.call("jobs__answer", {
    job: r.job,
    request_id: "r1",
    decision: "2",
  });
  assert.equal(a.answered, "r1");
  const w2 = await reboot(w);
  const again = w2.store.job(String(r.job));
  assert.equal(again?.life, "idle");
  assert.equal(again?.outcome, "interrupted");
  assert.ok(again?.asks[0]?.answer, "存盘里这条提问答过了");
  await w2.call("jobs__send", { job: r.job, message: "carry on TASK:echo x" });
  await until(() => got(w2).some((p) => p.includes("carry on")), 4000);
  const answer = got(w2).findIndex((p) => p.includes("answer to request r1"));
  const directive = got(w2).findIndex((p) => p.includes("carry on"));
  assert.ok(answer >= 0, "排着的答复送到了");
  assert.ok(answer < directive, "先排的先到");
});

test("插不进这一轮、排着等它结束的话：只有这一句变了也落盘；重启后还在，断掉那一轮的事件里说明有几句留着", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold q",
    workspace: "shared",
  });
  await until(() => got(w).some((p) => p.includes("TASK:hold q")));
  // 等前面的存盘都写完：之后只有「排了一句话」这一件事
  await new Promise((done) => setTimeout(done, 350));
  const sent = await w.call("jobs__send", {
    job: r.job,
    message: "after this turn",
    mode: "queue",
  });
  assert.match(String(sent.delivery), /queued until its current turn ends/);
  const w2 = await reboot(w);
  const job = w2.store.job(String(r.job));
  assert.equal(job?.outcome, "interrupted");
  assert.equal(job?.pending?.length, 1);
  assert.match(job?.pending?.[0] ?? "", /after this turn/);
  const all = w2.jobs.events(w2.m.id, 0).events as JobEvent[];
  const ev = all.find((e) => /TURN_ENDED interrupted/.test(e.line));
  assert.match(ev?.line ?? "", /1 message\(s\) that were waiting/);
});

test("一轮里在等管理者答的权限请求：重启后记成失效，清单上不再一直「等人答」；对话里那张卡有了着落；之后的请求答完回得到在跑", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:perm",
    workspace: "shared",
  });
  const s = String(r.session);
  await until(() => w.events.find((e) => e.kind === "permission"));
  assert.equal(w.store.job(String(r.job))?.life, "needs_input");
  const w2 = await reboot(w);
  const job = w2.store.job(String(r.job));
  assert.ok(job);
  assert.equal(job.life, "idle");
  assert.match(job.asks[0]?.answer ?? "", /expired/, "没答的权限请求有了着落");
  const st = await w2.call("jobs__status", { job: r.job });
  assert.deepEqual(st.pending, []);
  // 对话记录里那张交给管理者答的卡：不再是待答
  const card = items(w2.ctx.sessions, s).find((i) => i.kind === "ask");
  assert.equal(card?.kind === "ask" ? card.state : "", "expired");
  // 之后的一轮里又来一条权限请求，管理者答了：活单回到在跑（要求没有任何没答的权限请求）
  job.life = "running";
  const ask = w2.jobs.engine.newAsk(job, {
    kind: "permission",
    question: "rm b.txt",
    options: ["allow", "deny"],
    noDefault: true,
  });
  assert.equal(job.life, "needs_input");
  w2.jobs.engine.answer(job, ask, "allow", "manager");
  assert.equal(job.life, "running");
  job.life = "idle";
});

test("没答的提问重启后还留着：管理者晚到的答复照样收", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold late",
    workspace: "shared",
  });
  await until(() => got(w).some((p) => p.includes("TASK:hold late")));
  const asked = await w.task(String(r.session), "task__ask", {
    question: "Which one?",
    options: ["a", "b"],
    no_default: true,
  });
  assert.equal(asked.json?.answered, false);
  const w2 = await reboot(w);
  const job = w2.store.job(String(r.job));
  assert.equal(job?.asks[0]?.answer, undefined, "提问不跟着失效");
  const a = await w2.call("jobs__answer", {
    job: r.job,
    request_id: "r1",
    decision: "1",
  });
  assert.equal(a.answered, "r1");
});

test("jobs__wait 的游标跟着存盘：重启后接着上次取到的地方给，不跳过没取走的事件、挂满超时回空", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold cur",
    workspace: "shared",
  });
  const s = String(r.session);
  await until(() => got(w).some((p) => p.includes("TASK:hold cur")));
  await w.task(s, "task__tell", {
    text: "first thing",
    kind: "risk",
    level: "attention",
  });
  // 等前面的存盘都写完：之后只有「游标往前挪了」这一件事
  await new Promise((done) => setTimeout(done, 350));
  const first = await w.call("jobs__wait", { after: 0, timeout_s: 1 });
  const seen = Number(first.next);
  assert.ok(seen > 0, "取走了第一条");
  w.store.flush();
  const onDisk = JSON.parse(
    fs.readFileSync(path.join(w.ctx.root, "jobs.json"), "utf8"),
  ) as { managers: { waitCursor?: number }[] };
  assert.equal(onDisk.managers[0]?.waitCursor, seen, "游标落了盘");
  // 之后又来一条要它管的，还没取就重启了
  await w.task(s, "task__ask", {
    question: "Which one?",
    options: ["a", "b"],
    no_default: true,
  });
  const w2 = await reboot(w);
  const t0 = Date.now();
  const again = await w2.call("jobs__wait", { timeout_s: 2 });
  const events = again.events as JobEvent[];
  assert.ok(Date.now() - t0 < 1500, "有没取走的事件：马上回，不挂到超时");
  assert.ok(
    events.some((e) => e.kind === "ask"),
    "重启前没取走的那条还给",
  );
  assert.ok(
    events.every((e) => e.seq > seen),
    "取过的不再给",
  );
  assert.equal(w2.store.managers[0]?.waitCursor, Number(again.next));
});
