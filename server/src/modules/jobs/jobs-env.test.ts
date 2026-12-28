import assert from "node:assert/strict";
import { test } from "node:test";
import { until } from "../sessions/harness.test.ts";
import { world } from "./jobs-harness.test.ts";

/** 分到的编号写进 agent 进程的环境（adr-036 §11、2026-12-28 补记）：编号只在起进程时读，换了号要重起 */

async function pooled() {
  const w = await world();
  w.store.saveSettings({
    ...w.store.settings,
    pools: [{ name: "port", kind: "numbered", values: ["7001", "7002"] }],
  });
  const seen = w.ctx.agents.seen;
  /** 每次起 agent 进程时环境里的编号 */
  const launched = () =>
    seen.env.map((e) => e.DESKMATE_RES_PORT).filter((v) => v !== undefined);
  const start = (task: string) =>
    w.call("jobs__start", {
      role: "worker",
      task,
      workspace: "shared",
      resources: { numbered: ["port"] },
    });
  const idle = (id: unknown) =>
    until(() => {
      const j = w.store.job(String(id));
      return j?.life === "idle" && j.outcome !== undefined ? j : undefined;
    });
  return { w, seen, launched, start, idle };
}

test("按轮拿的编号下一轮换了号：agent 进程先重起，环境里是新号，不是别的活单正在用的旧号", async () => {
  const { w, seen, launched, start, idle } = await pooled();
  const a = await start("TASK:echo a1");
  await idle(a.job);
  assert.deepEqual(launched(), ["7001"], "第一轮：进程带着 7001 起");
  // 另一路拿走了 7001，还在跑
  const b = await start("TASK:hold b");
  await until(() => seen.prompts.some((p) => p.includes("TASK:hold b")));
  assert.deepEqual(launched(), ["7001", "7001"]);
  // 第一路的第二轮只剩 7002
  await w.call("jobs__send", { job: a.job, message: "TASK:echo a2" });
  const prompt = await until(() =>
    seen.prompts.find((p) => p.includes("TASK:echo a2")),
  );
  assert.match(prompt, /port = 7002 \(env DESKMATE_RES_PORT\)/);
  assert.deepEqual(
    launched(),
    ["7001", "7001", "7002"],
    "第一路的进程带着新号重起了一次",
  );
  assert.ok(
    w.ctx.agents.log.some((l) => l.startsWith("resume ")),
    "重起后接的是原来的会话，上下文还在",
  );
  await idle(a.job);
  w.ctx.agents.release("b");
  await idle(b.job);
});

test("编号没变：下一轮不重起进程", async () => {
  const { w, seen, launched, start, idle } = await pooled();
  const a = await start("TASK:echo same1");
  await idle(a.job);
  await w.call("jobs__send", { job: a.job, message: "TASK:echo same2" });
  await until(() => seen.prompts.some((p) => p.includes("TASK:echo same2")));
  await idle(a.job);
  assert.deepEqual(launched(), ["7001"], "还是那一个进程");
  assert.equal(seen.env.length, 1);
});

test("起进程时活单还没来得及记下这个会话：凭会话上带的活单号照样取到编号；不是活单的对话什么都不带", async () => {
  const { w, seen, start } = await pooled();
  const a = await start("TASK:hold lease");
  await until(() => seen.prompts.some((p) => p.includes("TASK:hold lease")));
  // 建会话那一刻进程就起了，活单要等建完才记下它：这里造一个带着活单号、活单还没记的会话
  const early = await w.ctx.sessions.create(w.project.id, "codex", {
    manager: w.m.id,
    jobId: String(a.job),
  });
  assert.equal(w.store.bySession(early.id), undefined);
  assert.deepEqual(w.jobs.envOf(early.id), { DESKMATE_RES_PORT: "7001" });
  const plain = await w.ctx.sessions.create(w.project.id, "codex");
  assert.deepEqual(w.jobs.envOf(plain.id), {});
  w.ctx.agents.release("lease");
});
