import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCollapsedProjects } from "./project-menu-storage.ts";

test("parseCollapsedProjects: 校验本地存储里的 unknown 数据", () => {
  assert.deepEqual([...parseCollapsedProjects('["p1","p2"]')], ["p1", "p2"]);
  assert.deepEqual([...parseCollapsedProjects('["p1", 123, "", null, "p2"]')], ["p1", "p2"]);
  assert.deepEqual([...parseCollapsedProjects("{bad json")], []);
  assert.deepEqual([...parseCollapsedProjects('{"a":1}')], []);
  assert.deepEqual([...parseCollapsedProjects(null)], []);
});
