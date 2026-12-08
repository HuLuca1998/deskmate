import assert from "node:assert/strict";
import { test } from "node:test";
import { dropOpen, listenOpen, type OpenDelivery, sendOpen } from "./open-bus.ts";

const file = (path: string, source: OpenDelivery["source"] = "user"): OpenDelivery => ({
  target: { kind: "file", project: "p", path },
  source,
});

test("页面没挂上时留最后一个，挂上马上给；follow 不留", () => {
  assert.equal(sendOpen("a", file("1.md")), false);
  assert.equal(sendOpen("a", file("2.md", "agent")), false);
  assert.equal(sendOpen("a", file("3.md", "follow")), false);
  const got: string[] = [];
  const off = listenOpen("a", (d) => got.push(`${d.source}:${"path" in d.target ? d.target.path : ""}`));
  assert.deepEqual(got, ["agent:2.md"]);
  assert.equal(sendOpen("a", file("4.md", "follow")), true);
  assert.deepEqual(got, ["agent:2.md", "follow:4.md"]);
  off();
  // 留着的只给一次：再挂上不会重放
  const again: unknown[] = [];
  listenOpen("a", (d) => again.push(d))();
  assert.deepEqual(again, []);
});

test("各页面互不相干；后来的监听顶掉先来的，先来的退订不影响后来的；面板关了丢掉留着的", () => {
  const b: unknown[] = [];
  const c: unknown[] = [];
  const offOld = listenOpen("b", () => b.push("old"));
  const offNew = listenOpen("b", () => b.push("new"));
  offOld();
  sendOpen("b", file("x"));
  sendOpen("c", file("y"));
  assert.deepEqual(b, ["new"]);
  dropOpen("c");
  listenOpen("c", (d) => c.push(d))();
  assert.deepEqual(c, []);
  offNew();
  assert.equal(sendOpen("b", file("z", "follow")), false);
});
