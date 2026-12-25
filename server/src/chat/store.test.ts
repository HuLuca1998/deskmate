import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { ChatEvent } from "../contract/chat/events.ts";
import { SessionStore } from "./store.ts";

const said = (text: string): ChatEvent => ({ t: 1, type: "user", text });
const texts = (list: readonly ChatEvent[]) =>
  list.map((e) => (e.type === "user" ? e.text : ""));

test("对话全文只留最近用过的几份：久没用的淘汰出内存，之后追加序号照样对、再读内容不缺", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-"));
  const store = new SessionStore(dir, { sessions: 2, chars: 1e9 });
  for (const id of ["s1", "s2", "s3"])
    store.append(id, [said(`${id}-a`), said(`${id}-b`)]);
  assert.deepEqual(
    ["s1", "s2", "s3"].map((id) => store.cached(id)),
    [false, true, true],
    "最久没用的那份不在内存里了",
  );
  assert.equal(store.count("s1"), 2, "条数还记着，不用把全文读回来");
  assert.equal(store.append("s1", [said("s1-c")]), 2, "接着追加，序号接在后面");
  assert.equal(store.cached("s1"), false, "追加不把淘汰了的读回来");
  assert.deepEqual(texts(store.read("s1")), ["s1-a", "s1-b", "s1-c"]);
  assert.deepEqual(
    ["s1", "s2", "s3"].map((id) => store.cached(id)),
    [true, false, true],
    "刚读的留着，换成最久没用的 s2 出去",
  );
  // 换一个实例从盘上读：和内存里的一致
  assert.deepEqual(texts(new SessionStore(dir).read("s2")), ["s2-a", "s2-b"]);
});

test("按总字数也会淘汰；刚用的那份再大也留着；没有目录时内存就是全部，不淘汰", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-"));
  const store = new SessionStore(dir, { sessions: 99, chars: 300 });
  store.append("a", [said("x".repeat(200))]);
  store.append("b", [said("y".repeat(200))]);
  assert.deepEqual([store.cached("a"), store.cached("b")], [false, true]);
  store.append("c", [said("z".repeat(2000))]);
  assert.deepEqual([store.cached("b"), store.cached("c")], [false, true]);
  const mem = new SessionStore(undefined, { sessions: 1, chars: 1 });
  mem.append("a", [said("1")]);
  mem.append("b", [said("2")]);
  assert.deepEqual(texts(mem.read("a")), ["1"]);
  assert.deepEqual(texts(mem.read("b")), ["2"]);
});

test("上次写到一半留下的半行：丢掉它，接着追加的第一条不被它带坏", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-"));
  const first = new SessionStore(dir);
  first.append("s", [said("one")]);
  fs.appendFileSync(path.join(dir, "s.jsonl"), '{"t":1,"type":"user","te');
  const store = new SessionStore(dir);
  assert.deepEqual(texts(store.read("s")), ["one"]);
  assert.equal(store.append("s", [said("two")]), 1);
  assert.deepEqual(texts(new SessionStore(dir).read("s")), ["one", "two"]);
});
