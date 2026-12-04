import { Boxes } from "lucide-react";
import { TOOL_GROUP, TOOL_IDS } from "../../../../../server/src/contract/environment.ts";
import { useEnvironment } from "../../../hooks/use-environment.ts";
import type { SettingItem, SettingsSection } from "../sections.ts";
import { attention, GROUP_ORDER } from "./env-view.ts";
import { EnvironmentHeader } from "./environment-header.tsx";
import { ToolCard } from "./environment-tool.tsx";

/**
 * 设置里的「环境」（product.md 第 91 条，adr-018）：
 * 顶部总览卡（终端环境、检查时间、健康计数、刷新 / 批量更新 / 批量安装与后台任务）+
 * 按 GROUP_ORDER 分组的各项依赖卡片（每项单独挂为 SettingItem，便于设置内跨分类搜索）。
 */

function Badge() {
  const { env } = useEnvironment();
  const n = attention(env);
  return n > 0 ? (
    <span className="ml-auto rounded-full bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium text-primary tabular-nums">
      {n}
    </span>
  ) : null;
}

const TOOL_ITEMS: SettingItem[] = GROUP_ORDER.flatMap((group) =>
  TOOL_IDS.filter((id) => TOOL_GROUP[id] === group).map((id) => ({
    id: `env-${id}`,
    name: `settings:env.tool.${id}.name`,
    note: `settings:env.tool.${id}.why`,
    group: `settings:env.group.${group}`,
    bare: true,
    control: () => <ToolCard id={id} />,
  })),
);

export const ENVIRONMENT_SECTION: SettingsSection = {
  id: "environment",
  title: "settings:section.environment",
  subtitle: "settings:env.note",
  icon: <Boxes />,
  badge: <Badge />,
  items: [
    {
      id: "env-status",
      name: "settings:env.title",
      note: "settings:env.note",
      bare: true,
      control: () => <EnvironmentHeader />,
    },
    ...TOOL_ITEMS,
  ],
};
