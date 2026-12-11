import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { parseCpuTime, processStats } from "./stats.ts";

test("ps 的 CPU 时间：分:秒、时:分:秒、天-时:分:秒都认，坏的回 undefined", () => {
  assert.equal(parseCpuTime("0:01.50"), 1500);
  assert.equal(parseCpuTime("1:02:03.00"), 3_723_000);
  assert.equal(parseCpuTime("2-00:00:01"), 172_801_000);
  assert.equal(parseCpuTime(""), undefined);
  assert.equal(parseCpuTime("abc"), undefined);
});

test("processStats 量得到自己，已经退掉的进程不在结果里", async () => {
  const gone = spawnSync(process.execPath, ["-e", "0"]).pid;
  const stats = await processStats([process.pid, gone]);
  assert.ok((stats.get(process.pid)?.rssKb ?? 0) > 1000);
  assert.equal(stats.has(gone), false);
});
