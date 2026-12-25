import assert from "node:assert/strict";
import { test } from "node:test";
import { toolAnswer, toolAsk } from "./tool-ask.ts";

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
