import { useCodex } from "../../../hooks/use-codex.ts";
import { AgentIconById } from "../../agent-icon.tsx";
import { AgentCatalogSection } from "../agent/agent-catalog-section.tsx";
import type { SettingsSection } from "../sections.ts";
import { CodexAuthCard } from "./codex-auth-card.tsx";
import { CodexCoreCard } from "./codex-core-card.tsx";
import { CodexHeader } from "./codex-header.tsx";
import { CodexProvidersCard } from "./codex-providers.tsx";
import { codexNeedsAttention } from "./codex-view.ts";

/**
 * 设置里的「Codex」（product.md 第 92 条）：
 * 紧跟「环境」下面，直接读写主人电脑上 codex 自己的 config.toml 与 auth.json。
 * 拆成总览、模型与推理、服务商、身份与密钥四项，便于设置内跨分类搜索。
 */

function CodexBadge() {
  const { codex } = useCodex();
  return codexNeedsAttention(codex) ? <span aria-hidden className="ml-auto size-1.5 rounded-full bg-warn" /> : null;
}

export const CODEX_SECTION: SettingsSection = {
  id: "codex",
  title: "settings:section.codex",
  subtitle: "settings:codex.subtitle",
  icon: <AgentIconById id="codex" />,
  badge: <CodexBadge />,
  items: [
    {
      id: "codex-overview",
      name: "settings:codex.overview.name",
      note: "settings:codex.overview.note",
      bare: true,
      control: () => <CodexHeader />,
    },
    {
      id: "codex-catalog",
      group: "settings:agent.group",
      name: "settings:agent.item.name",
      note: "settings:agent.item.note",
      searchExtra: "settings:section.codex",
      bare: true,
      control: (env) => <AgentCatalogSection agentId="codex" openEnvironment={() => env.openTab?.("environment")} />,
    },
    {
      id: "codex-core",
      group: "settings:codex.group.model",
      name: "settings:codex.core.name",
      note: "settings:codex.core.note",
      bare: true,
      control: () => <CodexCoreCard />,
    },
    {
      id: "codex-providers",
      group: "settings:codex.group.providers",
      name: "settings:codex.providers.name",
      note: "settings:codex.providers.note",
      bare: true,
      control: () => <CodexProvidersCard />,
    },
    {
      id: "codex-auth",
      group: "settings:codex.group.auth",
      name: "settings:codex.auth.name",
      note: "settings:codex.auth.note",
      bare: true,
      control: () => <CodexAuthCard />,
    },
  ],
};
