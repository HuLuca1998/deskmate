import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { test } from "node:test";
import { until } from "../sessions/harness.test.ts";
import { world } from "./jobs-harness.test.ts";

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
