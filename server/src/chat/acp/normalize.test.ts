import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "../../contract/chat/events.ts";
import {
  type Dialect,
  formAsk,
  hintAsks,
  normalizeUpdate,
  permissionAsk,
  readConfigOptions,
  toolPatch,
  withHints,
} from "./normalize.ts";

// 只测 ACP 标准字段（各家的写法在 agents/agents.test.ts）
const plain: Dialect = {};

test("改文件的 diff、文字内容、认不得的工具种类", () => {
  const { events } = normalizeUpdate(
    {
      sessionUpdate: "tool_call",
      toolCallId: "e1",
      kind: "weird",
      content: [
        { type: "diff", path: "/a.ts", oldText: null, newText: "x" },
        { type: "content", content: { type: "text", text: "done" } },
      ],
    },
    1,
    plain,
  );
  const e = events[0];
  assert.ok(e?.type === "tool");
  assert.equal(e.tool.kind, "other");
  assert.deepEqual(e.tool.diffs, [{ path: "/a.ts", old: null, new: "x" }]);
  assert.equal(e.tool.output, "done");
});

test("正文、思考、计划；标题、用量、配置项进元数据；别的不记", () => {
  assert.deepEqual(
    normalizeUpdate(
      {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "hi" },
      },
      1,
      plain,
    ).events,
    [{ t: 1, type: "text", text: "hi" }],
  );
  assert.deepEqual(
    normalizeUpdate(
      {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "嗯" },
      },
      1,
      plain,
    ).events,
    [{ t: 1, type: "thought", text: "嗯" }],
  );
  assert.deepEqual(
    normalizeUpdate(
      {
        sessionUpdate: "plan",
        entries: [{ content: "a", priority: "high", status: "in_progress" }],
      },
      1,
      plain,
    ).events,
    [
      {
        t: 1,
        type: "plan",
        entries: [{ content: "a", status: "in_progress" }],
      },
    ],
  );
  assert.deepEqual(
    normalizeUpdate(
      { sessionUpdate: "session_info_update", title: "列文件" },
      1,
      plain,
    ).meta,
    { title: "列文件" },
  );
  assert.deepEqual(
    normalizeUpdate(
      { sessionUpdate: "usage_update", used: 10, size: 100 },
      1,
      plain,
    ).meta,
    {
      usage: { used: 10, size: 100 },
    },
  );
  assert.deepEqual(
    normalizeUpdate(
      {
        sessionUpdate: "user_message_chunk",
        content: { type: "text", text: "x" },
      },
      1,
      plain,
    ),
    {
      events: [],
      meta: {},
    },
  );
});

test("配置项：分组拍平，当前值、说明、种类", () => {
  const got = readConfigOptions([
    {
      id: "model",
      name: "Model",
      category: "model",
      type: "select",
      currentValue: "b",
      options: [
        {
          group: "g",
          name: "G",
          options: [
            { value: "a", name: "A" },
            { value: "b", name: "B", description: "快" },
          ],
        },
      ],
    },
    { id: "bad" },
  ]);
  assert.deepEqual(got, [
    {
      id: "model",
      name: "Model",
      value: "b",
      category: "model",
      choices: [
        { value: "a", name: "A" },
        { value: "b", name: "B", description: "快" },
      ],
    },
  ]);
});

test("权限请求 → 权限卡：标准的 rawInput.command、选项", () => {
  const ask = permissionAsk(
    {
      sessionId: "s",
      toolCall: {
        toolCallId: "exec-2",
        title: "printf hi > a",
        rawInput: { command: "printf hi > a", cwd: "/w" },
        kind: "execute",
        status: "pending",
      },
      options: [
        { optionId: "allow_once", name: "Yes, proceed", kind: "allow_once" },
        { optionId: "cancel", name: "No", kind: "reject_once" },
        { optionId: "x", name: "坏的", kind: "maybe" },
      ],
    },
    plain,
  );
  assert.deepEqual(ask, {
    kind: "permission",
    title: "printf hi > a",
    toolKind: "execute",
    input: "printf hi > a",
    toolId: "exec-2",
    options: [
      { id: "allow_once", name: "Yes, proceed", kind: "allow_once" },
      { id: "cancel", name: "No", kind: "reject_once" },
    ],
  });
  assert.equal(
    permissionAsk({ toolCall: { toolCallId: "a" }, options: [] }, plain),
    undefined,
  );
});

test("提问表单：只认 form 模式，带上 toolCallId", () => {
  const schema = { type: "object", properties: {} };
  assert.deepEqual(
    formAsk(
      {
        mode: "form",
        message: "?",
        requestedSchema: schema,
        toolCallId: "c",
      },
      plain,
    ),
    {
      kind: "form",
      message: "?",
      schema,
      toolId: "c",
    },
  );
  assert.equal(formAsk({ mode: "url", url: "https://x" }, plain), undefined);
});

test("命令行：标准的 command（字符串或数组）、cmd；都没有就整个参数转成文字", () => {
  const input = (rawInput: unknown) =>
    toolPatch({ toolCallId: "a", rawInput }, plain)?.input;
  assert.equal(input({ command: "ls" }), "ls");
  assert.equal(input({ command: ["git", "status"] }), "git status");
  assert.equal(input({ cmd: "pwd" }), "pwd");
  assert.equal(
    input({ CommandLine: "ls" }),
    '{"CommandLine":"ls"}',
    "某一家自己的字段这里不认",
  );
});

