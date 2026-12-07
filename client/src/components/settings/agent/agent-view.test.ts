import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentCatalog, AgentSettings } from "../../../../../server/src/contract/chat/agents.ts";
import {
  agentVersionOf,
  defaultModelsExpanded,
  effectiveModelValue,
  filterModelChoices,
  modelEffortSummary,
  otherCatalogOptions,
  safeIconUrl,
  thoughtOptionId,
  thoughtStateForDefaults,
} from "./agent-view.ts";

function sampleCatalog(overrides: Partial<AgentCatalog> = {}): AgentCatalog {
  const effortFull = {
    id: "reasoning_effort",
    name: "Reasoning Effort",
    category: "thought_level",
    value: "medium",
    choices: [
      { value: "low", name: "Low" },
      { value: "medium", name: "Medium" },
      { value: "high", name: "High" },
    ],
  };
  return {
    fetchedAt: 1_700_000_000_000,
    version: "2.13.0",
    options: [
      {
        id: "fast-mode",
        name: "Fast",
        value: "off",
        choices: [
          { value: "off", name: "Off" },
          { value: "on", name: "On" },
        ],
      },
      {
        id: "model",
        name: "Model",
        category: "model",
        value: "gpt-5",
        choices: [
          { value: "gpt-5", name: "GPT-5", description: "Flagship reasoning model" },
          { value: "gpt-5-mini", name: "GPT-5 Mini", description: "Fast compact model" },
          { value: "orch", name: "Orchestrator", description: "Router without reasoning effort" },
        ],
      },
      effortFull,
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        value: "agent",
        choices: [
          { value: "read-only", name: "Read Only" },
          { value: "agent", name: "Agent" },
        ],
      },
      {
        id: "collaboration_mode",
        name: "Collaboration Mode",
        value: "default",
        choices: [
          { value: "default", name: "Default" },
          { value: "plan", name: "Plan" },
        ],
      },
    ],
    efforts: [
      { model: "gpt-5", option: effortFull },
      {
        model: "gpt-5-mini",
        option: {
          id: "reasoning_effort",
          name: "Reasoning Effort",
          category: "thought_level",
          value: "low",
          choices: [
            { value: "low", name: "Low" },
            { value: "high", name: "High" },
          ],
        },
      },
      { model: "orch", option: null },
    ],
    ...overrides,
  };
}

test("safeIconUrl 只放行干净的 data:image/ 地址，拦住非图片和注入字符", () => {
  assert.equal(safeIconUrl("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(safeIconUrl(undefined), undefined);
  assert.equal(safeIconUrl(""), undefined);
  assert.equal(safeIconUrl("https://example.com/a.png"), undefined);
  assert.equal(safeIconUrl('data:image/png;base64,abc")'), undefined);
  assert.equal(safeIconUrl("data:image/png;base64,abc def"), undefined);
});

test("agentVersionOf 优先取实时版本，缺失时退回缓存版本", () => {
  const base: AgentSettings = {
    id: "codex",
    name: "Codex",
    installed: true,
    defaults: {},
    refreshing: false,
    catalog: sampleCatalog({ version: "2.12.0" }),
  };
  assert.equal(agentVersionOf({ ...base, version: "2.13.0" }), "2.13.0");
  assert.equal(agentVersionOf(base), "2.12.0");
  assert.equal(agentVersionOf(undefined), undefined);
});

test("effectiveModelValue 与 thoughtStateForDefaults 随所选模型切换思考等级档位", () => {
  const cat = sampleCatalog();
  // 未设默认模型时，按 agent 自己的默认模型 gpt-5 算
  assert.equal(effectiveModelValue(cat, {}), "gpt-5");
  const forDefault = thoughtStateForDefaults(cat, {});
  assert.equal(forDefault.kind, "supported");
  assert.deepEqual(
    forDefault.option.choices.map((c) => c.value),
    ["low", "medium", "high"],
  );

  // 切到 gpt-5-mini，档位换为两档
  assert.equal(effectiveModelValue(cat, { model: "gpt-5-mini" }), "gpt-5-mini");
  const forMini = thoughtStateForDefaults(cat, { model: "gpt-5-mini" });
  assert.equal(forMini.kind, "supported");
  assert.deepEqual(
    forMini.option.choices.map((c) => c.value),
    ["low", "high"],
  );

  // 切到无思考等级的 orch
  assert.deepEqual(thoughtStateForDefaults(cat, { model: "orch" }), { kind: "unsupported" });

  // 缓存里没记的新模型返回 unknown
  assert.deepEqual(thoughtStateForDefaults(cat, { model: "unprobed-model" }), { kind: "unknown" });
});

test("顶层 options 不含 thought_level 时，仍能从 efforts 里认出 thoughtOptionId 并支持其它模型", () => {
  const base = sampleCatalog();
  const cat = sampleCatalog({
    options: base.options.filter((o) => o.category !== "thought_level"),
  });
  assert.equal(thoughtOptionId(cat), "reasoning_effort");
  const state = thoughtStateForDefaults(cat, { model: "gpt-5-mini" });
  assert.equal(state.kind, "supported");
  assert.equal(state.option.id, "reasoning_effort");
});

test("otherCatalogOptions 排除模型和思考等级，权限模式排第一，其余保持原序", () => {
  const opts = otherCatalogOptions(sampleCatalog());
  assert.deepEqual(
    opts.map((o) => o.id),
    ["mode", "fast-mode", "collaboration_mode"],
  );
});

test("modelEffortSummary 区分支持、不支持与未知", () => {
  const cat = sampleCatalog();
  assert.equal(modelEffortSummary(cat, "gpt-5").kind, "supported");
  assert.equal(modelEffortSummary(cat, "orch").kind, "unsupported");
  assert.equal(modelEffortSummary(cat, "missing").kind, "unknown");
});

test("filterModelChoices 匹配名称、标识与描述（不分大小写）", () => {
  const choices = sampleCatalog().options.find((o) => o.id === "model")?.choices ?? [];
  assert.equal(filterModelChoices(choices, "").length, 3);
  assert.deepEqual(
    filterModelChoices(choices, "COMPACT").map((c) => c.value),
    ["gpt-5-mini"],
  );
  assert.deepEqual(
    filterModelChoices(choices, "orch").map((c) => c.value),
    ["orch"],
  );
  assert.deepEqual(filterModelChoices(choices, "nonexistent"), []);
});

test("defaultModelsExpanded 模型 ≤ 8 展开、> 8 收起", () => {
  assert.equal(defaultModelsExpanded(0), false);
  assert.equal(defaultModelsExpanded(8), true);
  assert.equal(defaultModelsExpanded(9), false);
  assert.equal(defaultModelsExpanded(26), false);
});

test("缓存里没单记 agent 自己的默认模型时，退回顶层的思考等级；别的模型仍算不知道", () => {
  const catalog = sampleCatalog({ efforts: [] });
  const state = thoughtStateForDefaults(catalog, {});
  assert.equal(state.kind, "supported");
  assert.equal(state.kind === "supported" ? state.option.id : "", "reasoning_effort");
  assert.equal(thoughtStateForDefaults(catalog, { model: "gpt-5-mini" }).kind, "unknown");
});

test("老 agent 的模型项没有 category、只靠 id 认：otherCatalogOptions 也不把它列进去", () => {
  const base = sampleCatalog();
  const options = base.options.map((o) => (o.id === "model" ? { ...o, category: undefined } : o));
  const ids = otherCatalogOptions({ ...base, options }).map((o) => o.id);
  assert.ok(ids.length > 0);
  assert.ok(!ids.includes("model"));
});
