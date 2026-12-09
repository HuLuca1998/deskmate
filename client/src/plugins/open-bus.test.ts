import assert from "node:assert/strict";
import { test } from "node:test";
import { dropOpen, listenOpen, type OpenDelivery, openOutbox, sendOpen } from "./open-bus.ts";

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

test("发件箱：就绪前到的留最后一个；没回「收到」的在页面重新就绪时补发，回过的不再发", () => {
  const posted: string[] = [];
  const box = openOutbox((d) => posted.push("path" in d.target ? d.target.path : ""));
  box.send(file("1.md"));
  box.send(file("2.md"));
  assert.deepEqual(posted, []);
  box.ready();
  assert.deepEqual(posted, ["2.md"]);
  // 面板被挪动、iframe 重载：上一次发的落空了，新页面就绪时再来一遍
  box.ready();
  assert.deepEqual(posted, ["2.md", "2.md"]);
  box.received();
  box.ready();
  assert.deepEqual(posted, ["2.md", "2.md"]);
  // 就绪之后到的马上发
  box.send(file("3.md"));
  assert.deepEqual(posted, ["2.md", "2.md", "3.md"]);
});
