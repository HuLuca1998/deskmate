import assert from "node:assert/strict";
import { test } from "node:test";
import { EVENT_TYPES } from "../../../server/src/contract/api/events.ts";
import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import { readManifest } from "../../../server/src/contract/plugins/manifest.ts";
import {
  classifyPluginError,
  createEventReplayGuard,
  ONE_SHOT,
  pluginFailedTarget,
  readPluginFailed,
  retrySecondsLeft,
  sinceFromUrl,
} from "./plugin-error.ts";

function samplePlugin(id: string, menuIds: string[]): PluginInfo {
  const m = readManifest({
    id,
    name: id,
    description: "desc",
    version: "1.0.0",
    engines: { deskmate: "^1.0" },
    contributes: { menu: menuIds.map((m) => ({ id: m, title: m, page: "index.html" })) },
  });
  if (!m.ok) throw new Error(m.errors.join());
  return { manifest: m.manifest, source: "/tmp/p", commit: "a".repeat(40), enabled: true, status: "error" };
}

test("出错原因分类：崩溃、没响应、起不来、其他", () => {
  assert.equal(classifyPluginError("process gone: crashed"), "crash");
  assert.equal(classifyPluginError("process gone: oom"), "crash");
  assert.equal(classifyPluginError("host window closed"), "crash");
  assert.equal(classifyPluginError("not responding"), "unresponsive");
  assert.equal(classifyPluginError("renderer unresponsive"), "unresponsive");
  assert.equal(classifyPluginError("load failed: -3 ERR_ABORTED"), "startup");
  assert.equal(classifyPluginError("activate failed"), "startup");
  assert.equal(classifyPluginError("plugin main has no activate(ctx)"), "startup");
  assert.equal(classifyPluginError("err.plugin.badManifest"), "startup");
  assert.equal(classifyPluginError("TypeError: cannot read x of undefined"), "other");
  assert.equal(classifyPluginError(""), "other");
  assert.equal(classifyPluginError(undefined), "other");
});

test("自动重启倒计时：未来向上取整，过期归零，非法或缺失返回 undefined", () => {
  assert.equal(retrySecondsLeft(undefined, 1000), undefined);
  assert.equal(retrySecondsLeft(Number.NaN, 1000), undefined);
  assert.equal(retrySecondsLeft(-1, 1000), undefined);
  assert.equal(retrySecondsLeft(1001, 1000), 1);
  assert.equal(retrySecondsLeft(6000, 1000), 5);
  assert.equal(retrySecondsLeft(5200, 1000), 5);
  assert.equal(retrySecondsLeft(1000, 1000), 0);
  assert.equal(retrySecondsLeft(500, 1000), 0);
});

test("plugins.failed 载荷校验：合法放行并去空白，非法丢掉", () => {
  assert.deepEqual(readPluginFailed({ id: "lyrics", error: "  not responding  " }), {
    id: "lyrics",
    error: "not responding",
  });
  assert.deepEqual(readPluginFailed({ id: "lyrics" }), { id: "lyrics" });
  assert.deepEqual(readPluginFailed({ id: "lyrics", error: "   " }), { id: "lyrics" });
  assert.equal(readPluginFailed(null), undefined);
  assert.equal(readPluginFailed([]), undefined);
  assert.equal(readPluginFailed({ id: "Bad_ID!" }), undefined);
  assert.equal(readPluginFailed({ error: "crashed" }), undefined);
});

test("点击失败提示的跳转目标：有菜单项开第一个面板，无菜单项开该插件设置页", () => {
  const withMenu = samplePlugin("lyrics", ["main", "extra"]);
  const noMenu = samplePlugin("bg-only", []);
  assert.deepEqual(pluginFailedTarget([withMenu, noMenu], "lyrics"), { kind: "panel", panelId: "pluginLyricsMain" });
  assert.deepEqual(pluginFailedTarget([withMenu, noMenu], "bg-only"), { kind: "settings", tab: "plugin:bg-only" });
  assert.deepEqual(pluginFailedTarget([withMenu], "unknown"), { kind: "settings", tab: "plugin:unknown" });
});

test("重连补发守卫：首次连接实时事件放行；重连后 ping 之前补发的旧事件拦截；ping 之后恢复放行；重复序号拦截", () => {
  const guard = createEventReplayGuard();
  guard.onConnect(false);
  assert.equal(guard.onEvent({ type: "ping", seq: 0 }), false);
  assert.equal(guard.onEvent({ type: "plugins.failed", seq: 10 }), true);
  // 重复序号拦截
  assert.equal(guard.onEvent({ type: "plugins.failed", seq: 10 }), false);
  assert.equal(guard.onEvent({ type: "plugins.failed", seq: 9 }), false);

  // 断线重连（带 ?since=10）：补发的 11、12 不弹提示，ping 之后的 13 正常弹
  guard.onConnect(true);
  assert.equal(guard.onEvent({ type: "plugins.failed", seq: 11 }), false);
  assert.equal(guard.onEvent({ type: "plugins.changed", seq: 12 }), false);
  assert.equal(guard.onEvent({ type: "ping", seq: 0 }), false);
  assert.equal(guard.onEvent({ type: "plugins.failed", seq: 13 }), true);

  // 断线太久收到 reset：reset 之后的新事件正常弹
  guard.onConnect(true);
  assert.equal(guard.onEvent({ type: "reset", seq: 0 }), false);
  assert.equal(guard.onEvent({ type: "plugins.failed", seq: 50 }), true);
});

test("一次性指令的名单：都是认识的事件，都不是状态类（.changed）", () => {
  assert.ok(ONE_SHOT.size >= 7);
  for (const type of ONE_SHOT) {
    assert.ok((EVENT_TYPES as readonly string[]).includes(type), type);
    assert.ok(!type.endsWith("hanged"), type);
  }
  for (const type of ["ui.openTarget", "ui.closePanel", "ui.resetDock", "plugins.failed"] as const)
    assert.ok(ONE_SHOT.has(type), type);
});

test("重建的窗口从地址上的 since 之后补收：读得出序号，没有、坏的是 0", () => {
  assert.equal(sinceFromUrl("?since=42"), 42);
  assert.equal(sinceFromUrl("?a=1&since=7"), 7);
  assert.equal(sinceFromUrl(""), 0);
  assert.equal(sinceFromUrl("?since=-3"), 0);
  assert.equal(sinceFromUrl("?since=1e9"), 0);
  assert.equal(sinceFromUrl("?since="), 0);
});
