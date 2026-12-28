import assert from "node:assert/strict";
import { test } from "node:test";
import { findRefs } from "../../../../../server/src/contract/chat/attachments.ts";
import {
  classify,
  fromFiles,
  insertMention,
  mentionAt,
  mentionResultsStale,
  mergeReady,
  type Pending,
  readyFiles,
  room,
  shrinkTo,
} from "./model.ts";

test("分类：图片按类型认，超过 50 MB、空文件不收", () => {
  assert.deepEqual(classify({ type: "image/png", size: 10 }), { kind: "image" });
  assert.deepEqual(classify({ type: "image/svg+xml", size: 10 }), { kind: "file" });
  assert.deepEqual(classify({ type: "", size: 10 }), { kind: "file" });
  assert.deepEqual(classify({ type: "image/png", size: 50 * 1024 * 1024 + 1 }), { error: "chat:attach.tooBig" });
  assert.deepEqual(classify({ type: "text/plain", size: 0 }), { error: "chat:attach.empty" });
});

test("缩图：长边超过 2000 才缩，按比例，不放大；gif 不缩", () => {
  assert.equal(shrinkTo(1999, 800, "image/png"), undefined);
  assert.deepEqual(shrinkTo(4000, 3000, "image/jpeg"), { width: 2000, height: 1500 });
  assert.deepEqual(shrinkTo(1000, 5000, "image/webp"), { width: 400, height: 2000 });
  assert.equal(shrinkTo(4000, 3000, "image/gif"), undefined);
});

test("上限：一次最多 10 个；只有传好的才发得出去", () => {
  const img = { kind: "image" as const, name: "a.png", stored: `${"a".repeat(32)}.png` };
  const list = [
    ...fromFiles([img, img]),
    { key: "u", name: "b", state: "uploading" as const, kind: "file" as const, size: 1 },
    { key: "e", name: "c", state: "error" as const, kind: "file" as const, error: "x" },
  ];
  assert.equal(room(list), 6);
  assert.equal(readyFiles(list).length, 2);
});

test("@：光标前在打 @ 才算；邮箱、中文标点后面的不算", () => {
  assert.deepEqual(mentionAt("看 @src/co", 9), { start: 2, q: "src/co" });
  assert.deepEqual(mentionAt("@", 1), { start: 0, q: "" });
  assert.equal(mentionAt("x@y", 3), undefined);
  assert.equal(mentionAt("@a.ts，然后", 9), undefined);
  assert.equal(mentionAt("@a b", 4), undefined);
  // 只看光标前：光标停在 @ 词里，后面还有字也算
  assert.deepEqual(mentionAt("@src 后面", 4), { start: 0, q: "src" });
});

test("@：选文件补空格，选文件夹不补好接着选；后面本来有空格不重复", () => {
  const at = { start: 2, q: "co" };
  assert.deepEqual(insertMention("看 @co", at, "src/composer.tsx", false), {
    text: "看 @src/composer.tsx ",
    caret: 20,
  });
  assert.deepEqual(insertMention("看 @co", at, "src/", true), { text: "看 @src/", caret: 7 });
  assert.deepEqual(insertMention("看 @co 吧", at, "a.ts", false), { text: "看 @a.ts 吧", caret: 8 });
});

test("@ 列表画着的是不是旧结果：还在取、或搜的字没跟上输入，都算旧的", () => {
  assert.equal(mentionResultsStale("comp", "comp", false), false);
  assert.equal(mentionResultsStale("comp", "co", false), true, "搜的字比输入慢半拍");
  assert.equal(mentionResultsStale("comp", "comp", true), true, "新结果还没回来");
});

test("从 @ 列表里选带空格的文件：插进去的是带引号的引用，发出去认得回同一个路径", () => {
  const typed = "see @My";
  const at = mentionAt(typed, typed.length);
  assert.ok(at);
  const got = insertMention(typed, at, "docs/My Notes.md", false);
  assert.equal(got.text, 'see @"docs/My Notes.md" ');
  assert.deepEqual(
    findRefs(got.text).map((r) => r.path),
    ["docs/My Notes.md"],
  );
  assert.equal(insertMention(typed, at, "src/a.ts", false).text, "see @src/a.ts ");
});

test("把传好的并进来：已经在的不重复，正在传的原样留着，可以放最前面，装不下的不并并报个数", () => {
  const img = (n: string) => ({ kind: "image" as const, name: `${n}.png`, stored: `${n.padEnd(32, "0")}.png` });
  const uploading: Pending = { key: "u1", name: "big.png", state: "uploading", kind: "image", size: 9 };
  const have = [...fromFiles([img("a")], 1), uploading];
  // 发送失败把刚发的那批放回来：这批里有一个框里已经有了（以前会变成两份）
  const back = mergeReady(have, [img("a"), img("b")], true, 2);
  assert.deepEqual(
    back.list.map((p) => p.name),
    ["b.png", "a.png", "big.png"],
  );
  assert.equal(back.over, 0);
  assert.equal(back.list.at(-1), uploading, "正在传的那张没被换掉");
  // 同一批里重复的也只并一次；默认接在后面
  const tail = mergeReady(have, [img("c"), img("c")], false, 3);
  assert.deepEqual(
    tail.list.map((p) => p.name),
    ["a.png", "big.png", "c.png"],
  );
  // 一句话最多带 10 个：装不下的不并，报出个数
  const full = fromFiles(
    Array.from({ length: 9 }, (_, i) => img(`f${i}`)),
    4,
  );
  const over = mergeReady(full, [img("x"), img("y"), img("z")], false, 5);
  assert.equal(over.list.length, 10);
  assert.equal(over.over, 2);
  assert.equal(readyFiles(over.list).at(-1)?.name, "x.png");
});
