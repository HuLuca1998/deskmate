import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "../sessions/harness.test.ts";
import { world } from "./jobs-harness.test.ts";

/** 对外派遣里取消、请求、越界的几处时机（adr-036 §8、§9） */

const holding = (w: Awaited<ReturnType<typeof world>>, name: string) =>
  until(
    () =>
      w.ctx.agents.seen.prompts.some((p) => p.includes(`TASK:hold ${name}`))
        ? true
        : undefined,
    3000,
  );
const jobOf = (w: Awaited<ReturnType<typeof world>>, id: unknown) => {
  const job = w.store.jobs.find((j) => j.id === String(id));
  assert.ok(job);
  return job;
};

test("温和取消后它照做、交了报告：记成取消，不因为没到最短工作时长被送回去接着干；收尾期间不许改时限", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold g",
    workspace: "shared",
    limits: { min_work_s: 3600 },
  });
  const s = String(r.session);
  await holding(w, "g");
  const cancelled = await w.call("jobs__cancel", { job: r.job });
  assert.equal(cancelled.state, "wrapping");
  // 正在收尾时不许改时限：改了取消就悄悄失效
  const late = await w.call("jobs__send", {
    job: r.job,
    message: "more time",
    limits: { soft_s: 600 },
  });
  assert.match(JSON.stringify(late), /E_BUSY/);
  await w.task(s, "task__report", {
    summary: "stopping as asked",
    items: [{ criterion: "1", status: "partial", evidence: "half done" }],
  });
  w.ctx.agents.release("g");
  await until(() => (jobOf(w, r.job).life === "idle" ? true : undefined), 3000);
  assert.equal(jobOf(w, r.job).outcome, "cancelled");
  await new Promise((res) => setTimeout(res, 200));
  // 假 agent 不会插话：取消的那句指示排到这一轮结束才送到，它答完才算收尾。除此之外没有别的话送回去
  assert.equal(jobOf(w, r.job).nudges, 0, "没有因为「干得太短」被送回去");
  assert.equal(jobOf(w, r.job).life, "idle");
  assert.deepEqual(
    w.ctx.agents.seen.prompts
      .slice(1)
      .map((p) => /is stopping this job/.test(p)),
    [true],
  );
});

test("还在起就点马上停：等它起好就停下，调用很快返回，不是挂到这路活自己做完", async () => {
  const w = await world();
  const started = w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold s",
    workspace: "shared",
  });
  // 不等它起好就取消
  await until(() => (w.store.jobs[0] ? true : undefined));
  const job = w.store.jobs[0];
  assert.ok(job);
  const t0 = Date.now();
  const stopped = await w.call("jobs__cancel", { job: job.id, mode: "now" });
  await started;
  assert.ok(Date.now() - t0 < 5000, `用了 ${Date.now() - t0}ms`);
  assert.notEqual(stopped.state, "starting");
  await until(
    () => (jobOf(w, job.id).life === "idle" ? true : undefined),
    3000,
  );
  assert.equal(jobOf(w, job.id).outcome, "cancelled");
});

test("提问等不到答复、它按默认做法接着干：活单回到在跑，不是一直停在等答复", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold q",
    workspace: "shared",
  });
  const s = String(r.session);
  await holding(w, "q");
  const asking = w.task(s, "task__ask", {
    question: "which port?",
    options: ["3000", "8080"],
    default_action: "use 3000",
  });
  await until(
    () => (jobOf(w, r.job).life === "needs_input" ? true : undefined),
    3000,
  );
  const got = await asking;
  assert.equal(got.json?.answered, false);
  assert.equal(jobOf(w, r.job).life, "running");
  w.ctx.agents.release("q");
});

test("同一条禁用的命令第二轮再跑：照样报、照样停（不按文字去重）", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:hold v1",
    workspace: "shared",
    permissions: { deny_commands: ["rm -rf *"] },
  });
  const s = String(r.session);
  const bad = (id: string) =>
    w.ctx.sessions.hooks?.tool?.(s, {
      id,
      kind: "execute",
      input: "rm -rf build",
    } as never);
  await holding(w, "v1");
  bad("call-1");
  bad("call-1"); // 同一个调用的第二次更新：不重复处理
  await until(() => (jobOf(w, r.job).life === "idle" ? true : undefined), 3000);
  assert.equal(w.events.filter((e) => e.kind === "violation").length, 1);
  await w.call("jobs__send", {
    job: r.job,
    message: "TASK:hold v2",
    kind: "rework",
  });
  await holding(w, "v2");
  bad("call-2");
  await until(
    () =>
      w.events.filter((e) => e.kind === "violation").length === 2
        ? true
        : undefined,
    3000,
  );
  await until(() => (jobOf(w, r.job).life === "idle" ? true : undefined), 3000);
  assert.equal(jobOf(w, r.job).outcome, "stalled");
});

test("活单空着时主人自己在那个对话里说话：agent 要权限直接问主人，不先交给管理者等上十分钟", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo one",
    workspace: "shared",
  });
  const s = String(r.session);
  await until(() => (jobOf(w, r.job).life === "idle" ? true : undefined), 3000);
  const before = w.events.filter((e) => e.kind === "permission").length;
  w.ctx.sessions.send(s, "TASK:perm");
  await until(
    () =>
      w.ctx.owner.list().some((p) => p.sessionId === s) ? true : undefined,
    3000,
  );
  assert.equal(
    w.events.filter((e) => e.kind === "permission").length,
    before,
    "没有交给管理者",
  );
});

test("同一个角色同时开两路：各自的规矩里是各自的分支，不串", async () => {
  const w = await world({ git: true, total: 4 });
  const [a, b] = await Promise.all([
    w.call("jobs__start", {
      role: "worker",
      task: "TASK:hold p1",
      label: "one",
    }),
    w.call("jobs__start", {
      role: "worker",
      task: "TASK:hold p2",
      label: "two",
    }),
  ]);
  await holding(w, "p1");
  await holding(w, "p2");
  for (const [r, name] of [
    [a, "p1"],
    [b, "p2"],
  ] as const) {
    const branch = jobOf(w, r?.job).workspace?.branch;
    assert.ok(branch, "开了自己的分支");
    const prompt = w.ctx.agents.seen.prompts.find((p) =>
      p.includes(`TASK:hold ${name}`),
    );
    assert.ok(prompt?.includes(branch), `${name} 的规矩里应该是 ${branch}`);
  }
  assert.notEqual(
    jobOf(w, a?.job).workspace?.branch,
    jobOf(w, b?.job).workspace?.branch,
  );
  // 两路都还在起、会话还没记到活单上的那一刻（进程起得比记账快）：凭会话带的活单号认，不是猜「正在起的第一路」
  const one = jobOf(w, a?.job);
  const two = jobOf(w, b?.job);
  one.life = "starting";
  two.life = "starting";
  const fresh = {
    id: "not-recorded-yet",
    manager: two.manager,
    role: two.role,
    jobId: two.id,
  };
  const got = w.jobs.bridge(fresh as never)?.systemPrompt ?? "";
  assert.ok(
    got.includes(String(two.workspace?.branch)),
    "第二路拿到的是它自己的规矩",
  );
  assert.ok(!got.includes(String(one.workspace?.branch)));
  one.life = "running";
  two.life = "running";
});

test("任务书太长：当场回错并说明怎么办，不是收下之后重启时整张活单消失", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "x".repeat(100_001),
    workspace: "shared",
  });
  assert.match(JSON.stringify(r), /E_ARG/);
  assert.match(JSON.stringify(r), /too long/);
  assert.equal(w.store.jobs.length, 0);
});
