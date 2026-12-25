import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, until } from "./harness.test.ts";

/** 对话进程出岔子时主人看到什么（chat/live.ts）：起不来要说原因、停不下来要能强停、没发出去的系统提示词不丢 */

async function opened(
  more?: Parameters<typeof setup>[6],
  bridge?: Parameters<typeof setup>[4],
) {
  const ctx = setup(
    undefined,
    { resume: true },
    60_000,
    undefined,
    bridge,
    undefined,
    more,
  );
  const project = await ctx.projects.add();
  assert.ok(project);
  const meta = await ctx.sessions.create(project.id, "codex");
  await until(() =>
    ctx.sessions.list()[0]?.status === "ready" ? true : undefined,
  );
  return { ...ctx, id: meta.id };
}

const ended = (s: Awaited<ReturnType<typeof opened>>, n: number) =>
  until(() => {
    const ends = s.sessions
      .get(s.id)
      .events.filter((e) => e.type === "turnEnd");
    return ends.length >= n &&
      !/running|starting/.test(s.sessions.get(s.id).meta.status)
      ? ends
      : undefined;
  });

test("发话时才起进程、建会话失败（没登录、配置被拒）：记成出错并带上原因，不是「已停止」", async () => {
  const s = await opened();
  s.agents.killAll();
  await until(() =>
    s.sessions.list()[0]?.status === "idle" ? true : undefined,
  );
  s.agents.faults.newSession = "not logged in";
  s.sessions.send(s.id, "hello");
  const ends = await ended(s, 1);
  assert.equal(ends.at(-1)?.type === "turnEnd" && ends.at(-1)?.stop, "error");
  const errors = s.sessions.get(s.id).events.filter((e) => e.type === "error");
  const failed = errors.find(
    (e) => e.type === "error" && e.key === "err.chat.agentFailed",
  );
  assert.ok(failed, JSON.stringify(errors));
  assert.match(JSON.stringify(failed), /not logged in/);
  s.sessions.shutdown();
});

test("点了停止、agent 不理：到点把连接关掉，这一轮记成停下（不是出错），下一句照常能说", async () => {
  const s = await opened({ stopGraceMs: 60 });
  s.sessions.send(s.id, "TASK:deaf");
  await until(() => (s.agents.seen.prompts.length === 1 ? true : undefined));
  await s.sessions.cancel(s.id);
  const ends = await ended(s, 1);
  assert.equal(
    ends.at(-1)?.type === "turnEnd" && ends.at(-1)?.stop,
    "cancelled",
  );
  assert.deepEqual(
    s.sessions.get(s.id).events.filter((e) => e.type === "error"),
    [],
    "强停不记成 agent 退出",
  );
  s.sessions.send(s.id, "TASK:echo again");
  const after = await ended(s, 2);
  assert.equal(
    after.at(-1)?.type === "turnEnd" && after.at(-1)?.stop,
    "end_turn",
  );
  s.sessions.shutdown();
});

test("拼在第一句话前面的系统提示词：那一句没发成，下一句还带；发成了就不再带", async () => {
  const RULES = "delegate with deskmate tools only";
  const s = await opened(undefined, () => ({ systemPrompt: RULES }));
  s.sessions.send(s.id, "TASK:crash");
  await ended(s, 1);
  s.sessions.send(s.id, "second");
  await ended(s, 2);
  s.sessions.send(s.id, "third");
  await ended(s, 3);
  assert.deepEqual(s.agents.seen.prompts, [
    `${RULES}\n\nTASK:crash`,
    `${RULES}\n\nsecond`,
    "third",
  ]);
  s.sessions.shutdown();
});
