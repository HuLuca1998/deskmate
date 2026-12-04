import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formAsk,
  normalizeUpdate,
  permissionAsk,
  readConfigOptions,
} from "./normalize.ts";

// 帧取自 2026-12 实测（adr-002）：codex-acp 2.13、agy 1.5

test("codex：命令输出在 _meta.terminal_output_delta 里，接到输出后面；退出码在 rawOutput", () => {
  const { events } = normalizeUpdate(
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "exec-1",
      status: "completed",
      rawOutput: { exit_code: 0 },
      _meta: {
        terminal_output_delta: { data: "hello.txt\n", terminal_id: "exec-1" },
      },
    },
    5,
  );
  assert.deepEqual(events, [
    {
      t: 5,
      type: "tool",
      tool: {
        id: "exec-1",
        status: "completed",
        append: "hello.txt\n",
        exit: 0,
      },
    },
  ]);
});

test("codex：_meta.terminal_exit 给退出码；content 只有 terminal 时不清空输出", () => {
  const { events } = normalizeUpdate(
    {
      sessionUpdate: "tool_call_update",
      toolCallId: "exec-1",
      content: [{ type: "terminal", terminalId: "exec-1" }],
      _meta: { terminal_exit: { exit_code: 2, signal: null } },
    },
    1,
  );
  const e = events[0];
  assert.ok(e?.type === "tool");
  assert.equal(e.tool.exit, 2);
  assert.equal(e.tool.output, undefined);
});

test("agy：rawOutput {output, exit_code}；命令行在 rawInput.CommandLine", () => {
  const { events } = normalizeUpdate(
    {
      sessionUpdate: "tool_call",
      toolCallId: "call_1",
      kind: "execute",
      title: "ls -la",
      status: "completed",
      rawInput: { CommandLine: "ls -la", WaitMsBeforeAsync: 5000 },
      rawOutput: { output: "total 0\n", exit_code: 0 },
      locations: [{ path: "/tmp/a" }],
    },
    1,
  );
  const e = events[0];
  assert.ok(e?.type === "tool");
  assert.deepEqual(e.tool, {
    id: "call_1",
    title: "ls -la",
    kind: "execute",
    status: "completed",
    input: "ls -la",
    output: "total 0\n",
    exit: 0,
    paths: ["/tmp/a"],
  });
});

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
    ).meta,
    { title: "列文件" },
  );
  assert.deepEqual(
    normalizeUpdate({ sessionUpdate: "usage_update", used: 10, size: 100 }, 1)
      .meta,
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

test("权限请求 → 权限卡：codex 的命令行、选项", () => {
  const ask = permissionAsk({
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
  });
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
    permissionAsk({ toolCall: { toolCallId: "a" }, options: [] }),
    undefined,
  );
});

test("提问表单：只认 form 模式，带上 toolCallId", () => {
  const schema = { type: "object", properties: {} };
  assert.deepEqual(
    formAsk({
      mode: "form",
      message: "?",
      requestedSchema: schema,
      toolCallId: "c",
    }),
    {
      kind: "form",
      message: "?",
      schema,
      toolId: "c",
    },
  );
  assert.equal(formAsk({ mode: "url", url: "https://x" }), undefined);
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
    ).events,
    [{ t: 1, type: "thought", text: "嗯", msg: "r1" }],
  );
});
