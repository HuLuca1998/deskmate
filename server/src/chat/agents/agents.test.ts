import assert from "node:assert/strict";
import { test } from "node:test";
import { describeForm } from "../../contract/chat/form.ts";
import { AGENT_IDS } from "../../contract/chat/views.ts";
import { normalizeUpdate, withHints } from "../acp/normalize.ts";
import { agy } from "./agy.ts";
import { codex } from "./codex.ts";
import { AGENTS } from "./index.ts";

// 帧和表单取自 2026-12 实测（adr-002）：codex-acp 2.13、agy 1.5

test("登记表：每个 id 都有一家，id 对得上、有命令", () => {
  assert.ok(AGENT_IDS.length > 0);
  for (const id of AGENT_IDS) {
    assert.equal(AGENTS[id].id, id);
    assert.ok(AGENTS[id].command, id);
  }
});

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
    codex,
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
    codex,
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
    agy,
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

// 2026-12-03 实测录下的两家表单（adr-002 补记）
const AGY = {
  type: "object",
  properties: {
    q1: {
      type: "string",
      title: "这个新项目用哪种语言？",
      oneOf: [
        { const: "1", title: "Python" },
        { const: "2", title: "Go" },
      ],
    },
    q1_other: {
      type: "string",
      title: "Other",
      description: "Optional free-form answer to: 这个新项目用哪种语言？",
    },
  },
};

const CODEX = {
  type: "object",
  properties: {
    question_0: {
      title: "这个新项目用哪种语言？",
      _meta: { codex: { isOther: true, isSecret: false } },
      type: "string",
      oneOf: [
        { const: "Python", title: "Python" },
        { const: "Go", title: "Go" },
        {
          const: "None of the above",
          title: "None of the above",
          description: "Provide a different answer in the note field.",
        },
      ],
    },
    question_0_note: {
      type: "string",
      title: "Additional answer or note",
      _meta: {
        codex: { questionId: "question_0", role: "user_note", isSecret: false },
      },
    },
  },
};

test("agy：单选题，_other 挂到题上", () => {
  const [q, other] = describeForm(withHints(AGY, agy));
  assert.equal(q?.type, "single");
  assert.deepEqual(
    q?.options.map((o) => [o.value, o.label]),
    [
      ["1", "Python"],
      ["2", "Go"],
    ],
  );
  assert.equal(q?.other, "q1_other");
  assert.equal(other?.noteFor, "q1");
});

test("codex：单选题，user_note 按 questionId 挂上，选项说明留着", () => {
  const [q, note] = describeForm(withHints(CODEX, codex));
  assert.equal(q?.type, "single");
  assert.equal(
    q?.options[2]?.description,
    "Provide a different answer in the note field.",
  );
  assert.equal(q?.other, "question_0_note");
  assert.equal(note?.noteFor, "question_0");
  assert.equal(q?.otherOption, "None of the above");
  assert.equal(describeForm(withHints(AGY, agy))[0]?.otherOption, undefined);
});

test("codex 的补充文字按 questionId 认，不靠名字后缀", () => {
  const fields = describeForm(
    withHints(
      {
        type: "object",
        properties: {
          lang: { type: "string", oneOf: [{ const: "Go", title: "Go" }] },
          extra: {
            type: "string",
            _meta: { codex: { questionId: "lang", role: "user_note" } },
          },
        },
      },
      codex,
    ),
  );
  assert.equal(fields[0]?.other, "extra");
  assert.equal(fields[1]?.noteFor, "lang");
});

test("agy 的 _other 只认得出有对应题的；codex 的提示不当 agy 的读", () => {
  const fields = describeForm(
    withHints(
      {
        type: "object",
        properties: {
          x_other: { type: "string" },
          q: { type: "string", oneOf: [{ const: "1", title: "1" }] },
          note: {
            type: "string",
            _meta: { codex: { questionId: "q", role: "user_note" } },
          },
        },
      },
      agy,
    ),
  );
  assert.equal(fields[0]?.noteFor, undefined);
  assert.equal(fields[2]?.noteFor, undefined);
});

test("agy：我们网关的工具叫 mcp_deskmate_<工具> → 种类 mcp，按名字配对（参数没实测，不带）", () => {
  const { events } = normalizeUpdate(
    {
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "mcp_deskmate_memory__memory_save",
      kind: "other",
    },
    1,
    agy,
  );
  const e = events[0];
  assert.ok(e?.type === "tool");
  assert.equal(e.tool.kind, "mcp");
  assert.deepEqual(e.tool.mcp, {
    server: "deskmate",
    tool: "memory__memory_save",
  });
  const other = normalizeUpdate(
    {
      sessionUpdate: "tool_call",
      toolCallId: "t2",
      title: "run_command",
      kind: "execute",
    },
    1,
    agy,
  ).events[0];
  assert.ok(other?.type === "tool");
  assert.equal(other.tool.mcp, undefined);
});
