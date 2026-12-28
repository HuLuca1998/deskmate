import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, until } from "./harness.test.ts";
import { toolAnswer, toolAsk } from "./tool-ask.ts";

test("对话是「完全放开」时网关的工具不再就地问，放行这一次；永远每次问的照旧问；换回别的档又问", async () => {
  const { projects, sessions, owner } = setup();
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  const token = "tok1";
  assert.equal(sessions.originOfMount(token)?.session, meta.id);
  const tool = { title: "Infra · add", effect: "local" as const, args: {} };
  try {
    await sessions.update(meta.id, {
      config: { id: "mode", value: "agent-full-access" },
    });
    assert.equal(sessions.access(meta.id), "full");
    assert.equal(await sessions.askTool(token, tool), "once");
    assert.equal(owner.list().length, 0, "没有开卡");
    // 插件要求永远每次问的（服务器和数据库的操作、删改连接）：照旧开卡
    const locked = sessions.askTool(token, { ...tool, noAlways: true });
    const req = await until(() => owner.list()[0]);
    owner.answer(req.id, { kind: "permission", optionId: "once" });
    assert.equal(await locked, "once");
    // 换回要问的档：照旧就地问
    await sessions.update(meta.id, { config: { id: "mode", value: "ask" } });
    const asking = sessions.askTool(token, tool);
    const again = await until(() => owner.list()[0]);
    owner.answer(again.id, { kind: "permission", optionId: "deny" });
    assert.equal(await asking, "deny");
  } finally {
    sessions.shutdown();
  }
});

test("网关工具的问主人卡：永远每次问的工具不给「总是允许」，答了也不认；没答上不算放行", () => {
  const tool = { title: "delete", effect: "outward" as const, args: { id: 1 } };
  assert.deepEqual(
    toolAsk(tool).options.map((o) => o.id),
    ["once", "always", "deny"],
  );
  assert.deepEqual(
    toolAsk({ ...tool, noAlways: true }).options.map((o) => o.id),
    ["once", "deny"],
  );
  const answered = (optionId: string) =>
    ({ state: "answered", answer: { kind: "permission", optionId } }) as never;
  assert.equal(toolAnswer(answered("once"), false), "once");
  assert.equal(toolAnswer(answered("always"), false), "always");
  assert.equal(toolAnswer(answered("always"), true), "deny");
  assert.equal(toolAnswer(answered("nope"), false), "deny");
  assert.equal(toolAnswer({ state: "cancelled" } as never, false), "timeout");
  assert.equal(toolAnswer({ state: "expired" } as never, false), "deny");
});

test("批准卡上的参数：密码、令牌打码；太长时留开头", () => {
  const card = toolAsk({
    title: "db_query",
    effect: "read",
    args: {
      host: "db.internal",
      password: "hunter2",
      nested: { api_key: "sk-123456" },
    },
  });
  assert.doesNotMatch(card.input ?? "", /hunter2|sk-123456/);
  assert.match(card.input ?? "", /db\.internal/);
  const long = toolAsk({
    title: "t",
    effect: "local",
    args: { path: "/start/here", blob: "x".repeat(20_000) },
  });
  assert.match(long.input ?? "", /^\{"path":"\/start\/here"/, "开头还在");
  assert.ok((long.input ?? "").length <= 4000 + 1);
});
