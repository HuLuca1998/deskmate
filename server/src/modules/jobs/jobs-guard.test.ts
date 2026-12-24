import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { test } from "node:test";
import { until } from "../sessions/harness.test.ts";
import { world } from "./jobs-harness.test.ts";
import { runShell } from "./sys.ts";

/** 对外派遣的护栏和异常收尾（adr-036）：不替主人提交、沙箱外的命令要过关、对话没了也收得了尾 */

test("task__service 是在 agent 的沙箱外面跑命令：禁用的命令照样禁、目录不出工作区、不到「跑命令不用问」的档先过管理者", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold svc",
    workspace: "shared",
    permissions: { tier: "edit", deny_commands: ["make up"] },
  });
  const s = String(r.session);
  await until(
    () => w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold svc")),
    3000,
  );
  const denied = await w.task(s, "task__service", {
    name: "a",
    command: "make up",
  });
  assert.equal(denied.isError, true);
  assert.match(denied.text, /not allowed for this job/);
  const outside = await w.task(s, "task__service", {
    name: "a",
    command: "npm run dev",
    cwd: "/",
  });
  assert.equal(outside.isError, true);
  assert.match(outside.text, /inside this job's workspace/);
  const up = await w.task(s, "task__service", {
    name: "a",
    command: "npm run dev",
    cwd: "../..",
  });
  assert.match(up.text, /inside this job's workspace/);
  // edit 档：没人批准就不起（这里管理者不答，等到时限）
  const before = w.events.filter((e) => e.kind === "permission").length;
  const pending = w.task(s, "task__service", {
    name: "web",
    command: "npm run dev",
  });
  await until(
    () => w.events.filter((e) => e.kind === "permission").length > before,
    3000,
  );
  const got = await pending;
  assert.equal(got.isError, true);
  assert.match(got.text, /did not approve/);
});

test("共用主人的主检出时不替它提交：主人手头没提交的改动、没跟踪的文件不会被 Deskmate 提交掉", async () => {
  const w = await world({ git: true });
  const log = () =>
    execFileSync("git", ["log", "--oneline"], { cwd: w.ctx.work })
      .toString()
      .trim()
      .split("\n").length;
  fs.writeFileSync(`${w.ctx.work}/owner-wip.txt`, "half done\n");
  const before = log();
  await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo x",
    workspace: "shared",
    permissions: { tier: "edit", commit: "system" },
  });
  await until(() => w.events.find((e) => e.kind === "turn_ended"), 5000);
  assert.equal(log(), before, "主检出里没有多出提交");
  assert.match(
    execFileSync("git", ["status", "--porcelain"], {
      cwd: w.ctx.work,
    }).toString(),
    /\?\? owner-wip\.txt/,
    "主人没跟踪的文件还是没跟踪",
  );
});

test("主人把这一路的对话删了：硬停照样返回，活单回到空着、记成失败，不卡在「在跑」占着名额", async () => {
  const w = await world({ total: 1 });
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold gone",
    workspace: "shared",
  });
  await until(() =>
    w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold gone")),
  );
  w.ctx.sessions.delete(String(r.session));
  const stopped = await Promise.race([
    w.call("jobs__cancel", { job: r.job, mode: "now" }),
    new Promise<"hung">((resolve) => setTimeout(() => resolve("hung"), 8000)),
  ]);
  assert.notEqual(stopped, "hung", "硬停的调用要返回");
  const job = w.store.jobs.find((j) => j.id === r.job);
  assert.equal(job?.life, "idle");
  // 名额回来了：只有一个名额时，下一路马上能起（不是排队）
  const next = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo next",
    workspace: "shared",
  });
  assert.notEqual(next.state, "queued");
});

test("验收和收尾命令：超时把整个进程组杀掉、话多不算超时、等输入的不挂着", async () => {
  const cwd = fs.mkdtempSync("/tmp/dm-shell-");
  const env = { ...process.env };
  // 孙进程攥着管道：只杀 shell 的话要等 30 秒
  const t0 = Date.now();
  const slow = await runShell(cwd, "sleep 30 & wait", 1000, env);
  assert.equal(slow.exit, 124);
  assert.match(slow.tail, /timed out/);
  assert.ok(
    Date.now() - t0 < 4000,
    `超时后要马上回来，实际 ${Date.now() - t0}ms`,
  );
  // 输出 20MB：照常结束，只留尾巴
  const loud = await runShell(
    cwd,
    "yes | head -c 20000000; echo END",
    20_000,
    env,
  );
  assert.equal(loud.exit, 0);
  assert.doesNotMatch(loud.tail, /timed out/);
  assert.match(loud.tail, /END$/);
  assert.ok(loud.tail.length <= 3100);
  // 等输入的命令：没有输入可读，马上结束
  const t1 = Date.now();
  const asking = await runShell(cwd, "read x; echo got=$x", 10_000, env);
  assert.ok(Date.now() - t1 < 3000);
  assert.match(asking.tail, /got=/);
  assert.equal((await runShell(cwd, "exit 7", 5000, env)).exit, 7);
  fs.rmSync(cwd, { recursive: true, force: true });
});

test("请求的编号只增：过了 100 条也各不相同；还在起、在验收时发来的话先排着", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold n",
    workspace: "shared",
  });
  await until(() =>
    w.ctx.agents.seen.prompts.some((p) => p.includes("TASK:hold n")),
  );
  const job = w.store.jobs.find((j) => j.id === r.job);
  assert.ok(job);
  const engine = w.jobs.engine;
  const ids = new Set<string>();
  for (let i = 0; i < 130; i++)
    ids.add(
      engine.newAsk(job, {
        kind: "permission",
        question: `q${i}`,
        options: ["allow", "deny"],
        noDefault: true,
      }).id,
    );
  assert.equal(ids.size, 130, "编号不重复");
  assert.equal(job.asks.length, 100, "只留最近 100 条");
  // 活单还在起 / 在验收：会话不忙，但不能现在就开一轮
  for (const life of ["starting", "verifying"] as const) {
    job.life = life;
    const said = await engine.deliver(job, `while ${life}`);
    assert.match(said, /^queued until/, life);
  }
  job.life = "running";
});
