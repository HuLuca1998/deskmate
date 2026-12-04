import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { badgeOf, byProject, parseCollapsed, popoverAt, toggled } from "./project-menu.ts";

const s = (id: string, projectId: string) => ({ id, projectId }) as SessionMeta;

test("byProject：按项目分，组内保持原来的先后；归档的不列", () => {
  const got = byProject([s("a", "p1"), s("b", "p2"), s("c", "p1")]);
  assert.deepEqual([...got.keys()], ["p1", "p2"]);
  assert.deepEqual(
    got.get("p1")?.map((x) => x.id),
    ["a", "c"],
  );
  assert.equal(byProject(undefined).size, 0);
  const archived = { ...s("d", "p1"), archivedAt: 5 } as SessionMeta;
  assert.deepEqual(
    byProject([s("a", "p1"), archived, { ...s("e", "p3"), archivedAt: 0 } as SessionMeta])
      .get("p1")
      ?.map((x) => x.id),
    ["a"],
    "归档的不列（归档时间是 0 也算归档）",
  );
  assert.equal(byProject([archived]).has("p1"), false, "只剩归档的项目不留空组");
  assert.equal(
    byProject([{ ...s("e", "p3"), archivedAt: 0 } as SessionMeta]).has("p3"),
    false,
    "归档时间是 0 也算归档",
  );
});

test("badgeOf：在等 > 在跑（含起进程）> 出错，别的不标", () => {
  assert.equal(badgeOf("waiting"), "waiting");
  assert.equal(badgeOf("running"), "running");
  assert.equal(badgeOf("starting"), "running");
  assert.equal(badgeOf("error"), "error");
  assert.equal(badgeOf("ready"), undefined);
  assert.equal(badgeOf("idle"), undefined);
});

test("toggled：切换、指定折起或展开；没变就回同一个", () => {
  const none: ReadonlySet<string> = new Set();
  const one = toggled(none, "p1");
  assert.deepEqual([...one], ["p1"]);
  assert.deepEqual([...toggled(one, "p1")], []);
  assert.equal(toggled(one, "p1", true), one);
  assert.equal(toggled(none, "p1", false), none);
  assert.deepEqual([...toggled(one, "p1", false)], []);
  assert.deepEqual([...none], [], "原来的不改");
});

test("popoverAt：贴着按钮右边；底下放不下往上挪，顶上至少留 12", () => {
  assert.deepEqual(popoverAt({ top: 100, right: 50 }, 900, 420), { top: 100, left: 58 });
  assert.deepEqual(popoverAt({ top: 700, right: 50 }, 900, 420), { top: 480, left: 58 });
  assert.deepEqual(popoverAt({ top: 300, right: 50 }, 400, 420), { top: 12, left: 58 });
});

test("parseCollapsed：本地存储读回来的逐项检查，坏的丢掉", () => {
  assert.deepEqual([...parseCollapsed('["p1","p2"]')], ["p1", "p2"]);
  assert.deepEqual([...parseCollapsed('["p1", 123, "", null, "p2"]')], ["p1", "p2"]);
  assert.deepEqual([...parseCollapsed(JSON.stringify(["x".repeat(121), "x".repeat(120)]))], ["x".repeat(120)]);
  assert.equal(parseCollapsed(JSON.stringify(Array.from({ length: 600 }, (_, i) => `p${i}`))).size, 500);
  assert.deepEqual([...parseCollapsed("{bad json")], []);
  assert.deepEqual([...parseCollapsed('{"a":1}')], []);
  assert.deepEqual([...parseCollapsed('"ab"')], [], "字符串不是清单，不能拆成一个个字");
  assert.deepEqual([...parseCollapsed(null)], []);
});
