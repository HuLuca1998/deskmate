import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalArgs,
  inferView,
  mcpResultOf,
  pickView,
  readToolViewData,
} from "./tool-views.ts";

const receipt = {
  kind: "receipt",
  summary: "写入记忆：别关正式版",
  receipt: {
    id: "r1",
    title: "别关正式版",
    scope: "本项目",
    changes: [{ label: "正文", after: "不要 pkill" }],
    undo: true,
  },
};

test("视图数据：回执、json、markdown 收；种类不认识、字段坏、太大的不收；摘要太长截掉", () => {
  assert.deepEqual(readToolViewData(receipt), receipt);
  assert.deepEqual(readToolViewData({ kind: "json", value: { a: 1 } }), {
    kind: "json",
    value: { a: 1 },
  });
  assert.equal(readToolViewData({ kind: "html", html: "<b>" }), undefined);
  assert.equal(
    readToolViewData({
      ...receipt,
      receipt: { ...receipt.receipt, undo: "yes" },
    }),
    undefined,
  );
  assert.equal(
    readToolViewData({ kind: "json", value: "x".repeat(40_000) }),
    undefined,
  );
  assert.equal(
    readToolViewData({ kind: "markdown", text: "a", summary: "x".repeat(81) })
      ?.summary,
    "x".repeat(80),
  );
  const disp = readToolViewData({
    kind: "dispatch",
    dispatch: {
      action: "start",
      session: "s1",
      role: "tester",
      text: "写用例",
    },
  });
  assert.ok(disp && disp.kind === "dispatch");
  assert.equal(disp.dispatch.action, "start");
  assert.equal(disp.dispatch.session, "s1");
  assert.equal(disp.dispatch.role, "tester");
  // 分越界夹到 0–100
  const rated = readToolViewData({
    kind: "dispatch",
    dispatch: { action: "rate", score: 150 },
  });
  assert.ok(rated && rated.kind === "dispatch");
  assert.equal(rated.dispatch.score, 100);
  // action 不认识不收
  assert.equal(
    readToolViewData({ kind: "dispatch", dispatch: { action: "nope" } }),
    undefined,
  );
});

test("MCP 结果：文字拼起来，结构化留着，图片只记类型，出错标出来；什么都没有回 undefined", () => {
  assert.deepEqual(
    mcpResultOf({
      content: [
        { type: "text", text: "a" },
        { type: "image", mimeType: "image/png", data: "AAAA" },
        { type: "text", text: "b" },
      ],
      structuredContent: { n: 2 },
      isError: true,
    }),
    { text: "a\nb", structured: { n: 2 }, images: ["image/png"], error: true },
  );
  assert.equal(mcpResultOf({ content: [] }), undefined);
  assert.equal(mcpResultOf("x"), undefined);
  // 结构化的本身没超、但和文字合起来太大：只留文字
  const fits = mcpResultOf({
    content: [{ type: "text", text: "t" }],
    structuredContent: { s: "x".repeat(31_000) },
  });
  assert.ok(fits?.structured);
  const big = mcpResultOf({
    content: [{ type: "text", text: "t".repeat(40_000) }],
    structuredContent: { s: "x".repeat(20_000) },
  });
  assert.equal(big?.structured, undefined);
  assert.equal(big?.text?.length, 24_000);
});

test("推断：结构化 → json；文字像 JSON 对象或数组 → json；别的 → markdown", () => {
  assert.equal(inferView({ structured: [1] }).kind, "json");
  assert.deepEqual(inferView({ text: ' {"a":1} ' }), {
    kind: "json",
    value: { a: 1 },
  });
  assert.equal(inferView({ text: "42" }).kind, "markdown");
  assert.equal(inferView({ text: "# 标题" }).kind, "markdown");
});

test("选视图：网关的插件视图 > 网关结果 > agent 的 MCP 结果 > agent 种类；MCP 没内容也不画成命令", () => {
  const base = { toolKind: "execute", diffs: [] };
  const view = readToolViewData(receipt);
  assert.ok(view);
  assert.equal(
    pickView({
      ...base,
      result: { text: "x" },
      call: { view, result: { text: "{}" } },
    }).kind,
    "receipt",
  );
  assert.equal(
    pickView({
      ...base,
      result: { text: "plain" },
      call: { result: { text: "[1]" } },
    }).kind,
    "json",
  );
  assert.equal(
    pickView({ ...base, result: { text: "plain" } }).kind,
    "markdown",
  );
  assert.deepEqual(pickView({ ...base, mcp: { server: "s", tool: "t" } }), {
    kind: "json",
    value: null,
  });
  assert.equal(pickView(base).kind, "command");
  assert.equal(pickView({ toolKind: "edit", diffs: [{}] }).kind, "diff");
});

test("参数的规范写法：键的顺序不同算一样；太长的不给", () => {
  assert.equal(
    canonicalArgs({ b: 1, a: { d: 2, c: 3 } }),
    '{"a":{"c":3,"d":2},"b":1}',
  );
  assert.equal(canonicalArgs({ a: 1, b: 2 }), canonicalArgs({ b: 2, a: 1 }));
  assert.equal(canonicalArgs(undefined), "{}");
  assert.equal(canonicalArgs({ s: "x".repeat(5000) }), undefined);
});
