import { useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import type { AgentSettings } from "../../../../server/src/contract/chat/agents.ts";
import { type ConfigStats, DIMENSIONS } from "../../../../server/src/contract/chat/roles.ts";
import { AGENT_IDS } from "../../../../server/src/contract/chat/views.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { useT } from "../../i18n/use-t.ts";
import { configWords, tokens } from "../chat/chat-panels.ts";
import { filterConfigStats, formatChosenEntries, scoreTone, UNCLASSIFIED_TASK, uniqueTaskTypes } from "./roles-view.ts";

/**
 * 按「agent + 配置 + 任务类型」切开的统计视图（adr-026 §3.9）：
 * 让主人一眼对比不同 ACP + 模型 + 思考深度在各类任务上的完成率、均分、四维表现、均时与上下文用量。
 */

const TONE_CLASS = {
  ok: "bg-ok-soft text-ok ring-ok-border",
  warn: "bg-warn-soft text-warn ring-warn-border",
  destructive: "bg-destructive-soft text-destructive ring-destructive-border",
  muted: "bg-secondary text-muted-foreground ring-border",
} as const;

function ScorePill({ score, fallback }: { score: number | undefined; fallback: string }) {
  const tone = scoreTone(score);
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center rounded-md px-1.5 font-mono text-caption font-semibold tabular-nums ring-1 ring-inset",
        TONE_CLASS[tone],
      )}
    >
      {score !== undefined ? score : fallback}
    </span>
  );
}

function filterChipClass(active: boolean) {
  return cn(
    "dm-press inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
    active
      ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border"
      : "bg-secondary/60 text-muted-foreground ring-1 ring-inset ring-border hover:bg-secondary hover:text-foreground",
  );
}

