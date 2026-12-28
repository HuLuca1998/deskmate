import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobEvent } from "../../contract/jobs.ts";
import { until } from "../sessions/harness.test.ts";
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
