import assert from "node:assert/strict";
import { test } from "node:test";
import { readPanelId } from "../../../server/src/contract/pins.ts";
import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import { readManifest } from "../../../server/src/contract/plugins/manifest.ts";
import { isPluginPanelId, openerPanel, pluginPanelId, pluginPanels, savedPluginPanels } from "./plugin-panels.ts";

function plugin(id: string, menu: string[], over: Partial<PluginInfo> = {}): PluginInfo {
  const m = readManifest({
    id,
    name: id,
    description: "d",
    version: "1.0.0",
    engines: { deskmate: "^1.0" },
    contributes: { menu: menu.map((m) => ({ id: m, title: m, page: "index.html" })) },
  });
  if (!m.ok) throw new Error(m.errors.join());
  return { manifest: m.manifest, source: "/tmp/x", commit: "a".repeat(40), enabled: true, status: "idle", ...over };
}

test("面板名：驼峰拼起来，过固定到桌面的格式", () => {
  assert.equal(pluginPanelId("hello", "main"), "pluginHelloMain");
  assert.equal(pluginPanelId("lyric-muse", "now-playing"), "pluginLyricMuseNowPlaying");
  assert.equal(readPanelId(pluginPanelId("hello", "main")), "pluginHelloMain");
});

test("面板名：太长就截短补摘要，长度正好卡在 32，不同的 id 不撞", () => {
  const long = "a-very-long-plugin-identifier-xx";
  const a = pluginPanelId(long, "settings-page-one");
  const b = pluginPanelId(long, "settings-page-two");
  assert.equal(a.length, 32);
  assert.ok(readPanelId(a), `${a} 要过 PANEL_ID`);
  assert.ok(readPanelId(b));
  assert.notEqual(a, b);
  assert.equal(a, pluginPanelId(long, "settings-page-one"), "同一对 id 每次一样");
  // 刚好 32 个字的不截
  const exact = pluginPanelId("abcdefghijklmn", "opqrstuvwxyz");
  assert.equal(exact, "pluginAbcdefghijklmnOpqrstuvwxyz");
  assert.equal(exact.length, 32);
  assert.notEqual(pluginPanelId("abcdefghijklmn", "opqrstuvwxyz1"), "pluginAbcdefghijklmnOpqrstuvwxyz1");
});

test("认插件面板名：要有前缀、要过格式，内置面板不算", () => {
  assert.ok(isPluginPanelId("pluginHelloMain"));
  assert.ok(!isPluginPanelId("home"));
  assert.ok(!isPluginPanelId("menu"));
  assert.ok(!isPluginPanelId("plugin"));
  assert.ok(!isPluginPanelId("plugin:hello:main"));
  assert.ok(!isPluginPanelId(`plugin${"x".repeat(30)}`));
});

test("菜单项：开着且正常或出错的插件都留着（出错的带 error），关掉或不兼容的不进；驼峰撞名的后来者不进", () => {
  const list = [
    plugin("hello", ["main", "more"]),
    plugin("off", ["main"], { enabled: false, status: "disabled" }),
    plugin("off-err", ["main"], { enabled: false, status: "error", error: "boom" }),
    plugin("broken", ["main"], { status: "error", error: "process gone: crashed", retryAt: 12345 }),
    plugin("old", ["main"], { status: "incompatible" }),
    plugin("run", ["main"], { status: "running" }),
    plugin("ab-c", ["d"]),
    plugin("abc", ["d"]),
    plugin("ab", ["c-d"]),
  ];
  const panels = pluginPanels(list);
  assert.deepEqual(
    panels.map((p) => p.id),
    ["pluginHelloMain", "pluginHelloMore", "pluginBrokenMain", "pluginRunMain", "pluginAbCD", "pluginAbcD"],
  );
  assert.equal(panels[0]?.plugin, "hello");
  assert.equal(panels[0]?.menu.page, "index.html");
  assert.equal(panels[0]?.error, undefined);
  assert.deepEqual(panels[2]?.error, { reason: "process gone: crashed", retryAt: 12345 });
});

test("存下来的版面：挑出插件面板名，外形不对的不认", () => {
  assert.deepEqual(savedPluginPanels({ panels: { home: {}, menu: {}, pluginHelloMain: {}, "plugin:x": {} } }), [
    "pluginHelloMain",
  ]);
  assert.deepEqual(savedPluginPanels({ panels: [] }), []);
  assert.deepEqual(savedPluginPanels(null), []);
  assert.deepEqual(savedPluginPanels("x"), []);
});

test("「打开」的目标该进哪个面板：开着的插件里第一个声明了的，按它指定的菜单页；关着的、没声明的不算", () => {
  const ws = plugin("workspace", ["files", "git"]);
  ws.manifest.opens = [{ kind: "file" }, { kind: "gitDiff", menu: "git" }];
  const off = plugin("viewer", ["main"], { enabled: false });
  off.manifest.opens = [{ kind: "file" }];
  const plugins = [off, plugin("lyrics", ["main"]), ws];
  assert.equal(openerPanel(plugins, { kind: "file", project: "p", path: "a.md" }), pluginPanelId("workspace", "files"));
  assert.equal(
    openerPanel(plugins, { kind: "gitDiff", project: "p", path: "a.md" }),
    pluginPanelId("workspace", "git"),
  );
  assert.equal(openerPanel(plugins, { kind: "commit", project: "p", oid: "abcdef1" }), undefined);
  assert.equal(openerPanel([off], { kind: "file", project: "p", path: "a.md" }), undefined);
});
