import assert from "node:assert/strict";
import { test } from "node:test";
import { Cloud, Puzzle } from "lucide-react";
import { pluginIcon } from "./plugin-icons.ts";

test("菜单图标：认识的名字给对应的图，不认识的、原型链上的名字都画成拼图块", () => {
  assert.equal(pluginIcon("cloud"), Cloud);
  assert.equal(pluginIcon("puzzle"), Puzzle);
  assert.equal(pluginIcon("rocket-ship"), Puzzle);
  assert.equal(pluginIcon("constructor"), Puzzle);
  assert.equal(pluginIcon("toString"), Puzzle);
});

test("随 App 发布的市场清单：每一项都读得进来、图标都认识（写错一个字段那一项会被悄悄丢掉）", async () => {
  const { readFileSync } = await import("node:fs");
  const { readMarketRegistry } = await import("./plugin-market.ts");
  const raw: unknown = JSON.parse(readFileSync(new URL("./plugin-market.json", import.meta.url), "utf8"));
  assert.ok(Array.isArray(raw) && raw.length > 0, "清单不是空的");
  const entries = readMarketRegistry(raw);
  assert.equal(entries.length, raw.length, "清单里每一项都合法");
  for (const e of entries) assert.notEqual(pluginIcon(e.icon), Puzzle, `${e.id} 的图标 ${e.icon} 认识`);
  assert.ok(
    entries.some((e) => e.id === "workspace"),
    "工作区插件已登记",
  );
});
