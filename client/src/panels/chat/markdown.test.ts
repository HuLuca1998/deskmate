import assert from "node:assert/strict";
import { test } from "node:test";
import { splitBlocks } from "../../../../server/src/contract/chat/blocks.ts";
import { parseBlock, parseInlines, parseMarkdown } from "./markdown.ts";

test("块：标题、段落、围栏代码（流式没闭合的也算）、列表、表格、引用、分割线", () => {
  const md = [
    "# 标题 #",
    "第一行",
    "第二行",
    "```ts",
    "const x = 1;",
    "",
    "```",
    "3. 三",
    "4. 四",
    "   续行",
    "- 甲",
    "| 列一 | 列二 | 列三 |",
    "| :--- | ---: | :--: |",
    "| A | 42 |",
    "> 引用",
    "> **粗**",
    "---",
    "```bash",
    "echo streaming",
  ].join("\n");
  const kinds = parseMarkdown(md).map((b) => b.kind);
  assert.deepEqual(kinds, ["heading", "paragraph", "code", "list", "list", "table", "quote", "hr", "code"]);
  const b = parseMarkdown(md);
  assert.deepEqual(b[0], { kind: "heading", level: 1, inlines: [{ kind: "text", text: "标题" }] });
  assert.deepEqual(b[2], { kind: "code", lang: "ts", code: "const x = 1;\n" });
  assert.deepEqual(b[3]?.kind === "list" && [b[3].ordered, b[3].start, b[3].items.length], [true, 3, 2]);
  assert.deepEqual(b[3]?.kind === "list" && b[3].items[1]?.length, 3, "续行接在第二项后面");
  assert.deepEqual(b[5]?.kind === "table" && [b[5].aligns, b[5].rows.length], [["left", "right", "center"], 1]);
  assert.equal(b[6]?.kind === "quote" && b[6].blocks.length, 1);
  assert.deepEqual(b[8], { kind: "code", lang: "bash", code: "echo streaming" });
  assert.equal(
    parseMarkdown("###### 六级").at(0)?.kind === "heading" &&
      (parseMarkdown("###### 六级")[0] as { level: number }).level,
    4,
  );
});

test("像表格但第二行不是分隔线：还是段落", () => {
  assert.deepEqual(
    parseMarkdown("a | b\nc | d").map((b) => b.kind),
    ["paragraph"],
  );
});

test("行内：粗、斜、删、代码、转义；没闭合的原样留着；下划线标识符不是斜体", () => {
  assert.deepEqual(parseInlines("a **b** *c* ~~d~~ `` e ` `` \\*f\\*"), [
    { kind: "text", text: "a " },
    { kind: "strong", children: [{ kind: "text", text: "b" }] },
    { kind: "text", text: " " },
    { kind: "em", children: [{ kind: "text", text: "c" }] },
    { kind: "text", text: " " },
    { kind: "strike", children: [{ kind: "text", text: "d" }] },
    { kind: "text", text: " " },
    { kind: "code", text: "e `" },
    { kind: "text", text: " *f*" },
  ]);
  assert.deepEqual(parseInlines("**没闭合 `也没"), [{ kind: "text", text: "**没闭合 `也没" }]);
  assert.deepEqual(parseInlines("foo_bar_baz"), [{ kind: "text", text: "foo_bar_baz" }]);
  assert.deepEqual(parseInlines("_斜_"), [{ kind: "em", children: [{ kind: "text", text: "斜" }] }]);
  assert.deepEqual(parseInlines("_a_b"), [{ kind: "text", text: "_a_b" }], "收尾的 _ 后面挨着字母不算");
  assert.deepEqual(
    parseInlines("a\nb").map((n) => n.kind),
    ["text", "break", "text"],
  );
});

test("链接：http(s) 能点；文件路径只显示文字；javascript: 当原文", () => {
  assert.deepEqual(parseInlines("[文档](https://x.com/a)"), [
    { kind: "link", text: "文档", href: "https://x.com/a", external: true },
  ]);
  assert.deepEqual(parseInlines("[hello.ts](/p/src/hello.ts:3)"), [
    { kind: "link", text: "hello.ts", href: "/p/src/hello.ts:3", external: false },
  ]);
  assert.deepEqual(parseInlines("[x](javascript:alert(1))"), [{ kind: "text", text: "[x](javascript:alert(1))" }]);
  assert.deepEqual(parseInlines("[](https://x.com)"), [{ kind: "text", text: "[](https://x.com)" }]);
});

test("各块分开解析和整段解析一样（界面一块一块画的前提）", () => {
  const md = "段一\n\n```\na\n\nb\n```\n\n- x\n\n- y\n\n\n| a |\n| -- |\n| 1 |\n> q\n\n---";
  assert.deepEqual(
    splitBlocks(md).chunks.flatMap((c) => parseMarkdown(c)),
    parseMarkdown(md),
  );
});

test("解析一块：同样的内容（末尾空白不算）给同一份结果，最近的才记得", () => {
  const a = parseBlock("## 第 1 步\n\n");
  assert.equal(parseBlock("## 第 1 步"), a, "定下来时不再解析");
  assert.deepEqual(a, parseMarkdown("## 第 1 步"));
  for (let i = 0; i < 70; i++) parseBlock(`块 ${i}`);
  assert.notEqual(parseBlock("## 第 1 步"), a, "太久以前的忘了，重新解析");
  assert.deepEqual(parseBlock("```ts\nx\n"), [{ kind: "code", lang: "ts", code: "x" }]);
});
