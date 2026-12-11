import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProcessView } from "../../../server/src/contract/processes.ts";
import { groupProcesses, withCpuPercent } from "./processes.ts";

const p = (key: string, pid: number, cpuMs: number, extra: Partial<ProcessView> = {}): ProcessView => ({
  key,
  kind: key === "core" ? "core" : (key.split(":")[0] as ProcessView["kind"]),
  pid,
  state: "running",
  startedAt: 1,
  cpuMs,
  ...extra,
});

test("CPU 占用：同一进程两次采样的差 ÷ 经过时间；第一次、换了 pid、CPU 变少都不算", () => {
  const prev = { at: 1000, list: [p("core", 1, 500), p("plugin:a", 2, 100), p("plugin:b", 3, 900)] };
  const next = { at: 3000, list: [p("core", 1, 700), p("plugin:a", 9, 120), p("plugin:b", 3, 10)] };
  const rows = withCpuPercent(prev, next);
  assert.equal(rows[0]?.cpuPercent, 10);
  assert.equal(rows[1]?.cpuPercent, undefined);
  assert.equal(rows[2]?.cpuPercent, undefined);
  assert.equal(withCpuPercent(undefined, next)[0]?.cpuPercent, undefined);
});

test("分组：本体、agent、MCP、插件的顺序，组里退了的排后面", () => {
  const groups = groupProcesses([
    p("plugin:z", 5, 0),
    p("plugin:a", 4, 0, { state: "exited" }),
    p("core", 1, 0),
    p("mcp:x", 2, 0),
  ]);
  assert.deepEqual(
    groups.map((g) => g.kind),
    ["core", "mcp", "plugin"],
  );
  assert.deepEqual(
    groups[2]?.rows.map((r) => r.key),
    ["plugin:z", "plugin:a"],
  );
});
