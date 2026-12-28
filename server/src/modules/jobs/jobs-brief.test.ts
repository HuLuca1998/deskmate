import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { until } from "../sessions/harness.test.ts";
import { world } from "./jobs-harness.test.ts";

/** 任务书由「开第一轮」的那一步自己带（adr-036 §4、2026-12-28 补记）：第一轮没开成，之后不管是谁开的，agent 先看到任务书 */

const got = (w: { ctx: { agents: { seen: { prompts: string[] } } } }) =>
  w.ctx.agents.seen.prompts;

test("开工作区失败、第一轮没开成：之后管理者再发话，任务书在最前，不是只有那一句指示", async () => {
  // 项目还不是 git 仓库：要独立工作区的活单开不出来
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo brief-a",
    label: "a",
  });
  assert.equal((r.error as { code: string }).code, "E_WORKSPACE");
  const job = w.store.jobs.find((j) => j.label === "a");
  assert.equal(job?.turn, 0, "第一轮没开成");
  // 主人把项目建成了仓库，管理者让它再来
  const g = (...a: string[]) => execFileSync("git", a, { cwd: w.ctx.work });
  g("init", "-q", "-b", "main");
  fs.writeFileSync(path.join(w.ctx.work, "a.txt"), "a\n");
  g("add", "-A");
  g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  const sent = await w.call("jobs__send", { job: "a", message: "try again" });
  assert.equal(sent.turn, 1);
  const prompt = await until(() => got(w).find((p) => p.includes("try again")));
  assert.match(prompt, /\[Task from the manager\]\s+TASK:echo brief-a/);
  assert.ok(
    prompt.indexOf("TASK:echo brief-a") < prompt.indexOf("try again"),
    "任务书在那句指示前面",
  );
});

test("还在排队就被取消、之后再发话：照样先给任务书；第二轮起不再重复给", async () => {
  const w = await world({ total: 1 });
  await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold front",
    workspace: "shared",
  });
  const b = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo brief-b",
    workspace: "shared",
  });
  assert.equal(b.state, "queued");
  const cancelled = await w.call("jobs__cancel", { job: b.job });
  assert.equal(cancelled.outcome, "cancelled");
  await until(() => got(w).some((p) => p.includes("TASK:hold front")));
  w.ctx.agents.release("front");
  await until(() => w.store.jobs[0]?.life === "idle");
  await w.call("jobs__send", { job: b.job, message: "go now" });
  const first = await until(() => got(w).find((p) => p.includes("go now")));
  assert.match(first, /\[Task from the manager\]\s+TASK:echo brief-b/);
  const job = w.store.job(String(b.job));
  await until(() => job?.life === "idle" && job.turn === 1);
  await w.call("jobs__send", { job: b.job, message: "second round" });
  const second = await until(() =>
    got(w).find((p) => p.includes("second round")),
  );
  assert.doesNotMatch(second, /\[Task from the manager\]/, "任务书只给一次");
});

test("正常派活：第一句话里任务书只有一份", async () => {
  const w = await world();
  await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo once",
    workspace: "shared",
  });
  const prompt = await until(() =>
    got(w).find((p) => p.includes("TASK:echo once")),
  );
  assert.equal(prompt.split("[Task from the manager]").length - 1, 1);
});