export function RolesConfigsView({
  configs,
  agentSettings,
}: {
  configs: readonly ConfigStats[];
  agentSettings: readonly AgentSettings[] | undefined;
}) {
  const { t } = useT();
  const words = configWords(t);
  const [agentFilter, setAgentFilter] = useState<string | undefined>();
  const [taskFilter, setTaskFilter] = useState<string | undefined>();

  const taskTypes = useMemo(() => uniqueTaskTypes(configs), [configs]);
  const hasUnclassified = useMemo(() => configs.some((c) => c.taskType === undefined), [configs]);
  const shown = useMemo(() => filterConfigStats(configs, agentFilter, taskFilter), [configs, agentFilter, taskFilter]);
  const activeAgents = useMemo(() => AGENT_IDS.filter((id) => configs.some((c) => c.agent === id)), [configs]);

  if (configs.length === 0) {
    return (
      <p className="m-0 rounded-xl bg-secondary/25 px-4 py-12 text-center text-xs text-muted-foreground ring-1 ring-inset ring-border">
        {t("dispatch:roles.emptyConfigs")}
      </p>
    );
  }

  const none = t("dispatch:roles.configs.none");

  return (
    <div data-roles-configs="" className="flex flex-col gap-3">
      {activeAgents.length > 1 || taskTypes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {activeAgents.length > 1 ? (
            <>
              <button
                type="button"
                aria-pressed={agentFilter === undefined}
                onClick={() => setAgentFilter(undefined)}
                className={filterChipClass(agentFilter === undefined)}
              >
                {t("dispatch:roles.configs.allAgents")}
              </button>
              {activeAgents.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={agentFilter === id}
                  onClick={() => setAgentFilter(agentFilter === id ? undefined : id)}
                  className={filterChipClass(agentFilter === id)}
                >
                  <AgentIconById id={id} className="size-3.5 shrink-0" />
                  <span>{agentSettings?.find((a) => a.id === id)?.name ?? id}</span>
                </button>
              ))}
            </>
          ) : null}
          {taskTypes.length > 0 ? (
            <>
              {activeAgents.length > 1 ? <span aria-hidden className="mx-0.5 h-4 w-px bg-border" /> : null}
              <button
                type="button"
                aria-pressed={taskFilter === undefined}
                onClick={() => setTaskFilter(undefined)}
                className={filterChipClass(taskFilter === undefined)}
              >
                {t("dispatch:roles.configs.allTasks")}
              </button>
              {taskTypes.map((task) => (
                <button
                  key={task}
                  type="button"
                  aria-pressed={taskFilter === task}
                  onClick={() => setTaskFilter(taskFilter === task ? undefined : task)}
                  className={filterChipClass(taskFilter === task)}
                >
                  {task}
                </button>
              ))}
              {hasUnclassified ? (
                <button
                  type="button"
                  aria-pressed={taskFilter === UNCLASSIFIED_TASK}
                  onClick={() => setTaskFilter(taskFilter === UNCLASSIFIED_TASK ? undefined : UNCLASSIFIED_TASK)}
                  className={filterChipClass(taskFilter === UNCLASSIFIED_TASK)}
                >
                  {t("dispatch:roles.configs.unclassified")}
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        {shown.map((row) => {
          const agentInfo = agentSettings?.find((a) => a.id === row.agent);
          const chips = formatChosenEntries(row.chosen, agentInfo?.catalog, words);
          const rowKey = `${row.agent}:${JSON.stringify(Object.entries(row.chosen).sort())}:${row.taskType ?? ""}`;
          return (
            <article
              key={rowKey}
              data-config-row=""
              className="flex flex-col gap-2.5 rounded-xl bg-card p-3.5 shadow-tile ring-1 ring-inset ring-border"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-2 py-0.5 text-xs font-semibold text-foreground">
                    <AgentIconById id={row.agent} className="size-3.5 shrink-0" />
                    <span>{agentInfo?.name ?? row.agent}</span>
                  </span>
                  {chips.length > 0 ? (
                    chips.map((c) => (
                      <span
                        key={c.key}
                        className="inline-flex items-center gap-1 rounded-md bg-secondary/60 px-2 py-0.5 text-caption text-foreground ring-1 ring-inset ring-border"
                      >
                        <span className="text-muted-foreground">{c.label}</span>
                        <span className="font-mono">{c.valueLabel}</span>
                      </span>
                    ))
                  ) : (
                    <span className="text-caption text-muted-foreground">{t("dispatch:roles.defaultConfig")}</span>
                  )}
                </div>
                <span className="shrink-0 rounded-md bg-info-soft px-2 py-0.5 text-caption font-medium text-info ring-1 ring-inset ring-info-border">
                  {row.taskType ?? t("dispatch:roles.configs.unclassified")}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 border-t border-border pt-2.5 text-xs sm:grid-cols-4">
                <div className="flex flex-col gap-1">
                  <span className="text-caption text-muted-foreground">{t("dispatch:roles.configs.colRuns")}</span>
                  <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                    <span className="font-semibold text-foreground">
                      {t("dispatch:roles.callsCount", { count: row.calls })}
                    </span>
                    <span className="text-caption text-ok">
                      {t("dispatch:roles.configs.done", { count: row.done })}
                    </span>
                    {row.failed > 0 ? (
                      <span className="text-caption text-destructive">
                        {t("dispatch:roles.configs.failed", { count: row.failed })}
                      </span>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-caption text-muted-foreground">{t("dispatch:roles.configs.colScore")}</span>
                  <div className="flex items-center gap-1.5">
                    <ScorePill score={row.average} fallback={none} />
                    {row.rated > 0 ? (
                      <span className="text-caption text-muted-foreground tabular-nums">({row.rated})</span>
                    ) : null}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-caption text-muted-foreground">{t("dispatch:roles.configs.colOwner")}</span>
                  <div>
                    <ScorePill score={row.ownerAverage} fallback={none} />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-caption text-muted-foreground">{t("dispatch:roles.configs.colCost")}</span>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-caption text-foreground tabular-nums">
                    <span>
                      {row.minutes !== undefined ? t("dispatch:roles.configs.minutes", { count: row.minutes }) : none}
                    </span>
                    <span className="text-muted-foreground">·</span>
                    <span>{row.used !== undefined ? tokens(row.used) : none}</span>
                  </div>
                </div>
              </div>

              {row.dims ? (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2">
                  <span className="mr-1 text-caption text-muted-foreground">{t("dispatch:roles.configs.colDims")}</span>
                  {DIMENSIONS.map((d) => {
                    const val = row.dims?.[d];
                    if (val === undefined) return null;
                    return (
                      <span
                        key={d}
                        className="inline-flex items-center gap-1 rounded-md bg-secondary/50 px-1.5 py-0.5 text-caption tabular-nums ring-1 ring-inset ring-border"
                      >
                        <span className="text-muted-foreground">{t(`dispatch:roles.dims.${d}`)}</span>
                        <span className="font-mono font-semibold text-foreground">{val}</span>
                      </span>
                    );
                  })}
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </div>
  );
}
