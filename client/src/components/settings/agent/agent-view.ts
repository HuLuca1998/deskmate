import {
  type AgentCatalog,
  type AgentSettings,
  effortOf,
  modelOptionOf,
  thoughtOptionOf,
} from "../../../../../server/src/contract/chat/agents.ts";
import type { ConfigOption } from "../../../../../server/src/contract/chat/views.ts";

/**
 * agent 设置页的纯逻辑（adr-019，product.md 第 93 条）：
 * 图标地址校验、当前模型与思考等级推导、其余配置项排序、模型表筛选。
 */

export type ModelChoice = ConfigOption["choices"][number];

export type ThoughtState = { kind: "supported"; option: ConfigOption } | { kind: "unsupported" } | { kind: "unknown" };

/** 图标只接受干净的 data:image/ 地址，防止特殊字符破坏 CSS url(...) */
export function safeIconUrl(icon: string | undefined): string | undefined {
  if (!icon?.startsWith("data:image/")) return undefined;
  if (/["'()\\\s]/.test(icon)) return undefined;
  return icon;
}

/** agent 版本：优先读实时探测的版本，其次用模型表缓存里的版本 */
export function agentVersionOf(agent: AgentSettings | undefined): string | undefined {
  return agent?.version ?? agent?.catalog?.version;
}

/** 思考等级那一项的 id：agent 默认模型可能没有思考等级，退回从其它模型的记录里找 */
export function thoughtOptionId(catalog: AgentCatalog): string | undefined {
  return thoughtOptionOf(catalog.options)?.id ?? catalog.efforts.find((e) => e.option)?.option?.id;
}

/** 新对话实际会用到的模型值：设了默认就用默认，否则用 agent 自己的默认模型 */
export function effectiveModelValue(
  catalog: AgentCatalog,
  defaults: Readonly<Record<string, string>>,
): string | undefined {
  const modelOpt = modelOptionOf(catalog.options);
  if (!modelOpt) return undefined;
  return defaults[modelOpt.id] ?? modelOpt.value;
}

/** 某个模型在模型表里的思考等级状态（用于模型表列表展示） */
export function modelEffortSummary(catalog: AgentCatalog, modelValue: string): ThoughtState {
  const eff = effortOf(catalog, modelValue);
  if (eff === null) return { kind: "unsupported" };
  if (eff !== undefined) {
    return eff.choices.length > 0 ? { kind: "supported", option: eff } : { kind: "unsupported" };
  }
  return { kind: "unknown" };
}

/** 新对话默认思考等级可用的档位：按所选默认模型（未选时按 agent 自己的默认模型）算 */
export function thoughtStateForDefaults(
  catalog: AgentCatalog,
  defaults: Readonly<Record<string, string>>,
): ThoughtState {
  const modelOpt = modelOptionOf(catalog.options);
  const activeModel = effectiveModelValue(catalog, defaults);
  if (activeModel !== undefined) {
    const summary = modelEffortSummary(catalog, activeModel);
    if (summary.kind !== "unknown") return summary;
    // 缓存里没单记这个模型时，若正好是 agent 当前默认模型，退回顶层 options 的 thought_level
    if (activeModel === modelOpt?.value) {
      const top = thoughtOptionOf(catalog.options);
      if (top && top.choices.length > 0) return { kind: "supported", option: top };
    }
    return { kind: "unknown" };
  }
  const top = thoughtOptionOf(catalog.options);
  return top && top.choices.length > 0 ? { kind: "supported", option: top } : { kind: "unsupported" };
}

/** 模型和思考等级之外的其余配置项：权限模式（category = mode）排最前，其余保持原序 */
export function otherCatalogOptions(catalog: AgentCatalog): ConfigOption[] {
  const modelId = modelOptionOf(catalog.options)?.id;
  const thoughtId = thoughtOptionId(catalog);
  const rest = catalog.options.filter(
    (o) =>
      o.category !== "model" &&
      o.category !== "thought_level" &&
      (modelId === undefined || o.id !== modelId) &&
      (thoughtId === undefined || o.id !== thoughtId),
  );
  return rest
    .map((option, index) => ({ option, index, rank: option.category === "mode" ? 0 : 1 }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((x) => x.option);
}

/** 按关键字筛选模型表（不区分大小写，匹配名称、标识、描述） */
export function filterModelChoices(choices: readonly ModelChoice[], query: string): ModelChoice[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...choices];
  return choices.filter((c) => {
    const hay = [c.name, c.value, c.description ?? ""].join(" ").toLowerCase();
    return hay.includes(q);
  });
}

/** 模型不多（≤ 8 个，如 Antigravity）默认展开，较多（如 Codex 的 26 个）默认收起 */
export function defaultModelsExpanded(count: number): boolean {
  return count > 0 && count <= 8;
}
