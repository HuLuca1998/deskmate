import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { until } from "../sessions/harness.test.ts";
import { world } from "./jobs-harness.test.ts";

/** 活单的对话在一轮进行中被主人归档、删掉（adr-036 2026-12-28 补记）：活单这一层要当场知道，不是一直停在「在跑」 */

const got = (w: { ctx: { agents: { seen: { prompts: string[] } } } }) =>
  w.ctx.agents.seen.prompts;

async function running(name: string) {
  const w = await world({ total: 1 });
  const r = await w.call("jobs__start", {
    role: "worker",
    task: `TASK:hold ${name}`,
    workspace: "shared",
  });
  await until(() => got(w).some((p) => p.includes(`TASK:hold ${name}`)));
  const job = w.store.job(String(r.job));
  assert.ok(job);
  assert.equal(job.life, "running");
  return { w, job, session: String(r.session) };
}

test("一轮进行中主人把活单的对话归档了：这一轮当场收尾、记成取消并叫醒管理者，名额放出来，时限撤掉（不会到点把对话自己取消归档再跑一轮）", async () => {
  const { w, job, session } = await running("arch");
  await w.ctx.sessions.update(session, { archived: true });
  await until(() => job.life === "idle");
  assert.equal(job.outcome, "cancelled");
  assert.match(job.reason ?? "", /archived its conversation/);
  const ev = await until(() => w.events.find((e) => e.kind === "turn_ended"));
  assert.equal(ev.level, "wake");
  assert.match(ev.line, /TURN_ENDED cancelled/);
  assert.equal(w.jobs.engine.timers.has(job.id), false, "这一轮的时限撤了");
  assert.notEqual(w.ctx.sessions.raw(session)?.archivedAt, undefined);
  // 只有一个名额：下一路马上能起，不是排队
  const next = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo next",
    workspace: "shared",
  });
  assert.notEqual(next.state, "queued");
});

test("一轮进行中主人把活单的对话删了：当场收尾并写明原因；之后管理者再发话当场回失败，不是卡在「在跑」把话一直排着", async () => {
  const { w, job, session } = await running("del");
  w.ctx.sessions.delete(session);
  await until(() => job.life === "idle");
  assert.equal(job.outcome, "cancelled");
  assert.match(job.reason ?? "", /deleted its conversation/);
  assert.ok(
    w.events.some(
      (e) => e.level === "wake" && /TURN_ENDED cancelled/.test(e.line),
    ),
  );
  const sent = await w.call("jobs__send", { job: job.id, message: "more" });
  assert.match(String(sent.delivery), /^failed: .*no longer exists/);
  assert.equal(sent.state, "idle");
  assert.equal(job.outcome, "failed");
  assert.equal(job.turn, 1, "没开成的那一轮不算数");
  assert.equal(job.pending, undefined, "话没有被排起来等一个不存在的对话");
  assert.equal(w.jobs.engine.timers.has(job.id), false);
  assert.ok(
    w.events.some(
      (e) => e.level === "wake" && /TURN_ENDED failed/.test(e.line),
    ),
  );
});

test("开一轮时对话正好又忙了：话排到这一轮结束再发；别的错不当成「忙」吞掉", async () => {
  const w = await world();
  const r = await w.call("jobs__start", {
    role: "worker",
    task: "TASK:echo one",
    workspace: "shared",
  });
  const job = w.store.job(String(r.job));
  assert.ok(job);
  await until(() => job.life === "idle" && job.outcome === "no_report");
  const sessions = w.ctx.sessions;
  const send = sessions.send.bind(sessions);
  sessions.send = () => {
    throw new ApiError(ERRORS.chatBusy);
  };
  const busy = await w.call("jobs__send", {
    job: job.id,
    message: "when free",
  });
  assert.equal(busy.state, "running");
  assert.equal(job.pending?.length, 1, "排着等这一轮结束");
  sessions.send = () => {
    throw new Error("disk full");
  };
  // 换一种错（不是「忙」）：把活单摆回空着再开一轮，这次算没开成
  job.life = "idle";
  delete job.pending;
  const failed = await w.call("jobs__send", { job: job.id, message: "again" });
  sessions.send = send;
  assert.match(
    String(failed.delivery),
    /^failed: could not start the turn: disk full/,
  );
  assert.equal(job.life, "idle");
  assert.equal(job.outcome, "failed");
  assert.equal(job.pending, undefined);
});
