import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import {
  badgeOf,
  byProject,
  nested,
  ownerStatus,
  parseCollapsed,
  reusableEmpty,
  toggled,
  worksForLead,
} from "./project-menu.ts";

const s = (id: string, projectId: string) => ({ id, projectId }) as SessionMeta;

const at = (id: string, updatedAt: number, createdAt: number, parent?: string) =>
  ({ id, projectId: "p", updatedAt, createdAt, ...(parent ? { parent } : {}) }) as SessionMeta;
const shape = (list: SessionMeta[]) => nested(list).map((r) => `${r.session.id}:${r.depth}`);

test("nested：子代理对话紧跟在上级下面缩进，同一上级下按派出先后", () => {
  // 清单是按最近动过排的：子代理的对话夹在中间
  const list = [at("m1", 90, 1), at("c2", 80, 3, "m1"), at("m2", 70, 2), at("c1", 60, 2, "m1"), at("g1", 50, 4, "c1")];
  assert.deepEqual(shape(list), ["m1:0", "c1:1", "g1:2", "c2:1", "m2:0"]);
});

test("nested：主对话按整棵树里最近一次动静排，下级在忙主对话也浮上来", () => {
  const list = [at("m2", 70, 2), at("m1", 10, 1), at("c1", 99, 3, "m1")];
  assert.deepEqual(shape(list), ["m1:0", "c1:1", "m2:0"]);
});

test("nested：上级不在这一组的当最外层；数据坏了互为上级、自己是自己上级的也不丢；太深的按最深一层画", () => {
  assert.deepEqual(shape([at("c1", 5, 1, "gone")]), ["c1:0"]);
  const loop = shape([at("a", 5, 1, "b"), at("b", 4, 2, "a"), at("self", 3, 3, "self")]);
  assert.equal(loop.length, 3);
  assert.ok(loop.includes("self:0"));
  const deep = shape([
    at("l0", 9, 0),
    at("l1", 8, 1, "l0"),
    at("l2", 7, 2, "l1"),
    at("l3", 6, 3, "l2"),
    at("l4", 5, 4, "l3"),
  ]);
  assert.deepEqual(deep, ["l0:0", "l1:1", "l2:2", "l3:3", "l4:3"]);
});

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
  // 正替上级干活的下级在等的是上级 agent：不亮「等你答复」，算在跑；活交了之后的卡才是等主人的
  assert.equal(badgeOf("waiting", worksForLead({ parent: "lead", job: "working" })), "running");
  assert.equal(badgeOf("waiting", worksForLead({ parent: "lead", job: "done" })), "waiting");
  assert.equal(badgeOf("waiting", worksForLead({ job: "working" })), "waiting");
  // 主人眼里的状态：等上级的算在跑，别的原样
  assert.equal(ownerStatus({ status: "waiting", parent: "lead", job: "working" }), "running");
  assert.equal(ownerStatus({ status: "waiting" }), "waiting");
  assert.equal(ownerStatus({ status: "error", parent: "lead", job: "working" }), "error");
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

test("reusableEmpty：只认同项目、同 agent、没说过话的那个", () => {
  const empty = { id: "e", projectId: "p1", agent: "codex", title: "", status: "ready" } as SessionMeta;
  assert.equal(reusableEmpty([empty], "p1", "codex")?.id, "e");
  assert.equal(reusableEmpty([empty], "p2", "codex"), undefined);
  assert.equal(reusableEmpty([empty], "p1", "agy"), undefined);
  assert.equal(reusableEmpty(undefined, "p1", "codex"), undefined);
  for (const status of ["idle", "starting"] as const)
    assert.equal(reusableEmpty([{ ...empty, status } as SessionMeta], "p1", "codex")?.id, "e", status);
  assert.equal(
    reusableEmpty([{ ...empty, status: "starting", usage: { used: 1, size: 9 } } as SessionMeta], "p1", "codex")?.id,
    "e",
  );
  for (const patch of [
    { title: "修登录" },
    { status: "running" },
    { status: "waiting" },
    { status: "error" },
    { archivedAt: 1 },
    { parent: "x" },
    { role: "reviewer" },
  ]) {
    assert.equal(
      reusableEmpty([{ ...empty, ...patch } as SessionMeta], "p1", "codex"),
      undefined,
      JSON.stringify(patch),
    );
  }
});
