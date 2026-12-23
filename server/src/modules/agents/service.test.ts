import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApiError } from "../../contract/api/errors.ts";
import { type AgentCatalog, windowOf } from "../../contract/chat/agents.ts";
import type { AgentId, ConfigOption } from "../../contract/chat/views.ts";
import { AgentSettingsService } from "./service.ts";

const opt = (
  id: string,
  category: string,
  value: string,
  values: string[],
): ConfigOption => ({
  id,
  name: id,
  category,
  value,
  choices: values.map((v) => ({ value: v, name: v })),
});
const CAT = (version = "1"): AgentCatalog => ({
  fetchedAt: 1,
  version,
  options: [
    opt("model", "model", "big", ["big", "small"]),
    opt("effort", "thought_level", "low", ["low", "high"]),
    opt("mode", "mode", "ask", ["ask", "auto"]),
  ],
  efforts: [
    {
      model: "big",
      option: opt("effort", "thought_level", "low", ["low", "high"]),
    },
    { model: "small", option: opt("effort", "thought_level", "low", ["low"]) },
  ],
});

class Mem {
  value: unknown;
  writes = 0;
  constructor(value: unknown = null) {
    this.value = value;
  }
  read() {
    return this.value;
  }
  write(v: unknown) {
    this.value = structuredClone(v);
    this.writes++;
  }
}

function setup(
  opts: {
    catalogs?: unknown;
    defaults?: unknown;
    installed?: AgentId[];
    fail?: boolean;
  } = {},
) {
  const catalogs = new Mem(opts.catalogs);
  const defaults = new Mem(opts.defaults);
  const probes: AgentId[] = [];
  let release: (() => void) | undefined;
  const events: string[] = [];
  const service = new AgentSettingsService({
    catalogs,
    defaults,
    events: { publish: (t) => events.push(t) },
    name: (id) => id.toUpperCase(),
    installed: async (id) => (opts.installed ?? ["codex"]).includes(id),
    icon: (id) => (id === "codex" ? "data:image/png;base64,AA==" : undefined),
    probe: async (id) => {
      probes.push(id);
      await new Promise<void>((r) => {
        release = r;
      });
      if (opts.fail) throw new Error("not logged in");
      return CAT("2");
    },
  });
  return {
    service,
    catalogs,
    defaults,
    probes,
    events,
    release: () => release?.(),
  };
}

const tick = () => new Promise((r) => setImmediate(r));

test("列设置：装了没缓存的自动拉一次（这次启动只自动拉一次），没装的不拉；带上名字、图标", async () => {
  const t = setup();
  const list = await t.service.list();
  assert.deepEqual(
    list.map((a) => [
      a.id,
      a.name,
      a.installed,
      a.refreshing,
      a.icon !== undefined,
    ]),
    [
      ["codex", "CODEX", true, true, true],
      ["agy", "AGY", false, false, false],
    ],
  );
  await t.service.list();
  assert.deepEqual(t.probes, ["codex"], "正在拉的不重复拉");
  t.release();
  await tick();
  const after = await t.service.list();
  assert.equal(after[0]?.catalog?.version, "2");
  assert.equal(after[0]?.version, "2");
  assert.equal(after[0]?.refreshing, false);
  assert.ok(t.events.includes("agents.changed"));
  assert.deepEqual(
    Object.keys(t.catalogs.value as object),
    ["codex"],
    "存进缓存",
  );
});

test("拉失败记下原因；自动拉只一次，主人点刷新还能再拉", async () => {
  const t = setup({ fail: true });
  await t.service.list();
  t.release();
  await tick();
  const list = await t.service.list();
  assert.equal(list[0]?.error, "not logged in");
  assert.deepEqual(t.probes, ["codex"]);
  await t.service.refresh("codex");
  assert.deepEqual(t.probes, ["codex", "codex"]);
});

