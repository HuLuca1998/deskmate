import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { setup, until } from "./harness.test.ts";

/** 第一句话在等插件给开场文字（adr-027 §9.1）的那一会儿：这一轮已经算开始了 */

async function waiting(agent: "codex" | "agy" = "codex") {
  const h = setup(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { installed: async () => true },
  );
  const p = await h.projects.add();
  assert.ok(p);
  const { id } = await h.sessions.create(p.id, agent);
  await until(() => h.sessions.list()[0]?.status === "ready");
  let answer = () => {};
  h.sessions.contextPlugins = () => ["memory"];
  h.sessions.askContext = () =>
    new Promise((r) => {
      answer = () => r({ content: [{ type: "text", text: "用 pnpm" }] });
    });
  h.sessions.send(id, "hello");
  const stops = () =>
    h.sessions
      .get(id)
      .events.flatMap((e) => (e.type === "turnEnd" ? [e.stop] : []));
  const idle = () => until(() => !h.sessions.busy(id));
  return { ...h, id, stops, idle, answer: () => answer() };
}
const settle = () => new Promise((r) => setTimeout(r, 50));

test("等开场文字时读对话：算在跑，不误记停下；整轮只有一条收尾", async () => {
  const c = await waiting();
  assert.deepEqual(c.stops(), []);
  assert.equal(c.sessions.busy(c.id), true);
  assert.equal(c.sessions.list()[0]?.status, "running");
  assert.throws(() => c.sessions.send(c.id, "again"), {
    message: "err.chat.busy",
  });
  c.answer();
  await c.idle();
  assert.deepEqual(c.stops(), ["end_turn"]);
  assert.match(c.agents.prompts[0] ?? "", /用 pnpm[\s\S]*hello$/);
});

test("等开场文字时点停止：这句不发，开场文字留给下一句", async () => {
  const c = await waiting();
  await c.sessions.cancel(c.id);
  c.answer();
  await c.idle();
  assert.deepEqual(c.stops(), ["cancelled"]);
  assert.deepEqual(c.agents.prompts, []);
  c.sessions.send(c.id, "hi");
  await until(() => c.agents.prompts.length === 1);
  assert.match(c.agents.prompts[0] ?? "", /用 pnpm[\s\S]*hi$/);
});

test("带着开场文字的那句发的时候出错：开场文字留给下一句，只带一次", async () => {
  const c = await waiting();
  c.answer();
  await c.idle();
  // 第二个对话：第一句就出错
  c.sessions.askContext = async () => ({
    content: [{ type: "text", text: "用 pnpm" }],
  });
  const p = c.sessions.raw(c.id)?.projectId ?? "";
  const { id } = await c.sessions.create(p, "codex");
  await until(() => c.sessions.get(id).meta.status === "ready");
  const from = c.agents.prompts.length;
  const say = async (text: string) => {
    c.sessions.send(id, text);
    await until(() => !c.sessions.busy(id));
  };
  await say("TASK:crash");
  assert.ok(c.sessions.get(id).events.some((e) => e.type === "error"));
  await say("hi");
  await say("hello");
  const got = c.agents.prompts.slice(from);
  assert.match(got[1] ?? "", /用 pnpm[\s\S]*hi$/);
  assert.equal(got[2], "hello");
});

test("等开场文字时归档、删除：不再起进程，也不再往记录里写", async () => {
  for (const how of ["archive", "delete"] as const) {
    const c = await waiting();
    const started = c.agents.seen.env.length;
    if (how === "archive") await c.sessions.update(c.id, { archived: true });
    else c.sessions.delete(c.id);
    c.answer();
    await settle();
    assert.deepEqual(c.agents.prompts, []);
    assert.equal(c.agents.seen.env.length, started);
    if (how === "archive") {
      assert.deepEqual(c.stops(), ["cancelled"]);
      assert.equal(c.sessions.get(c.id).events.at(-1)?.type, "turnEnd");
      // 取消归档后照常能说
      await c.sessions.update(c.id, { archived: false });
      c.sessions.send(c.id, "hi");
      await until(() => c.agents.prompts.length === 1);
    } else {
      assert.deepEqual(c.sessions.list(), []);
      // 删掉的记录不能又冒出来
      c.sessions.shutdown();
      const left = fs.readdirSync(c.root, { recursive: true });
      assert.ok(left.length > 0);
      assert.ok(!left.some((f) => String(f).includes(c.id)), left.join(" "));
    }
  }
});

test("等开场文字时来了插话（agy）：排在主人那句后面", async () => {
  const c = await waiting("agy");
  assert.equal(await c.sessions.steer(c.id, "second"), "injected");
  await settle();
  assert.deepEqual(c.agents.prompts, []);
  c.answer();
  await c.idle();
  assert.match(c.agents.prompts[0] ?? "", /hello$/);
  assert.equal(c.agents.prompts[1], "second");
});

test("一句没说、进程闲着被关掉之后说第一句：照样等开场文字再发", async () => {
  const h = setup(undefined, undefined, 30);
  const p = await h.projects.add();
  const { id } = await h.sessions.create(p?.id ?? "", "codex");
  await until(() => h.agents.seen.env.length === 1);
  await until(() => h.sessions.list()[0]?.status === "idle");
  h.sessions.contextPlugins = () => ["memory"];
  h.sessions.askContext = async () => ({
    content: [{ type: "text", text: "用 pnpm" }],
  });
  h.sessions.send(id, "hello");
  await until(() => h.agents.prompts.length === 1);
  assert.match(h.agents.prompts[0] ?? "", /用 pnpm[\s\S]*hello$/);
});
