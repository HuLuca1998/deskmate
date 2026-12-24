import assert from "node:assert/strict";
import test from "node:test";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { ResourceService } from "./service.ts";

function setup(projects = ["p1", "p2"]) {
  const file = new JsonFile(undefined, "r.json");
  const events = new EventHub();
  const published: string[] = [];
  events.subscribe((e) => published.push(e.type));
  const plugins = [{ id: "infra", name: "服务器与数据" }];
  const s = new ResourceService({
    file,
    events,
    plugins: () => plugins,
    projects: () => projects,
  });
  return { s, published, plugins, projects };
}

const items = [
  { id: "web-1", kind: "server", name: "web-1", note: "正式服" },
  { id: "db-1", kind: "mysql", name: "订单库" },
];

test("插件报清单、项目里勾选；没勾的项目一个都拿不到", () => {
  const { s, published } = setup();
  s.provide("infra", items);
  assert.deepEqual(s.list("p1"), [
    { plugin: "infra", pluginName: "服务器与数据", items, selected: [] },
  ]);
  s.save("p1", "infra", ["db-1"]);
  assert.deepEqual(s.allowed("infra", "p1"), ["db-1"]);
  assert.deepEqual(s.allowed("infra", "p2"), []);
  assert.ok(published.includes("resources.changed"));
});

test("清单里没有的 id 存不进去；资源被删了就不再给", () => {
  const { s } = setup();
  s.provide("infra", items);
  s.save("p1", "infra", ["db-1", "ghost"]);
  assert.deepEqual(s.list("p1")[0]?.selected, ["db-1"]);
  // 以后插件真加了一个叫 ghost 的：当初没勾上，现在也不该自己冒出来
  s.provide("infra", [...items, { id: "ghost", kind: "redis", name: "缓存" }]);
  assert.deepEqual(s.allowed("infra", "p1"), ["db-1"]);
  s.provide("infra", [items[0]]);
  assert.deepEqual(s.allowed("infra", "p1"), []);
  assert.deepEqual(s.list("p1")[0]?.selected, []);
});

test("坏条目丢掉、重复 id 留第一个；不是数组拒绝", () => {
  const { s } = setup();
  s.provide("infra", [
    ...items,
    { id: "web-1", kind: "server", name: "重复" },
    { id: "", kind: "server", name: "x" },
    { id: "ok", kind: "BAD KIND", name: "x" },
  ]);
  assert.deepEqual(
    s.list("p1")[0]?.items.map((i) => i.id),
    ["web-1", "db-1"],
  );
  assert.throws(() => s.provide("infra", { not: "array" }));
});

test("不存在的项目回 notFound；没报过清单的插件存不了", () => {
  const { s } = setup();
  assert.throws(() => s.list("nope"));
  assert.throws(() => s.save("p1", "infra", ["db-1"]));
});

test("插件停了：项目设置里不列它；勾选留着，开回来照旧", () => {
  const { s, plugins } = setup();
  s.provide("infra", items);
  s.save("p1", "infra", ["web-1"]);
  const all = plugins.splice(0);
  assert.deepEqual(s.list("p1"), []);
  plugins.push(...all);
  assert.deepEqual(s.list("p1")[0]?.selected, ["web-1"]);
});

test("忘掉一个插件：它报的资源和各项目里对它的勾选都清掉，同名的再报清单不继承以前的勾选", () => {
  const { s } = setup();
  s.provide("infra", items);
  s.save("p1", "infra", ["db-1"]);
  s.forgetPlugin("infra");
  assert.deepEqual(s.allowed("infra", "p1"), []);
  s.provide("infra", items);
  assert.deepEqual(
    s.allowed("infra", "p1"),
    [],
    "重新报清单也不带回以前的勾选",
  );
  assert.deepEqual(s.list("p1")[0]?.selected, []);
});
