import assert from "node:assert/strict";
import { test } from "node:test";
import { House } from "lucide-react";
import { partitionPluginPanels, togglePinnedPlugin } from "./menu-plugins.ts";
import type { PanelMeta } from "./panels.ts";

const make = (id: string): PanelMeta => ({
  id,
  icon: House,
  plugin: { id, src: `deskmate-plugin://${id}/index.html` },
});

test("partitionPluginPanels：默认全部聚合，固定项按固定顺序排到外层且忽略已卸载的旧 id", () => {
  const a = make("pluginLyricsMain");
  const b = make("pluginMonitorMain");
  const c = make("pluginNotesMain");

  const def = partitionPluginPanels([a, b, c], []);
  assert.deepEqual(def.pinned, []);
  assert.deepEqual(
    def.grouped.map((p) => p.id),
    ["pluginLyricsMain", "pluginMonitorMain", "pluginNotesMain"],
  );

  const split = partitionPluginPanels(
    [a, b, c],
    ["pluginMonitorMain", "pluginGoneMain", "pluginLyricsMain", "pluginMonitorMain"],
  );
  assert.deepEqual(
    split.pinned.map((p) => p.id),
    ["pluginMonitorMain", "pluginLyricsMain"],
  );
  assert.deepEqual(
    split.grouped.map((p) => p.id),
    ["pluginNotesMain"],
  );
  assert.equal(split.pinnedSet.has("pluginMonitorMain"), true);
  assert.equal(split.pinnedSet.has("pluginNotesMain"), false);
});

test("togglePinnedPlugin：未固定则追加，已固定则移除，不改原数组", () => {
  const start = ["pluginLyricsMain"];
  const added = togglePinnedPlugin(start, "pluginMonitorMain");
  assert.deepEqual(added, ["pluginLyricsMain", "pluginMonitorMain"]);
  assert.deepEqual(start, ["pluginLyricsMain"]);
  const removed = togglePinnedPlugin(added, "pluginLyricsMain");
  assert.deepEqual(removed, ["pluginMonitorMain"]);
});
