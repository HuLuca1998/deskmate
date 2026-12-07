import { cn } from "@/lib/utils";
import { modelOptionOf } from "../../../../../server/src/contract/chat/agents.ts";
import type { AgentId } from "../../../../../server/src/contract/chat/views.ts";
import { useAgentSettings } from "../../../hooks/use-agent-settings.ts";
import { useT } from "../../../i18n/use-t.ts";
import { AgentIcon } from "../../agent-icon.tsx";
import { agentVersionOf } from "./agent-view.ts";

/**
 * 通用 agent 顶部总览卡（用于 Antigravity 等不单独读写本地配置文件的 agent 设置页）：
 * 一眼看清图标、安装状态、版本和缓存的模型数量。
 */

export function AgentOverviewCard({ agentId }: { agentId: AgentId }) {
  const { t } = useT();
  const { agents, loading } = useAgentSettings();
  const agent = agents?.find((a) => a.id === agentId);

  if (loading && !agent) {
    return <div className="h-[68px] rounded-xl bg-secondary/25" />;
  }

  const installed = agent?.installed ?? false;
  const hasError = Boolean(agent?.error);
  const version = agentVersionOf(agent);
  const modelCount = agent?.catalog ? (modelOptionOf(agent.catalog.options)?.choices.length ?? 0) : 0;

  return (
    <div className="overflow-hidden rounded-xl bg-card shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex items-center gap-3 px-4 py-3">
        <span
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-lg shadow-[inset_0_0_0_1px_var(--border)]",
            !installed
              ? "bg-warn/14 text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_28%,transparent)]"
              : hasError
                ? "bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]"
                : "bg-ok/12 text-ok shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok)_24%,transparent)]",
          )}
        >
          <AgentIcon icon={agent?.icon} className="size-4" />
        </span>

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <b className="text-[13px] font-semibold text-foreground">
              {agent?.name ?? t(`settings:section.${agentId}`)}
            </b>
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] leading-none font-medium",
                installed ? "bg-ok/12 text-ok" : "bg-warn/14 text-warn",
              )}
            >
              <i aria-hidden className={cn("size-1.5 rounded-full", installed ? "bg-ok" : "bg-warn")} />
              <span>{t(installed ? "settings:agent.status.installed" : "settings:agent.status.missing")}</span>
            </span>
            {version ? (
              <code className="rounded-md bg-secondary/80 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-foreground/85 shadow-[inset_0_0_0_1px_var(--border)] select-text">
                v{version}
              </code>
            ) : null}
            {installed && modelCount > 0 ? (
              <span className="rounded-full bg-secondary/75 px-2 py-0.5 text-[10.5px] leading-none text-muted-foreground tabular-nums">
                {t("settings:agent.models.count", { count: modelCount })}
              </span>
            ) : null}
          </div>
          <small className="text-[11.5px] leading-snug text-muted-foreground">{t("settings:agy.overview.note")}</small>
        </div>
      </div>
    </div>
  );
}
