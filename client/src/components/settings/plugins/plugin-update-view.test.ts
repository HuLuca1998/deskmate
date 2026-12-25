import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginInfo, StagedPlugin } from "../../../../../server/src/contract/plugins/info.ts";
import type { PluginUpdateCheck } from "../../../../../server/src/contract/plugins/updates.ts";
import type { MarketEntry } from "../../../plugins/plugin-market.ts";
import type { UpdateOutcome } from "../../../plugins/plugin-updates.ts";
import {
  applyUpdateOutcomes,
  type CardFeedback,
  formatUpdateError,
  hasEffectiveUpdate,
  resolvePluginUpdateView,
  summarizeBatchOutcomes,
  summarizeMarketUpdates,
} from "./plugin-update-view.ts";

const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const NEWER = "3333333ccccccccccccccccccccccccccccccccc";

const t = (key: string, params?: Record<string, unknown>) =>
  params && Object.keys(params).length > 0 ? `${key}:${JSON.stringify(params)}` : key;

function plugin(id: string, version = "1.0.0", commit = OLD): PluginInfo {
  return {
    manifest: { id, version, name: id } as PluginInfo["manifest"],
    source: `https://github.com/example/${id}`,
    commit,
    enabled: true,
    status: "running",
  };
}

function marketEntry(id: string): MarketEntry {
  return {
    id,
    name: { "zh-CN": id, "en-US": id },
    summary: { "zh-CN": id, "en-US": id },
    repo: `https://github.com/example/${id}`,
    author: "tester",
    icon: "puzzle",
    tags: [],
  };
}

function staged(id: string, commit = NEW): StagedPlugin {
  return {
    token: `tok-${id}`,
    manifest: { id, version: "1.1.0", name: id } as StagedPlugin["manifest"],
    source: `https://github.com/example/${id}`,
    commit,
  };
}

test("hasEffectiveUpdate：装上的提交已追上 latest 时不算有更新，防重查期间闪烁", () => {
  const pOld = plugin("lyrics", "1.0.0", OLD);
  const pNew = plugin("lyrics", "1.1.0", NEW);
  const check: PluginUpdateCheck = { id: "lyrics", commit: OLD, latest: NEW, hasUpdate: true };

  assert.equal(hasEffectiveUpdate(undefined, check), false);
  assert.equal(hasEffectiveUpdate(pOld, undefined), false);
  assert.equal(hasEffectiveUpdate(pOld, { id: "lyrics", commit: OLD, latest: OLD, hasUpdate: false }), false);
  assert.equal(hasEffectiveUpdate(pOld, check), true);
  assert.equal(hasEffectiveUpdate(pNew, check), false, "当前已装上 NEW，旧 check 不应再报有更新");
});

test("formatUpdateError：ApiError 按 messages 翻并带 traceId，其它错误退回通用内部错误", () => {
  const apiErr = Object.assign(new Error("40010 err.plugin.incompatible"), {
    code: 40010,
    msg: "err.plugin.incompatible",
    params: { id: "lyrics" },
    traceId: "tr-42",
  });
  assert.deepEqual(formatUpdateError(apiErr, t), {
    message: 'messages:err.plugin.incompatible:{"id":"lyrics"}',
    traceId: "tr-42",
  });

  const noTrace = Object.assign(new Error("50000 err.offline"), {
    code: 50000,
    msg: "err.offline",
    params: {},
    traceId: "",
  });
  assert.deepEqual(formatUpdateError(noTrace, t), { message: "messages:err.offline" });

  assert.deepEqual(formatUpdateError(new Error("boom"), t), { message: "messages:err.internal" });
});

test("applyUpdateOutcomes：四种结果正确写入或清理反馈表", () => {
  const prev = new Map<string, CardFeedback>([
    ["keep", { kind: "latest" }],
    ["needs-review", { kind: "failed", error: { message: "old" } }],
  ]);
  const outcomes: UpdateOutcome[] = [
    { id: "ok", kind: "installed", list: [plugin("ok", "1.2.0", NEW)] },
    { id: "same", kind: "latest" },
    { id: "needs-review", kind: "review", staged: staged("needs-review") },
    {
      id: "broken",
      kind: "failed",
      error: Object.assign(new Error("40001 err.plugin.git"), {
        code: 40001,
        msg: "err.plugin.git",
        params: {},
        traceId: "tr-7",
      }),
    },
  ];
  const next = applyUpdateOutcomes(prev, outcomes, t);

  assert.deepEqual(next.get("keep"), { kind: "latest" });
  assert.deepEqual(next.get("ok"), { kind: "updated", version: "1.2.0", commit: NEW });
  assert.deepEqual(next.get("same"), { kind: "latest" });
  assert.equal(next.has("needs-review"), false, "进审批卡后清掉旧的失败反馈");
  assert.deepEqual(next.get("broken"), {
    kind: "failed",
    error: { message: "messages:err.plugin.git", traceId: "tr-7" },
  });
});

