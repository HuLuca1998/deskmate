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

const errors = (s: Awaited<ReturnType<typeof opened>>) =>
  s.sessions
    .get(s.id)
    .events.flatMap((e) => (e.type === "error" ? [e.key] : []));

test("起进程时握手一直不回、主人点了停止：到点把进程收掉，这一轮记成停下，下一句照常能说", async () => {
  const s = await opened({ stopGraceMs: 60 });
  // 进程没了，下一句话要重新起一个
  s.agents.killAll();
  await until(() =>
    s.sessions.get(s.id).meta.status === "idle" ? true : undefined,
  );
  const before = errors(s).length;
  s.agents.faults.hangInit = true;
  s.sessions.send(s.id, "TASK:echo one");
  await until(() =>
    /running|starting/.test(s.sessions.get(s.id).meta.status)
      ? true
      : undefined,
  );
  await s.sessions.cancel(s.id);
  // 以前：握手没回来时手里没有连接，强停找不到东西可关，这一轮永远停不下来
  const ends = await ended(s, 1);
  assert.equal(
    ends.at(-1)?.type === "turnEnd" && ends.at(-1)?.stop,
    "cancelled",
  );
  assert.deepEqual(errors(s).slice(before), [], "强停不记成出错");
  s.agents.faults.hangInit = false;
  s.sessions.send(s.id, "TASK:echo two");
  const after = await ended(s, 2);
  assert.equal(
    after.at(-1)?.type === "turnEnd" && after.at(-1)?.stop,
    "end_turn",
  );
  s.sessions.shutdown();
});

test("接旧会话时卡住、被强停：不记「之前的上下文不记得了」，会话号还在，下一句接得上", async () => {
  const s = await opened({ stopGraceMs: 60 });
  s.sessions.send(s.id, "TASK:echo zero");
  await ended(s, 1);
  const acpId = s.sessions.raw(s.id)?.acpId;
  assert.ok(acpId);
  s.agents.killAll();
  await until(() =>
    s.sessions.get(s.id).meta.status === "idle" ? true : undefined,
  );
  const before = errors(s).length;
  s.agents.faults.hangResume = true;
  s.sessions.send(s.id, "TASK:echo one");
  await until(() =>
    s.agents.log.some((l) => l === `resume ${acpId}`) ? true : undefined,
  );
  await s.sessions.cancel(s.id);
  const ends = await ended(s, 2);
  assert.equal(
    ends.at(-1)?.type === "turnEnd" && ends.at(-1)?.stop,
    "cancelled",
  );
  assert.deepEqual(errors(s).slice(before), [], "上下文没丢，不该说丢了");
  assert.equal(s.sessions.raw(s.id)?.acpId, acpId);
  s.agents.faults.hangResume = false;
  s.sessions.send(s.id, "TASK:echo two");
  const after = await ended(s, 3);
  assert.equal(
    after.at(-1)?.type === "turnEnd" && after.at(-1)?.stop,
    "end_turn",
  );
  assert.equal(s.sessions.raw(s.id)?.acpId, acpId, "接上的还是原来那个会话");
  s.sessions.shutdown();
});
