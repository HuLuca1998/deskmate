import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, until } from "./harness.test.ts";

/**
 * 引导（product.md 第 156 条）：主人排着的一句话不等这一轮跑完，当场送进正在跑的这一轮。
 * 假 agent 认 codex 的插话（testing/steering.ts），can.steer 才收。
 */

test("引导：话当场送进正在跑的这一轮，记成带 steer 的一句，不另开一轮；没有一轮在跑就是正常的一轮", async () => {
  const { projects, sessions, agents } = setup(undefined, {
    resume: true,
    steer: true,
  });
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  const count = (type: string) =>
    sessions.get(meta.id).events.filter((e) => e.type === type).length;
  sessions.send(meta.id, "TASK:hold a");
  await until(() => agents.prompts.length === 1);
  await sessions.steerTurn(meta.id, "also b");
  assert.ok(agents.log.includes("steer also b"));
  const said = sessions.get(meta.id).events.filter((e) => e.type === "user");
  assert.deepEqual(
    said.map((e) => [e.text, e.steer]),
    [
      ["TASK:hold a", undefined],
      ["also b", true],
    ],
  );
  // 还是原来那一轮：没有多一个 turnStart，agent 也没收到第二轮
  assert.equal(count("turnStart"), 1);
  assert.equal(sessions.list()[0]?.status, "running");
  agents.release("a");
  await until(() => count("turnEnd") === 1);
  assert.equal(agents.prompts.length, 1);
  // 这一轮跑完了再「引导」：没处可插，就是正常的一轮
  await sessions.steerTurn(meta.id, "hello");
  await until(() => count("turnEnd") === 2);
  assert.deepEqual(agents.prompts, ["TASK:hold a", "hello"]);
  assert.equal(
    sessions.get(meta.id).events.findLast((e) => e.type === "user")?.steer,
    undefined,
  );
  sessions.shutdown();
});

test("引导：这家现在收不了就报 steerFailed，对话里不多记一句", async () => {
  const { projects, sessions, agents } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  sessions.send(meta.id, "TASK:hold a");
  await until(() => agents.prompts.length === 1);
  await assert.rejects(sessions.steerTurn(meta.id, "also b"), /steerFailed/);
  const said = sessions.get(meta.id).events.filter((e) => e.type === "user");
  assert.deepEqual(
    said.map((e) => e.text),
    ["TASK:hold a"],
  );
  agents.release("a");
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  sessions.shutdown();
});

test("引导：正在压缩上下文时不收，不并进 /compact 那一轮", async () => {
  const { projects, sessions, agents } = setup(undefined, {
    resume: true,
    steer: true,
  });
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  let done = (_stop: string) => {};
  agents.compact.next = () =>
    new Promise((res) => {
      done = res;
    });
  sessions.send(meta.id, "/compact");
  await until(() => agents.prompts.length === 1);
  assert.equal(agents.prompts[0], "/compact", "这一轮现在是压缩");
  await assert.rejects(sessions.steerTurn(meta.id, "also b"), /steerFailed/);
  assert.ok(!agents.log.some((l) => l.startsWith("steer")), "没送给 agent");
  const said = sessions.get(meta.id).events.filter((e) => e.type === "user");
  assert.equal(said.length, 1, "对话里没多记一句");
  done("end_turn");
  await until(() =>
    sessions.get(meta.id).events.some((e) => e.type === "turnEnd"),
  );
  sessions.shutdown();
});
