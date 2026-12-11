import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProcessRow } from "../../lib/processes.ts";
import {
  canRestartProcess,
  formatCpuPercent,
  formatMemoryMb,
  parseExitReason,
  parseProcessKey,
  processRowId,
  resolveProcessName,
  splitDuration,
  summarizeProcesses,
} from "./services-helpers.ts";

test("parseProcessKey：提取 agent 命令名与 plugin / mcp 目标 id", () => {
  assert.deepEqual(parseProcessKey("core", "core"), {});
  assert.deepEqual(parseProcessKey("agent:codex-acp:9f2a1c", "agent"), { agentCommand: "codex-acp" });
  assert.deepEqual(parseProcessKey("agent:/usr/local/bin/agy-acp:ab12cd", "agent"), { agentCommand: "agy-acp" });
  assert.deepEqual(parseProcessKey("agent:codex-acp", "agent"), { agentCommand: "codex-acp" });
  assert.deepEqual(parseProcessKey("mcp:github", "mcp"), { targetId: "github" });
  assert.deepEqual(parseProcessKey("plugin:bench", "plugin"), { targetId: "bench" });
  assert.deepEqual(parseProcessKey("plugin:", "plugin"), {});
  assert.deepEqual(parseProcessKey("mcp:", "mcp"), {});
});

test("canRestartProcess：只允许有效的 plugin 和 mcp 重启", () => {
  assert.equal(canRestartProcess({ key: "core", kind: "core" }), false);
  assert.equal(canRestartProcess({ key: "agent:codex-acp:1a2b3c", kind: "agent" }), false);
  assert.equal(canRestartProcess({ key: "plugin:bench", kind: "plugin" }), true);
  assert.equal(canRestartProcess({ key: "mcp:linear", kind: "mcp" }), true);
  assert.equal(canRestartProcess({ key: "plugin:", kind: "plugin" }), false);
  assert.equal(canRestartProcess({ key: "bad-key", kind: "mcp" }), false);
});

test("resolveProcessName：优先用已登记显示名，查不到回退 id", () => {
  const lookup = {
    coreLabel: "Core",
    pluginName: (id: string) => (id === "bench" ? "Workbench Bench" : undefined),
    mcpName: (id: string) => (id === "fs" ? "Filesystem" : undefined),
  };
  assert.equal(resolveProcessName({ key: "core", kind: "core" }, lookup), "Core");
  assert.equal(resolveProcessName({ key: "agent:codex-acp:a1b2c3", kind: "agent" }, lookup), "codex-acp");
  assert.equal(resolveProcessName({ key: "plugin:bench", kind: "plugin" }, lookup), "Workbench Bench");
  assert.equal(resolveProcessName({ key: "plugin:unknown", kind: "plugin" }, lookup), "unknown");
  assert.equal(resolveProcessName({ key: "mcp:fs", kind: "mcp" }, lookup), "Filesystem");
  assert.equal(resolveProcessName({ key: "mcp:mystery", kind: "mcp" }, lookup), "mystery");
});

test("processRowId：同 key 不同 pid 或启动时间得到不同标识", () => {
  const a = processRowId({ key: "plugin:bench", pid: 100, startedAt: 1000 });
  const b = processRowId({ key: "plugin:bench", pid: 101, startedAt: 2000 });
  const c = processRowId({ key: "plugin:bench", pid: undefined, startedAt: 1000 });
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});

test("formatMemoryMb & formatCpuPercent：合法数字格式化，缺失或非法返回 undefined", () => {
  assert.equal(formatMemoryMb(undefined), undefined);
  assert.equal(formatMemoryMb(-1), undefined);
  assert.equal(formatMemoryMb(Number.NaN), undefined);
  assert.equal(formatMemoryMb(0), "0.0 MB");
  assert.equal(formatMemoryMb(512), "0.5 MB");
  assert.equal(formatMemoryMb(1024 * 64), "64.0 MB");

  assert.equal(formatCpuPercent(undefined), undefined);
  assert.equal(formatCpuPercent(-5), undefined);
  assert.equal(formatCpuPercent(0), "0.0%");
  assert.equal(formatCpuPercent(12.34), "12.3%");
});

test("splitDuration：按秒、分、小时、天分段，已退进程按退出时刻算", () => {
  const t0 = 1_000_000;
  assert.deepEqual(splitDuration(t0, t0 - 5000), { unit: "s", s: 0 });
  assert.deepEqual(splitDuration(t0, t0 + 45_000), { unit: "s", s: 45 });
  assert.deepEqual(splitDuration(t0, t0 + 60_000), { unit: "m", m: 1, s: 0 });
  assert.deepEqual(splitDuration(t0, t0 + 185_000), { unit: "m", m: 3, s: 5 });
  assert.deepEqual(splitDuration(t0, t0 + 3_600_000), { unit: "h", h: 1, m: 0 });
  assert.deepEqual(splitDuration(t0, t0 + (2 * 3600 + 17 * 60) * 1000), { unit: "h", h: 2, m: 17 });
  assert.deepEqual(splitDuration(t0, t0 + 26 * 3600 * 1000), { unit: "d", d: 1, h: 2 });
  // 已退出时以 exitedAt 为准，不再随 now 增长
  assert.deepEqual(splitDuration(t0, t0 + 999_000, t0 + 12_000), { unit: "s", s: 12 });
});

test("parseExitReason：区分正常退出、非零退出码、信号与其他错误", () => {
  assert.equal(parseExitReason(undefined), undefined);
  assert.equal(parseExitReason("   "), undefined);
  assert.deepEqual(parseExitReason("exit 0"), { kind: "clean" });
  assert.deepEqual(parseExitReason("exit 1"), { kind: "code", code: "1" });
  assert.deepEqual(parseExitReason("exit SIGTERM"), { kind: "signal", signal: "SIGTERM" });
  assert.deepEqual(parseExitReason("spawn ENOENT"), { kind: "raw", text: "spawn ENOENT" });
});

test("summarizeProcesses：统计活跃与退出数，仅累加活跃进程内存", () => {
  const rows: ProcessRow[] = [
    { key: "core", kind: "core", pid: 1, state: "running", startedAt: 1, rssKb: 102400 },
    { key: "plugin:bench", kind: "plugin", pid: 2, state: "starting", startedAt: 2, rssKb: 20480 },
    { key: "mcp:old", kind: "mcp", pid: 3, state: "exited", startedAt: 1, exitedAt: 5, rssKb: 99999 },
  ];
  assert.deepEqual(summarizeProcesses(rows), { active: 2, exited: 1, totalRssKb: 122880 });
  assert.deepEqual(summarizeProcesses([{ key: "core", kind: "core", state: "running", startedAt: 1 }]), {
    active: 1,
    exited: 0,
  });
});
