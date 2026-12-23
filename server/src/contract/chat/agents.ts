import {
  arr,
  bool,
  dict,
  lit,
  nullable,
  num,
  type Out,
  obj,
  opt,
  str,
} from "./shape.ts";
import { AGENT_IDS, configOption } from "./views.ts";

/**
 * 每个 agent 的设置（adr-019，product.md 第 93 条）：模型表的缓存、新对话的默认值、拉取的状态。
 * 模型表 = 起一次 agent、开个临时会话拿到的全部配置项，加上每个模型能选的思考等级（换了模型才知道）。
 */

const many =
  <T>(s: (v: unknown) => T | undefined, max = 1000) =>
  (raw: unknown) =>
    arr(s, max)(raw) ?? [];

/** 一个模型的思考等级那一项；option 为 null 表示这个模型没有思考等级 */
const effort = obj({ model: str(500), option: nullable(configOption) });

/** 模型表的缓存：什么时候拉的、当时 agent 的版本、全部配置项（value 是 agent 自己的默认值）、每个模型的思考等级 */
const catalog = obj({
  fetchedAt: num,
  version: opt(str(100)),
  options: many(configOption, 100),
  efforts: many(effort),
  /** 模型 → 上下文窗口（token 数）：agent 在对话里报过的才有，不写死、不猜（同一家的几个模型也不一样大） */
  windows: opt(dict(num, 500)),
});

/** 设置页上的一家：icon 是本机装的那个 app 里读出来的单色图（data: 地址），读不到就没有 */
const agentSettings = obj({
  id: lit(AGENT_IDS),
  name: str(200),
  installed: bool,
  version: opt(str(100)),
  icon: opt(str(100_000)),
  catalog: opt(catalog),
  /** 新对话的默认值：配置项 id → 值 */
  defaults: (raw: unknown) => dict(str(500), 100)(raw) ?? {},
  refreshing: bool,
  /** 上次拉模型表失败的原因（agent 给的那几行） */
  error: opt(str(2000)),
});

/** 设一项默认值；value 为 null 是清掉（回到 agent 自己的默认） */
const setDefault = obj({
  agent: lit(AGENT_IDS),
  id: str(200),
  value: nullable(str(500)),
});

export type AgentCatalog = Out<typeof catalog>;
export type AgentEffort = Out<typeof effort>;
export type AgentSettings = Out<typeof agentSettings>;
export type SetAgentDefault = Out<typeof setDefault>;

export const readAgentCatalog = catalog;
export const readAgentSettingsList = many(agentSettings, 20);
export const readSetAgentDefault = setDefault;
export const readAgentRef = obj({ agent: lit(AGENT_IDS) });

/** 配置项里哪一项是模型、哪一项是思考等级：按 ACP 的 category 认，老的 agent 没 category 就按 id 认 */
export const modelOptionOf = (options: readonly Out<typeof configOption>[]) =>
  options.find((o) => o.category === "model") ??
  options.find((o) => o.id === "model");
export const thoughtOptionOf = (options: readonly Out<typeof configOption>[]) =>
  options.find((o) => o.category === "thought_level");

/** 照这几项配置，用的那个模型窗口多大；agent 还没报过就不知道 */
export function windowOf(
  cat: AgentCatalog | undefined,
  options: readonly Out<typeof configOption>[],
  chosen: Readonly<Record<string, string>> = {},
): number | undefined {
  const model = modelOptionOf(options);
  return model && cat?.windows?.[chosen[model.id] ?? model.value];
}

/** 某个模型能选的思考等级那一项：null 是这个模型没有；undefined 是不知道（缓存里没这个模型） */
export function effortOf(
  cat: AgentCatalog,
  model: string,
): Out<typeof configOption> | null | undefined {
  return cat.efforts.find((e) => e.model === model)?.option;
}