test("设默认值：要先有模型表；值得对得上；换了模型，对不上的思考等级去掉；null 清掉", async () => {
  const t = setup({ catalogs: { codex: CAT() } });
  await assert.rejects(
    t.service.setDefault({ agent: "agy", id: "model", value: "big" }),
    (e: ApiError) => e.def.code === 40909,
  );
  await assert.rejects(
    t.service.setDefault({ agent: "codex", id: "model", value: "nope" }),
    (e: ApiError) => e.def.code === 40001,
  );
  await t.service.setDefault({ agent: "codex", id: "effort", value: "high" });
  await t.service.setDefault({ agent: "codex", id: "mode", value: "auto" });
  assert.deepEqual(t.defaults.value, {
    codex: { effort: "high", mode: "auto" },
  });
  await t.service.setDefault({ agent: "codex", id: "model", value: "small" });
  assert.deepEqual(
    t.defaults.value,
    { codex: { mode: "auto", model: "small" } },
    "small 没有 high",
  );
  assert.deepEqual(
    Object.keys(t.service.chosenFor("codex")),
    ["model", "mode"],
    "模型排第一",
  );
  await t.service.setDefault({ agent: "codex", id: "mode", value: null });
  await t.service.setDefault({ agent: "codex", id: "model", value: null });
  assert.deepEqual(t.defaults.value, {}, "清空了整家拿掉");
});

test("对话里回的配置项并进缓存；版本变了说明升级了，重拉；没缓存的不建", async () => {
  const t = setup({ catalogs: { codex: CAT("1") } });
  t.service.observe(
    "codex",
    [opt("model", "model", "big", ["big", "small", "new"])],
    "1",
  );
  const cat = (t.catalogs.value as Record<string, AgentCatalog>).codex;
  assert.equal(cat?.options[0]?.choices.length, 3);
  const writes = t.catalogs.writes;
  t.service.observe(
    "codex",
    [opt("model", "model", "big", ["big", "small", "new"])],
    "1",
  );
  assert.equal(t.catalogs.writes, writes, "没变化不写");
  t.service.observe("agy", [opt("model", "model", "x", ["x"])]);
  assert.equal((t.catalogs.value as Record<string, unknown>).agy, undefined);
  assert.deepEqual(t.probes, []);
  t.service.observe("codex", [], "1.1");
  assert.deepEqual(t.probes, ["codex"]);
});

test("有缓存才因为别处改了配置重拉；存盘读回坏的那家丢掉", async () => {
  const t = setup({
    catalogs: { codex: CAT(), agy: { fetchedAt: "bad" } },
    defaults: { codex: { model: 3 }, agy: { mode: "auto" } },
  });
  t.service.refreshIfCached("agy");
  assert.deepEqual(t.probes, [], "agy 的缓存是坏的，等于没有");
  t.service.refreshIfCached("codex");
  assert.deepEqual(t.probes, ["codex"]);
  const list = await t.service.list();
  assert.deepEqual(list[0]?.defaults, {}, "codex 的默认值是坏的");
  assert.deepEqual(list[1]?.defaults, { mode: "auto" });
});

test("同一家同时只拉一次：连点刷新等同一次；拉完对不上的默认值去掉", async () => {
  const t = setup({
    installed: [],
    defaults: { codex: { model: "gone", mode: "auto" } },
  });
  await t.service.refresh("codex");
  await t.service.refresh("codex");
  assert.deepEqual(t.probes, ["codex"]);
  t.release();
  await tick();
  assert.deepEqual(t.defaults.value, { codex: { mode: "auto" } });
});

test("窗口大小按模型记：agent 报过才有，新的盖旧的，重拉模型表留着；没模型表不记", async () => {
  const h = setup({ catalogs: { codex: CAT() } });
  const using = (model: string) => [
    opt("model", "model", model, ["big", "small"]),
  ];
  const at = (chosen = {}) =>
    windowOf(h.service.catalogOf("codex"), CAT().options, chosen);
  assert.equal(at(), undefined);
  h.service.observeWindow("codex", using("big"), 258_400);
  h.service.observeWindow("codex", using("small"), 475_000);
  assert.equal(at(), 258_400);
  assert.equal(at({ model: "small" }), 475_000);
  const writes = h.catalogs.writes;
  h.service.observeWindow("codex", using("small"), 475_000);
  h.service.observeWindow("codex", using("small"), 0);
  assert.equal(h.catalogs.writes, writes);
  h.service.observeWindow("codex", using("big"), 1_000_000);
  const job = h.service.start("codex");
  h.release();
  await job;
  assert.equal(at(), 1_000_000);
  h.service.observeWindow("agy", using("big"), 1);
  assert.equal(h.service.catalogOf("agy"), undefined);
});
