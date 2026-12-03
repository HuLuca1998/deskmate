import assert from "node:assert/strict";
import { test } from "node:test";
import { parseInlines, parseMarkdown } from "./markdown.ts";

test("parseMarkdown: 标题、段落、行内格式与安全链接", () => {
  const blocks = parseMarkdown(
    "# 主标题\n\n一段包含 **粗体**、*斜体*、`行内代码` 与 [文档](https://example.com) 的正文。\n\n坏链接 [点我](javascript:alert(1)) 当纯文本。",
  );
  assert.equal(blocks.length, 3);
  assert.equal(blocks[0]?.kind, "heading");
  assert.equal(blocks[0]?.kind === "heading" ? blocks[0].level : 0, 1);
  assert.equal(blocks[1]?.kind, "paragraph");
  if (blocks[1]?.kind === "paragraph") {
    assert.ok(blocks[1].inlines.some((n) => n.kind === "strong"));
    assert.ok(blocks[1].inlines.some((n) => n.kind === "em"));
    assert.ok(blocks[1].inlines.some((n) => n.kind === "code" && n.text === "行内代码"));
    assert.ok(blocks[1].inlines.some((n) => n.kind === "link" && n.href === "https://example.com"));
  }
  if (blocks[2]?.kind === "paragraph") {
    assert.ok(!blocks[2].inlines.some((n) => n.kind === "link"), "非 http/https 链接不能生成 link 节点");
  }
});

test("parseMarkdown: 围栏代码块（含流式未闭合）、列表与表格", () => {
  const md = [
    "```ts",
    "const x = 1;",
    "```",
    "",
    "- 第一项",
    "- 第二项",
    "",
    "| 列一 | 列二 |",
    "| :--- | ---: |",
    "| A | 42 |",
    "",
    "```bash",
    "echo streaming",
  ].join("\n");
  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 4);
  assert.deepEqual(blocks[0], { kind: "code", lang: "ts", code: "const x = 1;" });
  assert.equal(blocks[1]?.kind, "list");
  assert.equal(blocks[1]?.kind === "list" ? blocks[1].items.length : 0, 2);
  assert.equal(blocks[2]?.kind, "table");
  if (blocks[2]?.kind === "table") {
    assert.deepEqual(blocks[2].aligns, ["left", "right"]);
    assert.equal(blocks[2].rows.length, 1);
  }
  assert.deepEqual(blocks[3], { kind: "code", lang: "bash", code: "echo streaming" });
});

test("parseInlines: 下划线标识符不误判为斜体", () => {
  const nodes = parseInlines("foo_bar_baz");
  assert.deepEqual(nodes, [{ kind: "text", text: "foo_bar_baz" }]);
});
