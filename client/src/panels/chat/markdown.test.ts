import assert from "node:assert/strict";
import { test } from "node:test";
import { splitBlocks } from "../../../../server/src/contract/chat/blocks.ts";
import { type Block, parseBlock, parseInlines, parseMarkdown, parseTail } from "./markdown.ts";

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
  // 不带目录的「文件名:行号」是文件，不是协议；括号配平
  assert.deepEqual(parseInlines("[x](a.ts:20)"), [{ kind: "link", text: "x", href: "a.ts:20", external: false }]);
  assert.deepEqual(parseInlines("[x](long.ts:120:5)"), [
    { kind: "link", text: "x", href: "long.ts:120:5", external: false },
  ]);
  assert.deepEqual(parseInlines("[x](a.ts(30)) 后"), [
    { kind: "link", text: "x", href: "a.ts(30)", external: false },
    { kind: "text", text: " 后" },
  ]);
  assert.deepEqual(parseInlines("[x](mailto:a@b.c)"), [{ kind: "text", text: "[x](mailto:a@b.c)" }]);
  assert.deepEqual(parseInlines("[](https://x.com)"), [{ kind: "text", text: "[](https://x.com)" }]);
});

test("各块分开解析和整段解析一样（界面一块一块画的前提）", () => {
  const md = "段一\n\n```\na\n\nb\n```\n\n- x\n\n- y\n\n\n| a |\n| -- |\n| 1 |\n> q\n\n---";
  assert.deepEqual(
    splitBlocks(md).chunks.flatMap((c) => parseMarkdown(c)),
    parseMarkdown(md),
  );
});

test("解析一块：还在长的那块记住最后一次；定下来时（只差末尾空白）直接用；别的查最近的", () => {
  const a = parseTail("## 第 1 步\n\n");
  assert.equal(parseTail("## 第 1 步\n\n"), a, "同样的 tail 不再解析");
  assert.equal(parseBlock("## 第 1 步"), a, "定下来时不再解析");
  assert.deepEqual(a, parseMarkdown("## 第 1 步"));
  assert.deepEqual(parseBlock("## 第"), parseMarkdown("## 第"), "只是 tail 的开头、后面还有字的，不能拿 tail 的结果");
  const b = parseBlock("段落 b");
  assert.equal(parseBlock("段落 b"), b, "定下来的块记在最近表里");
  for (let i = 0; i < 70; i++) parseBlock(`块 ${i}`);
  assert.notEqual(parseBlock("段落 b"), b, "太久以前的忘了，重新解析");
  assert.deepEqual(parseBlock("```ts\nx\n"), [{ kind: "code", lang: "ts", code: "x" }]);
});

test("行首缩进三格以内都算开块；四格的、行首不可能开块的是段落里的字", () => {
  const kinds = (md: string) => parseMarkdown(md).map((b) => b.kind);
  assert.deepEqual(kinds("   # 标题"), ["heading"]);
  assert.deepEqual(kinds("   ~~~\nx"), ["code"]);
  assert.deepEqual(kinds("  ***"), ["hr"]);
  assert.deepEqual(kinds("  ___"), ["hr"]);
  assert.deepEqual(kinds("   + 项"), ["list"]);
  assert.deepEqual(kinds(" 12. 项"), ["list"]);
  assert.deepEqual(kinds("  > 引"), ["quote"]);
  assert.deepEqual(kinds("    # 不是标题"), ["paragraph"]);
  assert.deepEqual(kinds("段落\n- 项\n续"), ["paragraph", "list", "paragraph"], "段落遇到能开块的行就断");
  assert.deepEqual(kinds("段落\n1. 项"), ["paragraph", "list"]);
  assert.deepEqual(kinds("段落\n> 引"), ["paragraph", "quote"]);
  assert.deepEqual(kinds("段落\n文字 # 不在行首"), ["paragraph"]);
});

test("\\r\\n、单独的 \\r 都当换行", () => {
  assert.deepEqual(parseMarkdown("# a\r\nb\rc"), parseMarkdown("# a\nb\nc"));
  assert.deepEqual(parseMarkdown("```\r\nx\r\n```"), [{ kind: "code", lang: "", code: "x" }]);
});