test("resolvePluginUpdateView：未装、更新中、审批中、有新版、更新失败保留重试、查失败安静提示", () => {
  const empty = resolvePluginUpdateView({
    installed: undefined,
    check: { id: "lyrics", commit: OLD, latest: NEW, hasUpdate: true },
    busy: true,
    review: staged("lyrics"),
    feedback: { kind: "updated" },
  });
  assert.equal(empty.installed, false);
  assert.equal(empty.badge, "none");
  assert.equal(empty.hasUpdate, false);

  const p = plugin("lyrics", "1.0.0", OLD);
  const availCheck: PluginUpdateCheck = { id: "lyrics", commit: OLD, latest: NEW, hasUpdate: true };

  // 更新中优先于一切
  const updating = resolvePluginUpdateView({
    installed: p,
    check: availCheck,
    busy: true,
    review: staged("lyrics"),
    feedback: { kind: "failed", error: { message: "x" } },
  });
  assert.equal(updating.badge, "updating");
  assert.equal(updating.updateError, undefined);
  assert.equal(updating.checkError, undefined);

  // 审批卡优先于有新版
  const inReview = resolvePluginUpdateView({
    installed: p,
    check: availCheck,
    busy: false,
    review: staged("lyrics"),
    feedback: { kind: "failed", error: { message: "x" } },
  });
  assert.equal(inReview.badge, "review");
  assert.equal(inReview.updateError, undefined);

  // 有新版且上次更新失败：既标有新版（允许重试）又显示失败原因
  const failedRetry = resolvePluginUpdateView({
    installed: p,
    check: availCheck,
    busy: false,
    review: undefined,
    feedback: { kind: "failed", error: { message: "network down", traceId: "t1" } },
  });
  assert.equal(failedRetry.badge, "update-available");
  assert.equal(failedRetry.shortCommit, "1111111");
  assert.equal(failedRetry.latestShortCommit, "2222222");
  assert.deepEqual(failedRetry.updateError, { message: "network down", traceId: "t1" });

  // 有更新后又来了更新提交：旧的 updated 反馈被压掉，重新标 update-available
  const newerArrived = resolvePluginUpdateView({
    installed: plugin("lyrics", "1.1.0", NEW),
    check: { id: "lyrics", commit: NEW, latest: NEWER, hasUpdate: true },
    busy: false,
    review: undefined,
    feedback: { kind: "updated", version: "1.1.0", commit: NEW },
  });
  assert.equal(newerArrived.badge, "update-available");
  assert.equal(newerArrived.latestShortCommit, "3333333");

  // 刚更新完，check 已经追平：显示 updated
  const updated = resolvePluginUpdateView({
    installed: plugin("lyrics", "1.1.0", NEW),
    check: { id: "lyrics", commit: NEW, latest: NEW, hasUpdate: false },
    busy: false,
    review: undefined,
    feedback: { kind: "updated", version: "1.1.0", commit: NEW },
  });
  assert.equal(updated.badge, "updated");
  assert.equal(updated.version, "1.1.0");
  assert.equal(updated.hasUpdate, false);

  // 查远端失败：安静标出 checkError，不盖成有新版
  const checkErr = resolvePluginUpdateView({
    installed: p,
    check: { id: "lyrics", commit: OLD, hasUpdate: false, error: "Could not resolve host" },
    busy: false,
    review: undefined,
    feedback: undefined,
  });
  assert.equal(checkErr.badge, "none");
  assert.equal(checkErr.checkError, "Could not resolve host");
});

test("summarizeMarketUpdates：只统计市场里已装项，审批中的不重复进一键更新队列", () => {
  const entries = [marketEntry("lyrics"), marketEntry("monitor"), marketEntry("workspace"), marketEntry("uninstalled")];
  const plugins = [
    plugin("lyrics", "1.0.0", OLD),
    plugin("monitor", "1.0.0", OLD),
    plugin("workspace", "1.0.0", OLD),
    plugin("third-party", "1.0.0", OLD), // 非市场插件
  ];
  const checks = new Map<string, PluginUpdateCheck>([
    ["lyrics", { id: "lyrics", commit: OLD, latest: NEW, hasUpdate: true }],
    ["monitor", { id: "monitor", commit: OLD, latest: NEW, hasUpdate: true }],
    ["workspace", { id: "workspace", commit: OLD, hasUpdate: false, error: "repo missing" }],
    ["third-party", { id: "third-party", commit: OLD, latest: NEW, hasUpdate: true }],
  ]);
  const busy = new Set<string>(["lyrics"]);
  const reviews = new Map<string, StagedPlugin>([["monitor", staged("monitor")]]);

  const summary = summarizeMarketUpdates(entries, plugins, checks, busy, reviews);
  assert.deepEqual(summary, {
    total: 4,
    installedCount: 3,
    availableIds: ["lyrics", "monitor"],
    actionableIds: ["lyrics"],
    updatingCount: 1,
    reviewCount: 1,
    checkErrorCount: 1,
  });
});

test("summarizeBatchOutcomes：逐类计数", () => {
  const outcomes: UpdateOutcome[] = [
    { id: "a", kind: "installed", list: [] },
    { id: "b", kind: "installed", list: [] },
    { id: "c", kind: "latest" },
    { id: "d", kind: "review", staged: staged("d") },
    { id: "e", kind: "failed", error: new Error("x") },
  ];
  assert.deepEqual(summarizeBatchOutcomes(outcomes), { installed: 2, latest: 1, review: 1, failed: 1 });
});