test("withHints：按这家的写法给每道题写提示，不改原来的；hintAsks 只动表单卡", () => {
  const schema = {
    properties: { a: { type: "string" }, b: { _meta: { x: 1 } } },
  };
  const dialect: Dialect = {
    formHint: (name) => (name === "b" ? { secret: true } : {}),
  };
  const out = withHints(schema, dialect);
  assert.deepEqual(out.properties, {
    a: { type: "string" },
    b: { _meta: { x: 1, deskmate: { secret: true } } },
  });
  assert.deepEqual(schema.properties.b, { _meta: { x: 1 } }, "原来的没改");
  assert.equal(withHints(schema, plain), schema, "没有 formHint 原样回");
  const events: ChatEvent[] = [
    { t: 1, type: "text", text: "hi" },
    { t: 2, type: "ask", id: "q", ask: { kind: "form", message: "", schema } },
  ];
  const [text, ask] = hintAsks(events, dialect);
  assert.equal(text, events[0]);
  assert.ok(ask?.type === "ask" && ask.ask.kind === "form");
  assert.deepEqual(ask.ask.schema, out);
});

test("正文、思考带着 ACP 的 messageId；没有、不是字符串、太长的不记", () => {
  const chunk = (messageId: unknown) =>
    normalizeUpdate(
      {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "hi" },
        messageId,
      },
      1,
      plain,
    ).events;
  assert.deepEqual(chunk("m1"), [
    { t: 1, type: "text", text: "hi", msg: "m1" },
  ]);
  assert.deepEqual(chunk(undefined), [{ t: 1, type: "text", text: "hi" }]);
  assert.deepEqual(chunk(7), [{ t: 1, type: "text", text: "hi" }]);
  assert.deepEqual(chunk("x".repeat(201)), [
    { t: 1, type: "text", text: "hi" },
  ]);
  assert.deepEqual(
    normalizeUpdate(
      {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: "嗯" },
        messageId: "r1",
      },
      1,
      plain,
    ).events,
    [{ t: 1, type: "thought", text: "嗯", msg: "r1" }],
  );
});

test("MCP 调用：codex 报成 execute、rawInput 是 {server, tool, arguments} → 种类 mcp，参数只留 arguments，结果从 rawOutput 读", () => {
  const started = toolPatch(
    {
      toolCallId: "m1",
      kind: "execute",
      title: "deskmate: memory__memory_save",
      rawInput: {
        server: "deskmate",
        tool: "memory__memory_save",
        arguments: { title: "a", body: "b" },
      },
      _meta: { is_mcp_tool_call: true },
    },
    plain,
  );
  assert.equal(started?.kind, "mcp");
  assert.deepEqual(started?.mcp, {
    server: "deskmate",
    tool: "memory__memory_save",
    args: '{"body":"b","title":"a"}',
  });
  assert.equal(started?.input, '{"title":"a","body":"b"}');
  const done = toolPatch(
    {
      toolCallId: "m1",
      rawInput: { server: "deskmate", tool: "x", arguments: {} },
      rawOutput: {
        result: {
          content: [{ type: "text", text: "saved" }],
          structuredContent: { id: "m-1" },
        },
        error: null,
      },
    },
    plain,
  );
  assert.deepEqual(done?.result, { text: "saved", structured: { id: "m-1" } });
  const failed = toolPatch(
    {
      toolCallId: "m1",
      rawInput: { server: "s", tool: "t", arguments: {} },
      rawOutput: { result: null, error: { message: "boom" } },
    },
    plain,
  );
  assert.deepEqual(failed?.result, { text: "boom", error: true });
});

test("不是 MCP：普通命令照旧是 execute，没有 mcp 字段", () => {
  const p = toolPatch(
    { toolCallId: "c", kind: "execute", rawInput: { command: "ls" } },
    plain,
  );
  assert.equal(p?.kind, "execute");
  assert.equal(p?.mcp, undefined);
});

test("MCP 收尾那条只带 rawOutput：认出结果；别的 rawOutput 不当成 MCP", () => {
  const done = toolPatch(
    {
      toolCallId: "t1",
      status: "completed",
      rawOutput: {
        result: {
          content: [{ type: "text", text: "2 memories" }],
          structuredContent: { n: 2 },
        },
        error: null,
      },
    },
    plain,
  );
  assert.equal(done?.kind, "mcp");
  assert.equal(done?.result?.text, "2 memories");
  const failed = toolPatch(
    { toolCallId: "t2", rawOutput: { result: null, error: "boom" } },
    plain,
  );
  assert.deepEqual(failed?.result, { text: "boom", error: true });
  const exec = toolPatch(
    { toolCallId: "t3", rawOutput: { exit_code: 0, result: { content: [] } } },
    plain,
  );
  assert.equal(exec?.kind, undefined);
  assert.equal(exec?.result, undefined);
});

test("工具卡片、审批卡上的参数：密码打码，MCP 的 arguments 也一样", () => {
  const p = toolPatch(
    {
      toolCallId: "t1",
      rawInput: {
        server: "deskmate",
        tool: "infra_add",
        arguments: { name: "db", password: "hunter2" },
      },
    },
    {},
  );
  assert.ok(p?.input && !p.input.includes("hunter2"), p?.input);
  assert.ok(p?.mcp?.args && !p.mcp.args.includes("hunter2"));
  const q = toolPatch(
    { toolCallId: "t2", rawInput: { host: "h", token: "abc123" } },
    {},
  );
  assert.equal(q?.input, '{"host":"h","token":"***"}');
});
