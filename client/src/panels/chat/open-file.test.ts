import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatItem, ToolItem } from "../../../../server/src/contract/chat/fold.ts";
import { codeTarget, followTarget, splitRefLabel, turnFiles } from "./open-file.ts";

const ROOT = "/Users/me/app";

test("拆分行号尾巴：支持 :行、:行:列、#L、括号，不合法行号或纯文件名不拆", () => {
  assert.deepEqual(splitRefLabel("server/src/a.ts:228"), { main: "server/src/a.ts", suffix: ":228" });
  assert.deepEqual(splitRefLabel("server/src/a.ts:228:4"), { main: "server/src/a.ts", suffix: ":228:4" });
  assert.deepEqual(splitRefLabel("package.json#L3-L10"), { main: "package.json", suffix: "#L3-L10" });
  assert.deepEqual(splitRefLabel("tools.tsx(42)"), { main: "tools.tsx", suffix: "(42)" });
  assert.deepEqual(splitRefLabel("README.md"), { main: "README.md" });
  assert.deepEqual(splitRefLabel("a.ts:0"), { main: "a.ts:0" });
  assert.deepEqual(splitRefLabel(":12"), { main: ":12" });
});

test("行内代码像文件才点得开：带目录要有扩展名，不带目录要是常见扩展名，行号照认", () => {
  const path = (text: string) => {
    const t = codeTarget(text, "p", ROOT);
    return t?.kind === "file" ? `${t.path}${t.line ? `@${t.line}` : ""}` : undefined;
  };
  assert.equal(path("server/src/plugins/plugin-api.ts:228"), "server/src/plugins/plugin-api.ts@228");
  assert.equal(path(`${ROOT}/docs/adr-017-对话与项目.md`), "docs/adr-017-对话与项目.md");
  assert.equal(path("README.md"), "README.md");
  assert.equal(path("package.json#L3"), "package.json@3");
  for (const no of [
    "ctx.open",
    "e.g",
    "npm run build",
    "a/b",
    "src/",
    "/etc/hosts",
    "foo()",
    "**/*.ts",
    "x".repeat(600),
  ])
    assert.equal(path(no), undefined, no);
});

const tool = (id: string, toolKind: ToolItem["toolKind"], paths: string[], diffs: string[] = []): ToolItem => ({
  id,
  title: id,
  toolKind,
  status: "completed",
  output: "",
  paths,
  diffs: diffs.map((p) => ({ path: p, old: "", new: "x" })),
  start: 0,
});
const tools = (...list: ToolItem[]): ChatItem => ({ key: list[0]?.id ?? "", kind: "tools", tools: list });

test("跟随：取最后一条读、改、挪的调用；搜索、跑命令不跟；项目外的路径跳过", () => {
  const items: ChatItem[] = [
    tools(tool("t1", "read", [`${ROOT}/a.ts`])),
    { key: "x", kind: "user", text: "hi", t: 0 },
    tools(
      tool("t2", "edit", ["/tmp/outside.ts", "src/b.ts"], [`${ROOT}/src/c.ts`]),
      tool("t3", "search", ["src/z.ts"]),
    ),
    tools(tool("t4", "execute", ["src/y.ts"])),
  ];
  assert.deepEqual(followTarget(items, "p", ROOT), {
    key: "t2",
    target: { kind: "file", project: "p", path: "src/c.ts" },
  });
  assert.equal(followTarget([tools(tool("t5", "read", ["/tmp/x"]))], "p", ROOT), undefined);
  assert.equal(followTarget([], "p", ROOT), undefined);
});

test("本轮涉及的文件：只算最后一条主人的话之后的，不重复，读过后来又改的算改过，搜索和命令不算", () => {
  const items: ChatItem[] = [
    tools(tool("old", "edit", [], ["before.ts"])),
    { key: "u", kind: "user", text: "go", t: 0 },
    tools(tool("r", "read", [`${ROOT}/src/a.ts:12`, "/tmp/out.ts"]), tool("s", "search", ["src/zzz.ts"])),
    tools(tool("e", "edit", ["docs/b.md"], [`${ROOT}/src/a.ts`]), tool("x", "execute", ["src/cmd.ts"])),
  ];
  assert.deepEqual(
    turnFiles(items, "p", ROOT).map((f) => `${f.edited ? "M" : "R"} ${"path" in f.target ? f.target.path : ""}`),
    ["M src/a.ts", "M docs/b.md"],
  );
  assert.deepEqual(turnFiles([tools(tool("r", "read", ["a.ts"]))], "p", ROOT), [
    { target: { kind: "file", project: "p", path: "a.ts" }, edited: false },
  ]);
  assert.deepEqual(turnFiles([], "p", ROOT), []);
});
