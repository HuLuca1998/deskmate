import { AgentIconById } from "../../agent-icon.tsx";
import type { SettingsSection } from "../sections.ts";
import { AgentCatalogSection } from "./agent-catalog-section.tsx";
import { AgentOverviewCard } from "./agent-overview-card.tsx";

/**
 * 设置里的「Antigravity」（adr-019，product.md 第 93 条）：
 * 紧跟在 Codex 下面，展示安装状态、版本、模型表缓存与新对话默认值。
 */
export const AGY_SECTION: SettingsSection = {
  id: "agy",
  title: "settings:section.agy",
  subtitle: "settings:agy.subtitle",
  icon: <AgentIconById id="agy" />,
  items: [
    {
      id: "agy-overview",
      name: "settings:agy.overview.name",
      note: "settings:agy.overview.note",
      bare: true,
      control: () => <AgentOverviewCard agentId="agy" />,
    },
    {
      id: "agy-catalog",
      group: "settings:agent.group",
      name: "settings:agent.item.name",
      note: "settings:agent.item.note",
      searchExtra: "settings:section.agy",
      bare: true,
      control: (env) => <AgentCatalogSection agentId="agy" openEnvironment={() => env.openTab?.("environment")} />,
    },
  ],
};
