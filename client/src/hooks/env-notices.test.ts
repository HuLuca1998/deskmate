import assert from "node:assert/strict";
import { test } from "node:test";
import type { JobView } from "../../../server/src/contract/environment.ts";
import { jobNotices, lastLine, noticeStyle } from "./env-notices.ts";

const job = (id: string, state: JobView["state"], more: Partial<JobView> = {}): JobView => ({
  id,
  tool: "codexAcp",
  action: "update",
  command: "npm install -g x",
  state,
  log: "",
  after: [],
  ...more,
});
const kinds = (prev: JobView[] | undefined, next: JobView[]) =>
  jobNotices(prev, next).map((n) => `${n.kind}:${n.job.id}`);

test("任务提示：新出现的进行中提示一次，之后还在跑不重复；结束了提示结果", () => {
  assert.deepEqual(kinds([], [job("a", "running"), job("b", "queued")]), ["running:a", "running:b"]);
  assert.deepEqual(kinds([job("a", "running")], [job("a", "running")]), []);
  assert.deepEqual(kinds([job("a", "queued")], [job("a", "running")]), [], "排队变成在跑不算新的");
  assert.deepEqual(kinds([job("a", "running")], [job("a", "done")]), ["done:a"]);
  assert.deepEqual(kinds([job("a", "done")], [job("a", "done")]), [], "结束了的不重复提示");
});

test("任务提示：刚打开时看到的旧结果不提示；两次推送之间就跑完的照样提示结果", () => {
  assert.deepEqual(kinds(undefined, [job("old", "failed", { error: "x" })]), []);
  assert.deepEqual(kinds([], [job("fast", "failed", { error: "boom" })]), ["failed:fast"]);
});

test("任务提示：失败带原因（没有 error 用输出最后一行）；依赖没装好算失败；主人取消的算取消", () => {
  const [a] = jobNotices([job("a", "running")], [job("a", "failed", { error: "exit 1" })]);
  assert.deepEqual(a?.kind === "failed" && a.detail, "exit 1");
  const [b] = jobNotices([job("b", "running")], [job("b", "failed", { log: "npm ERR! EACCES\n\n" })]);
  assert.deepEqual(b?.kind === "failed" && b.detail, "npm ERR! EACCES");
  const [c] = jobNotices([job("c", "queued")], [job("c", "cancelled", { error: "dependency" })]);
  assert.deepEqual(c?.kind === "failed" && c.detail, "dependency");
  assert.deepEqual(kinds([job("d", "running")], [job("d", "cancelled")]), ["cancelled:d"]);
  assert.equal(lastLine("a\r\nb\r\n  \n"), "b");
  assert.equal(lastLine("downloading 10%\rdownloading 80%\r"), "downloading 80%");
  assert.equal(lastLine("   \n\r  "), "");
});

test("提示的样子：进行中不用 loading（能点叉）、不自己走、转圈；结束换回会走的、不转圈", () => {
  const running = noticeStyle("running");
  assert.equal(running.type, "default");
  assert.equal(running.spinner, true);
  assert.equal(running.duration, Number.POSITIVE_INFINITY);
  for (const kind of ["done", "failed", "cancelled"] as const) {
    const s = noticeStyle(kind);
    assert.equal(s.spinner, false, kind);
    assert.ok(Number.isFinite(s.duration) && s.duration > 0, kind);
  }
  assert.equal(noticeStyle("done").type, "success");
  assert.equal(noticeStyle("failed").type, "error");
});
