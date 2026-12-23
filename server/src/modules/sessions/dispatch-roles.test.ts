import assert from "node:assert/strict";
import { test } from "node:test";
import { breakdown } from "../../contract/chat/roles.ts";
import { tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";

/** 子代理的角色、调用记录、评分（adr-026 §3.9）：装配见 dispatch-harness.test.ts */

test("派活必须带角色代码：没有、不认识的被拒并列出可选的；角色决定用哪家 agent 和配置，角色介绍进系统提示词", async () => {
  const t = await tree();
  for (const args of [{ task: "TASK:echo x" }, { role: "nope", task: "x" }]) {
    const r = await t.call(t.lead, "start", args);
    assert.match(String(r.error), /role must be the code of an existing role/);
    assert.match(String(r.error), /worker, reviewer/);
  }
  const child = await t.start(t.lead, "TASK:echo r", "reviewer");
  const stored = t.sessions.raw(child);
  assert.ok(stored);
  assert.equal(stored.agent, "codex");
  assert.equal(stored.chosen.mode, "read-only");
  await until(() =>
    t.agents.log.includes("set mode=read-only") ? true : undefined,
  );
  assert.match(
    t.dispatch.bridge(stored).systemPrompt,
    /Your role: Reviewer\. terse reviewer/,
  );
  // 清单：代码、适用场景、次数
  const listed = (await t.call(t.lead, "roles")) as {
    roles: Record<string, unknown>[];
  };
  const reviewer = listed.roles.find((r) => r.role === "reviewer");
  assert.deepEqual(reviewer?.use_for, ["code review"]);
  assert.equal(reviewer?.calls, 1);
  t.sessions.shutdown();
});

test("每次调用记一行，上级打分：只能给自己派出去的打，分数要是 0–100 的整数；平均分只算评过的", async () => {
  const t = await tree();
  const other = (await t.sessions.create(t.project.id, "codex")).id;
  const a = await t.start(t.lead, "TASK:echo a", "reviewer");
  const b = await t.start(t.lead, "TASK:echo b", "reviewer");
  await until(() => (t.roles.unrated(t.lead).length === 2 ? true : undefined));
  const call = t.roles.call(a);
  assert.equal(call?.role, "reviewer");
  assert.equal(call?.result, "done");
  assert.deepEqual(call?.chosen, { mode: "read-only" });
  // 别人打不了、分数不对打不了
  for (const [who, score] of [
    [other, 80],
    [t.lead, 101],
    [t.lead, 7.5],
    [t.lead, "90"],
  ] as const)
    assert.match(
      String((await t.call(who, "rate", { id: a, score })).error),
      /Could not rate/,
    );
  assert.deepEqual(
    await t.call(t.lead, "rate", {
      id: a,
      score: 80,
      task_type: "code review",
      reason: "found the bug",
    }),
    { rated: a, score: 80 },
  );
  assert.deepEqual(
    t.roles.unrated(t.lead).map((c) => c.id),
    [b],
  );
  assert.deepEqual(t.roles.view().stats.reviewer, {
    calls: 2,
    rated: 1,
    average: 80,
  });
  // 主人另打的分不盖掉上级打的
  t.roles.ownerRate(a, 40);
  assert.equal(t.roles.call(a)?.score, 80);
  assert.equal(t.roles.call(a)?.ownerScore, 40);
  assert.equal(t.roles.call(a)?.reason, "found the bug");
  t.sessions.shutdown();
});

test("agent 按任务现建角色：存下来、标明是 agent 建的，拿回的代码能直接用来派活", async () => {
  const t = await tree();
  const made = await t.call(t.lead, "role_new", {
    name: "测试编写",
    agent: "codex",
    description: "writes focused unit tests",
    use_for: ["unit tests"],
    options: { mode: "auto", bad: 3 },
  });
  assert.equal(made.role, "role-1");
  const role = t.roles.get("role-1");
  assert.equal(role?.by, "agent");
  assert.deepEqual(role?.chosen, { mode: "auto" });
  const child = await t.start(t.lead, "TASK:echo z", "role-1");
  assert.equal(t.sessions.raw(child)?.role, "role-1");
  // 名字能变成代码的就用它；撞了往后排
  assert.equal(
    (
      await t.call(t.lead, "role_new", {
        name: "Test Writer!",
        agent: "codex",
        description: "x",
      })
    ).role,
    "test-writer",
  );
  // 字段不对的建不了
  assert.match(
    String(
      (await t.call(t.lead, "role_new", { name: "x", agent: "nope" })).error,
    ),
    /agent/,
  );
  t.sessions.shutdown();
});

test("角色服务：主人改角色不改「谁建的」；删掉后调用记录和统计还在", async () => {
  const t = await tree();
  await t.call(t.lead, "role_new", {
    name: "tmp",
    agent: "codex",
    description: "x",
  });
  const edited = t.roles.save(
    { code: "tmp", name: "Tmp 2", agent: "codex", intro: "y" },
    "owner",
  );
  assert.equal(edited.by, "agent");
  assert.equal(edited.name, "Tmp 2");
  const child = await t.start(t.lead, "TASK:echo q", "tmp");
  await until(() => (t.roles.call(child)?.result ? true : undefined));
  t.roles.remove("tmp");
  assert.equal(t.roles.get("tmp"), undefined);
  assert.equal(t.roles.view().stats.tmp?.calls, 1);
  assert.throws(() => t.roles.remove("tmp"));
  assert.throws(() => t.roles.save({ name: "", agent: "codex" }, "owner"));
  assert.throws(() =>
    t.roles.save({ code: "Bad Code", name: "x", agent: "codex" }, "owner"),
  );
  t.sessions.shutdown();
});

test("按维度打分：只留认识的维度里合法的分，总分没给取各维度的平均；什么都没给的不算打分", async () => {
  const t = await tree();
  const waiting = t.call(t.lead, "wait", { timeout_s: 5 });
  const child = await t.start(t.lead, "TASK:echo d");
  await waiting;
  assert.match(
    String((await t.call(t.lead, "rate", { id: child })).error),
    /Could not rate/,
  );
  assert.match(
    String(
      (
        await t.call(t.lead, "rate", {
          id: child,
          dimensions: { correct: 101, vibes: 90 },
        })
      ).error,
    ),
    /Could not rate/,
  );
  assert.deepEqual(
    await t.call(t.lead, "rate", {
      id: child,
      dimensions: {
        correct: 80,
        complete: 60,
        on_brief: 100,
        efficient: 41,
        vibes: 5,
      },
      task_type: "review",
    }),
    { rated: child, score: 70 },
  );
  assert.deepEqual(t.roles.call(child)?.dims, {
    correct: 80,
    complete: 60,
    on_brief: 100,
    efficient: 41,
  });
  // 总分给了就用给的
  await t.call(t.lead, "rate", {
    id: child,
    score: 55,
    dimensions: { correct: 90 },
  });
  assert.equal(t.roles.call(child)?.score, 55);
  assert.deepEqual(t.roles.call(child)?.dims, { correct: 90 });
  // 主人看的那一份里有每一次调用和按配置切开的统计
  const view = t.roles.view();
  assert.equal(view.calls.at(-1)?.id, child);
  assert.equal(view.configs[0]?.taskType, "review");
  t.sessions.shutdown();
});

test("按「agent + 配置 + 任务类型」切开的统计：配置项顺序不同算同一种；做完的和没做完的分开数；平均分、各维度、用时、用量只算有的", () => {
  const at = 1_000_000;
  const base = { parent: "p", role: "worker", agent: "codex" as const };
  const high = { model: "a", effort: "high" };
  const stats = breakdown([
    { ...base, id: "5", agent: "agy", chosen: high, startedAt: at },
    {
      ...base,
      id: "1",
      chosen: high,
      startedAt: at,
      endedAt: at + 120_000,
      result: "done",
      used: 1000,
      score: 80,
      dims: { correct: 90 },
      taskType: "review",
      ownerScore: 40,
    },
    {
      ...base,
      id: "2",
      chosen: { effort: "high", model: "a" },
      startedAt: at,
      endedAt: at + 60_000,
      result: "failed",
      used: 3000,
      score: 61,
      dims: { correct: 70, complete: 50 },
      taskType: "review",
    },
    { ...base, id: "3", chosen: high, startedAt: at, taskType: "review" },
    {
      ...base,
      id: "4",
      chosen: high,
      startedAt: at,
      endedAt: at + 1,
      result: "stopped",
    },
  ]);
  assert.deepEqual(stats, [
    {
      agent: "codex",
      chosen: high,
      taskType: "review",
      calls: 3,
      done: 1,
      failed: 1,
      rated: 2,
      average: 71,
      ownerAverage: 40,
      dims: { correct: 80, complete: 50 },
      minutes: 1.5,
      used: 2000,
    },
    { agent: "agy", chosen: high, calls: 1, done: 0, failed: 0, rated: 0 },
    {
      agent: "codex",
      chosen: high,
      calls: 1,
      done: 0,
      failed: 1,
      rated: 0,
      minutes: 0,
    },
  ]);
});
