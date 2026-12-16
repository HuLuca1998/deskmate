import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolItem } from "../../../../server/src/contract/chat/fold.ts";
import { pickView } from "../../../../server/src/contract/chat/tool-views.ts";
import {
  changeKind,
  contextHasDetails,
  diffLineStats,
  diffLines,
  isMcpTool,
  isMultilineChange,
  prettyJsonString,
  rawToolData,
  splitToolSegments,
  stripToolPrefix,
  toolDisplayTitle,
} from "./tool-views.ts";

const makeTool = (over: Partial<ToolItem> = {}): ToolItem => ({
  id: "t1",
  title: "",
  toolKind: "mcp",
  status: "completed",
  output: "",
  paths: [],
  diffs: [],
  start: 0,
  ...over,
});

test("stripToolPrefix：去掉服务前缀，保留纯工具名", () => {
  assert.equal(stripToolPrefix("memo__memory_save"), "memory_save");
  assert.equal(stripToolPrefix("files__search"), "search");
  assert.equal(stripToolPrefix("a__b__c"), "b__c");
  assert.equal(stripToolPrefix("memory_save"), "memory_save");
  assert.equal(stripToolPrefix("__leading"), "__leading");
  assert.equal(stripToolPrefix("trailing__"), "trailing__");
});

test("toolDisplayTitle：回执优先回执标题，其次 call.title，其次去掉前缀的 mcp.tool", () => {
  const receiptTool = makeTool({
    title: "deskmate: memo__memory_save",
    mcp: { server: "deskmate", tool: "memo__memory_save" },
    call: {
      id: "g1",
      tool: "memo__memory_save",
      title: "Save memory",
      state: "done",
      view: {
        kind: "receipt",
        receipt: { id: "r1", title: "写入记忆：发版清单", changes: [], undo: true },
      },
    },
  });
  assert.equal(toolDisplayTitle(receiptTool, pickView(receiptTool), undefined, "fallback"), "写入记忆：发版清单");

  const withCallTitle = makeTool({
    title: "deskmate: memo__memory_search",
    mcp: { server: "deskmate", tool: "memo__memory_search" },
    call: { id: "g2", tool: "memo__memory_search", title: "搜索记忆", state: "done" },
  });
  assert.equal(toolDisplayTitle(withCallTitle, pickView(withCallTitle), undefined, "fallback"), "搜索记忆");

  const onlyMcp = makeTool({
    title: "deskmate: memo__memory_get",
    mcp: { server: "deskmate", tool: "memo__memory_get" },
  });
  assert.equal(toolDisplayTitle(onlyMcp, pickView(onlyMcp), undefined, "fallback"), "memory_get");

  const execTool = makeTool({
    toolKind: "execute",
    title: "Run",
    input: "cat /proj/src/a.ts",
  });
  assert.equal(isMcpTool(execTool), false);
  assert.equal(toolDisplayTitle(execTool, pickView(execTool), "/proj", "fallback"), "cat src/a.ts");
});

test("splitToolSegments：回执单独成段，前后普通工具各自保持成组", () => {
  const a = makeTool({ id: "a", mcp: { server: "deskmate", tool: "memo__search" } });
  const b = makeTool({ id: "b", mcp: { server: "deskmate", tool: "memo__search" } });
  const r = makeTool({
    id: "r",
    call: {
      id: "g1",
      tool: "memo__save",
      state: "done",
      view: {
        kind: "receipt",
        receipt: { id: "m1", title: "Saved", changes: [], undo: true },
      },
    },
  });
  const c = makeTool({ id: "c", mcp: { server: "deskmate", tool: "memo__get" } });

  const segs = splitToolSegments([a, b, r, c]);
  assert.equal(segs.length, 3);
  assert.equal(segs[0]?.kind, "group");
  assert.deepEqual(segs[0]?.kind === "group" ? segs[0].tools.map((x) => x.id) : [], ["a", "b"]);
  assert.equal(segs[1]?.kind, "solo");
  assert.equal(segs[1]?.kind === "solo" ? segs[1].tool.id : "", "r");
  assert.equal(segs[2]?.kind, "group");
  assert.deepEqual(segs[2]?.kind === "group" ? segs[2].tools.map((x) => x.id) : [], ["c"]);
});

