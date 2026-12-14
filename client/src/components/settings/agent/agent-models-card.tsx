import { ChevronRight, Layers, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { AgentCatalog } from "../../../../../server/src/contract/chat/agents.ts";
import type { ConfigOption } from "../../../../../server/src/contract/chat/views.ts";
import { useT } from "../../../i18n/use-t.ts";
import type { ConfigWords } from "../../../panels/chat/chat-panels.ts";
import { Collapse } from "../../collapse.tsx";
import { Tip } from "../../tooltip.tsx";
import { defaultModelsExpanded, filterModelChoices, modelEffortSummary } from "./agent-view.ts";

/**
 * agent 模型表浏览器（adr-019 §1，product.md 第 93 条）：
 * 紧凑列出全部模型（名称、标识、描述）及每个模型支持的思考等级；
 * 模型较多（如 Codex 26 个）时默认收起，展开后带快速搜索和限高滚动，不撑长整页设置。
 */

export interface AgentModelsCardProps {
  catalog: AgentCatalog;
  modelOption: ConfigOption;
  /** 主人设的新对话默认模型（未设时 undefined） */
  selectedDefault: string | undefined;
  words: ConfigWords;
}

export function AgentModelsCard({ catalog, modelOption, selectedDefault, words }: AgentModelsCardProps) {
  const { t } = useT();
  const models = modelOption.choices;
  const [expanded, setExpanded] = useState(() => defaultModelsExpanded(models.length));
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => filterModelChoices(models, query), [models, query]);
  const toggleLabel = t(expanded ? "settings:agent.models.collapse" : "settings:agent.models.expand");
  const showSearch = models.length > 6;
  const activeDefault = selectedDefault ?? modelOption.value;
  const activeDefaultLabel = activeDefault ? words.value(modelOption, activeDefault) : undefined;

  return (
    <section className="overflow-hidden rounded-xl bg-group shadow-[inset_0_0_0_1px_var(--group-ring)]">
      <button
        type="button"
        aria-expanded={expanded}
        aria-label={toggleLabel}
        onClick={() => setExpanded((v) => !v)}
        className="dm-press-row flex w-full items-center gap-2.5 px-4 py-2.5 text-left outline-none hover:bg-secondary/35 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Layers className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="text-body font-medium text-foreground">{t("settings:agent.models.title")}</span>
        <span className="rounded-full bg-secondary/85 px-1.5 py-0.5 font-mono text-2xs leading-none text-muted-foreground tabular-nums">
          {models.length}
        </span>
        {!expanded && activeDefaultLabel ? (
          <span className="ml-1 min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {t("settings:agent.models.collapsedHint", { model: activeDefaultLabel })}
          </span>
        ) : (
          <span className="flex-1" />
        )}
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-[transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft)",
            expanded && "rotate-90",
          )}
        />
      </button>

      <Collapse open={expanded}>
        <div className="border-t border-border/60">
          {showSearch ? (
            <div className="flex items-center gap-2 border-b border-border/60 bg-secondary/20 px-3.5 py-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden
                />
                <Input
                  value={query}
                  placeholder={t("settings:agent.models.search")}
                  aria-label={t("settings:agent.models.search")}
                  onChange={(e) => setQuery(e.currentTarget.value)}
                  className={cn("h-7 pl-8 text-xs select-text md:text-xs", query && "pr-7")}
                />
                {query ? (
                  <Tip label={t("settings:agent.models.clearSearch")}>
                    <button
                      type="button"
                      aria-label={t("settings:agent.models.clearSearch")}
                      onClick={() => setQuery("")}
                      className="dm-press-icon dm-touch-target absolute top-1/2 right-0.5 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <X className="size-3.5" />
                    </button>
                  </Tip>
                ) : null}
              </div>
              {query.trim() ? (
                <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
                  {filtered.length} / {models.length}
                </span>
              ) : null}
            </div>
          ) : null}

          {filtered.length === 0 ? (
            <p className="m-0 px-4 py-6 text-center text-xs text-muted-foreground">
              {t("settings:agent.models.noMatch")}
            </p>
          ) : (
            <div className="max-h-[340px] divide-y divide-border/50 overflow-y-auto">
              {filtered.map((choice) => {
                const effort = modelEffortSummary(catalog, choice.value);
                const isChosenDefault = selectedDefault === choice.value;
                const isAgentDefault = modelOption.value === choice.value;
                const showSlug = choice.name !== choice.value;

                return (
                  <div
                    key={choice.value}
                    className="flex flex-col gap-1.5 px-4 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-medium text-foreground select-text">{choice.name}</span>
                        {showSlug ? (
                          <code className="font-mono text-2xs text-muted-foreground select-text">{choice.value}</code>
                        ) : null}
                        {isChosenDefault ? (
                          <span className="rounded-full bg-primary/14 px-1.5 py-0.5 text-2xs leading-none font-medium text-primary">
                            {t("settings:agent.models.customDefaultTag")}
                          </span>
                        ) : isAgentDefault ? (
                          <span className="rounded-full bg-secondary px-1.5 py-0.5 text-2xs leading-none text-muted-foreground">
                            {t("settings:agent.agentDefaultTag")}
                          </span>
                        ) : null}
                      </div>
                      {choice.description ? (
                        <Tip label={choice.description}>
                          <small className="line-clamp-2 text-caption leading-snug text-muted-foreground">
                            {choice.description}
                          </small>
                        </Tip>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1 sm:max-w-[240px] sm:justify-end">
                      {effort.kind === "supported" ? (
                        effort.option.choices.map((level) => {
                          const isDefaultLevel = level.value === effort.option.value;
                          return (
                            <span
                              key={level.value}
                              className={cn(
                                "rounded px-1.5 py-0.5 text-2xs leading-none",
                                isDefaultLevel
                                  ? "bg-primary/12 font-medium text-primary"
                                  : "bg-secondary/70 text-muted-foreground",
                              )}
                            >
                              {words.value(effort.option, level.value)}
                            </span>
                          );
                        })
                      ) : (
                        <span className="rounded bg-secondary/50 px-1.5 py-0.5 text-2xs leading-none text-muted-foreground">
                          {t(
                            effort.kind === "unsupported"
                              ? "settings:agent.thoughtUnsupported"
                              : "settings:agent.thoughtUnknown",
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Collapse>
    </section>
  );
}
