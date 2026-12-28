import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "../sessions/harness.test.ts";
import { reboot, world } from "./jobs-harness.test.ts";

/** 退出时活单这一层（adr-036 2026-12-28 补记）：置了退出的标记之后不再开新的一轮，要开的留给下次启动 */

const got = (w: { ctx: { agents: { seen: { prompts: string[] } } } }) =>
  w.ctx.agents.seen.prompts;

test("开始退出之后：排着的不放行、送来的话不开新一轮，都留在队里；下次启动自己接着开", async () => {
  const w = await world({ total: 1 });
  const a = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo done-a",
    workspace: "shared",
  });
  await until(() => w.store.job(String(a.job))?.outcome === "no_report");
  await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold front",
    workspace: "shared",
  });
  await until(() => got(w).some((p) => p.includes("TASK:hold front")));
  const c = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo queued-c",
    workspace: "shared",
  });
  assert.equal(c.state, "queued");
  const prompts = got(w).length;
  w.jobs.shutdown();
  w.dispatch.shutdown();
  // 名额即使空出来也不放行
  w.store.saveSettings({ ...w.store.settings, total: 8 });
  w.jobs.engine.pump();
  const sent = await w.call("jobs__send", { job: a.job, message: "one more" });
  assert.match(String(sent.delivery), /^queued: .*shutting down/);
  assert.equal(sent.state, "queued");
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(got(w).length, prompts, "退出途中没有再发话");
  assert.equal(w.store.job(String(c.job))?.life, "queued");
  // 下次启动：两路自己开始
  const w2 = await reboot(w);
  await until(
    () => got(w2).some((p) => p.includes("TASK:echo queued-c")),
    4000,
  );
  await until(() => got(w2).some((p) => p.includes("one more")), 4000);
});

test("活单这一层自己认退出的标记：对话被关掉、那一轮以 cancelled 结束，不照「被取消」收尾", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold only",
    workspace: "shared",
  });
  await until(() => got(w).some((p) => p.includes("TASK:hold only")));
  // 只置活单这一层的标记（派遣那一层的在 dispatch-restart.test.ts）
  w.jobs.shutdown();
  w.ctx.sessions.shutdown();
  await new Promise((done) => setTimeout(done, 150));
  const job = w.store.job(String(r.job));
  assert.equal(job?.life, "running");
  assert.equal(job?.outcome, undefined);
  assert.ok(!w.events.some((e) => e.kind === "turn_ended"));
});
