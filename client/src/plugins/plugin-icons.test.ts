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