test("行内：一长串普通字后面的每种标记都认得出来", () => {
  const long = "这是一段很长的中文正文，里面没有任何标记".repeat(3);
  const last = (s: string) => parseInlines(long + s).slice(1);
  assert.deepEqual(last("\nx"), [{ kind: "break" }, { kind: "text", text: "x" }]);
  assert.deepEqual(parseInlines(`${long}\\*`).at(-1), { kind: "text", text: `${long}*` });
  assert.deepEqual(last("`c`"), [{ kind: "code", text: "c" }]);
  assert.deepEqual(last("[a](https://x.com)"), [{ kind: "link", text: "a", href: "https://x.com", external: true }]);
  assert.deepEqual(last("*e*"), [{ kind: "em", children: [{ kind: "text", text: "e" }] }]);
  assert.deepEqual(parseInlines(`${long} _e_`).at(-1), { kind: "em", children: [{ kind: "text", text: "e" }] });
  assert.deepEqual(last("~~s~~"), [{ kind: "strike", children: [{ kind: "text", text: "s" }] }]);
  assert.deepEqual(last("` a `"), [{ kind: "code", text: "a" }], "两头各一个空格的代码去掉空格");
  assert.deepEqual(last("`  `"), [{ kind: "code", text: "  " }], "全是空格的不去");
});

test("流式时没闭合的代码块：末尾的换行不多画一行；真有空行、闭合了的照原样", () => {
  assert.deepEqual(parseTail("```\nx\n"), [{ kind: "code", lang: "", code: "x" }]);
  assert.deepEqual(parseTail("```\nx\n\n"), [{ kind: "code", lang: "", code: "x\n" }]);
  assert.deepEqual(parseTail("```\nx\n\n```"), [{ kind: "code", lang: "", code: "x\n" }]);
  assert.deepEqual(parseTail("```\n"), [{ kind: "code", lang: "", code: "" }]);
});

test("嵌套列表：缩进的子项是上一项里面的子列表，不拍平、不露横杠；有序套无序、列表里的代码块也认", () => {
  const [list] = parseMarkdown("- a\n  - b\n    - c\n  - b2\n- d");
  assert.ok(list?.kind === "list");
  assert.equal(list.items.length, 2, "顶层只有 a、d 两项");
  const sub = list.nested?.[0]?.[0];
  assert.ok(sub?.kind === "list");
  assert.deepEqual(
    sub.items.map((it) => it.map((x) => (x.kind === "text" ? x.text : "")).join("")),
    ["b", "b2"],
  );
  const subsub = sub.nested?.[0]?.[0];
  assert.ok(subsub?.kind === "list" && subsub.items.length === 1, "第三级");
  assert.equal(list.nested?.[1], undefined, "没有子块的项不占位");

  const [ol] = parseMarkdown("1. 第一步\n   - 细节\n   ```sh\n   ls\n   ```\n2. 第二步");
  assert.ok(ol?.kind === "list" && ol.ordered && ol.items.length === 2);
  assert.deepEqual(
    ol.nested?.[0]?.map((b) => b.kind),
    ["list", "code"],
  );
  const code = ol.nested?.[0]?.[1];
  assert.equal(code?.kind === "code" && code.code, "ls");

  const [plain] = parseMarkdown("- a\n  续行\n- b");
  assert.ok(
    plain?.kind === "list" && plain.items.length === 2 && plain.nested === undefined,
    "普通续行照旧接在这一项后面",
  );
});

test("引用和子列表套得再深也不抛：超过上限的那一层当普通文字", () => {
  const deep = parseMarkdown(`${">".repeat(3000)} x`);
  assert.equal(deep[0]?.kind, "quote");
  let n = 0;
  for (let b: Block | undefined = deep[0]; b?.kind === "quote"; b = b.blocks[0]) n++;
  assert.ok(n > 1 && n < 20, `层数有上限（${n}）`);
  const lines = Array.from({ length: 400 }, (_, k) => `${" ".repeat(k * 2)}- x`).join("\n");
  assert.doesNotThrow(() => parseMarkdown(lines));
});
