import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allBlocks,
  appendBlocks,
  type Blocks,
  newBlocks,
  splitBlocks,
} from "./blocks.ts";

const MD = [
  "# 标题",
  "",
  "段落 **粗**",
  "",
  "```ts",
  "const a = 1;",
  "",
  "const b = 2;",
  "```",
  "",
  "- x",
  "- y",
  "",
  "",
  "~~~",
  "```",
  "",
  "~~~",
  "| a |",
  "| -- |",
  "| 1 |",
  "end",
].join("\n");

test("按空行切块：围栏里的空行不切，没闭合的围栏到底都算一块", () => {
  assert.deepEqual(
    splitBlocks("段一\n\n```\na\n\nb\n```\n\n- x\n\n\n- y").chunks,
    ["段一", "```\na\n\nb\n```", "- x", "- y"],
  );
  assert.deepEqual(splitBlocks("```\n没闭合\n\n还在里面").chunks, [
    "```\n没闭合\n\n还在里面",
  ]);
  assert.deepEqual(splitBlocks("~~~\n```\n\nx\n~~~\n\ny").chunks, [
    "~~~\n```\n\nx\n~~~",
    "y",
  ]);
  assert.deepEqual(splitBlocks("\n\n").chunks, []);
  assert.deepEqual(
    splitBlocks("```\na\n```ts\n\nb\n```\n\nc").chunks,
    ["```\na\n```ts\n\nb\n```", "c"],
    "带语言的 ``` 不是收尾",
  );
  assert.deepEqual(splitBlocks("甲\r\n\r\n乙").starts, [0, 3]);
  assert.deepEqual(
    splitBlocks("甲\r\r乙\r").chunks,
    ["甲", "乙\r"],
    "单独的 \\r 也是换行，末尾的先留着",
  );
});

/** 一个字一个字接上去，每一步都和整段切的对得上：定下来几块、tail 从哪开始、是不是停在一行半截上 */
function feed(md: string): Blocks {
  let b = newBlocks();
  for (let i = 1; i <= md.length; i++) {
    b = appendBlocks(b, md.slice(i - 1, i));
    const whole = splitBlocks(md.slice(0, i));
    const last = whole.chunks.length - 1;
    assert.deepEqual(allBlocks(b), whole.chunks);
    assert.equal(b.count, Math.max(0, last), `第 ${i} 个字`);
    assert.equal(b.tail, whole.text.slice(whole.starts[last]));
  }
  return b;
}

test("一个字一个字接上去：每一步的块都和整段切的一样；定下来的块不再变", () => {
  const b = feed(MD);
  feed(MD.replaceAll("\n", "\r\n"));
  feed("段\n \n  x\n\t\ny");
  feed("老式\r\r换行\rz\r");
  assert.equal(b.count, 4, "前面四块定下来了");
  // 停在半截、又不换行：只接字，还是半截（下一段接着走快路）
  const half = appendBlocks(appendBlocks(newBlocks(), "ab"), "cd");
  assert.deepEqual([half.tail, half.inLine, half.count], ["abcd", true, 0]);
  assert.equal(b.tail.startsWith("~~~\n```"), true, "只有最后一块在长");
  // 一次接一大段也一样
  assert.deepEqual(
    allBlocks(appendBlocks(newBlocks(), MD)),
    splitBlocks(MD).chunks,
  );
});

test("从旧版本接着叠：不改动别的版本看到的块", () => {
  const p = appendBlocks(newBlocks(), "a\n\nb");
  const a = appendBlocks(p, "\n\nc");
  const b2 = appendBlocks(p, "x\n\nd");
  assert.deepEqual(allBlocks(a), ["a", "b", "c"]);
  assert.deepEqual(allBlocks(b2), ["a", "bx", "d"]);
  assert.deepEqual(allBlocks(p), ["a", "b"]);
  const fresh: Blocks = newBlocks();
  appendBlocks(fresh, "q\n\nr");
  assert.deepEqual(newBlocks().done, [], "空的不共用");
});

test("四个反引号的围栏里套三个反引号：里面那对不算结束，整段还是一块", () => {
  const src = "````md\n```ts\nx\n```\n\nafter inner\n````\n\ntail";
  assert.deepEqual(splitBlocks(src).chunks, [
    "````md\n```ts\nx\n```\n\nafter inner\n````",
    "tail",
  ]);
});