test("splitToolSegments：派遣卡片也单独成段，不被折进工具组", () => {
  const a = makeTool({ id: "a", mcp: { server: "deskmate", tool: "memo__search" } });
  const d = makeTool({
    id: "d",
    call: {
      id: "g2",
      tool: "agents__start",
      state: "done",
      view: { kind: "dispatch", dispatch: { action: "start", session: "s1", role: "tester" } },
    },
  });
  // 列角色这种不涉及某个下级的派遣动作照旧收进工具组；还在跑的派出（只有工具名和参数）也单独露出
  const r = makeTool({ id: "r", mcp: { server: "deskmate", tool: "agents__roles" } });
  const s = makeTool({ id: "s", mcp: { server: "deskmate", tool: "agents__start", args: '{"role":"x"}' } });
  const segs = splitToolSegments([a, r, d, s]);
  assert.deepEqual(
    segs.map((x) => (x.kind === "solo" ? `solo:${x.tool.id}` : `group:${x.tools.map((t) => t.id).join(",")}`)),
    ["group:a,r", "solo:d", "solo:s"],
  );
});

test("diffLines：逐行标出增删与保留，支持空串、单行、多行和 CRLF", () => {
  assert.deepEqual(diffLines("", ""), []);
  assert.deepEqual(diffLines("", "line 1\nline 2"), [
    { kind: "add", text: "line 1" },
    { kind: "add", text: "line 2" },
  ]);
  assert.deepEqual(diffLines("old 1\nold 2", ""), [
    { kind: "del", text: "old 1" },
    { kind: "del", text: "old 2" },
  ]);
  assert.deepEqual(diffLines("a\r\nb\r\nc", "a\nB\nc\nd"), [
    { kind: "same", text: "a" },
    { kind: "del", text: "b" },
    { kind: "add", text: "B" },
    { kind: "same", text: "c" },
    { kind: "add", text: "d" },
  ]);
  const lines = diffLines("keep 1\nremove me\nkeep 2\nold end", "keep 1\nkeep 2\nnew middle\nnew end");
  assert.deepEqual(lines, [
    { kind: "same", text: "keep 1" },
    { kind: "del", text: "remove me" },
    { kind: "same", text: "keep 2" },
    { kind: "del", text: "old end" },
    { kind: "add", text: "new middle" },
    { kind: "add", text: "new end" },
  ]);
  assert.deepEqual(diffLineStats(lines), { added: 2, removed: 2 });
});

test("changeKind 与 isMultilineChange：区分新增、移除、修改、未变化与多行", () => {
  assert.equal(changeKind({ after: "hello" }), "added");
  assert.equal(changeKind({ before: "hello" }), "removed");
  assert.equal(changeKind({ before: "a", after: "b" }), "changed");
  assert.equal(changeKind({ before: "same", after: "same" }), "unchanged");
  assert.equal(isMultilineChange({ after: "one line" }), false);
  assert.equal(isMultilineChange({ after: "line 1\nline 2" }), true);
  assert.equal(isMultilineChange({ before: "line 1\nline 2", after: "one" }), true);
});

test("rawToolData 与 prettyJsonString：格式化合法 JSON，保留非法文本", () => {
  assert.equal(prettyJsonString('{"a":1}'), '{\n  "a": 1\n}');
  assert.equal(prettyJsonString("{bad"), "{bad");
  const t = makeTool({
    call: { id: "g1", tool: "memo__search", args: '{"q":"x"}', state: "done" },
    result: { text: "ok", structured: { n: 1 } },
  });
  const raw = rawToolData(t);
  assert.equal(raw.args, '{\n  "q": "x"\n}');
  assert.ok(raw.result?.includes('"structured"'));
});

test("contextHasDetails：有条目或有超时插件时返回 true", () => {
  assert.equal(contextHasDetails([]), false);
  assert.equal(contextHasDetails([{ plugin: "memo", items: [], chars: 0 }]), false);
  assert.equal(contextHasDetails([{ plugin: "memo", items: [], chars: 0, late: true }]), true);
  assert.equal(contextHasDetails([{ plugin: "memo", items: [{ id: "1", title: "Rule" }], chars: 12 }]), true);
});
