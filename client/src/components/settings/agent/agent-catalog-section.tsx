import { AlertCircle, ArrowUpRight, Check, Clock, Copy, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { modelOptionOf } from "../../../../../server/src/contract/chat/agents.ts";
import type { AgentId, ConfigOption } from "../../../../../server/src/contract/chat/views.ts";
import { useAgentSettings } from "../../../hooks/use-agent-settings.ts";
import { useT } from "../../../i18n/use-t.ts";
import { type ConfigWords, configWords, relativeTime } from "../../../panels/chat/chat-panels.ts";
import { AgentModelsCard } from "./agent-models-card.tsx";
import { AgentOptionPicker } from "./agent-option-picker.tsx";
import {
  agentVersionOf,
  effectiveModelValue,
  otherCatalogOptions,
  thoughtOptionId,
  thoughtStateForDefaults,
} from "./agent-view.ts";

/**
 * 每家 agent 的「模型表与新对话默认」设置块（adr-019，product.md 第 93 条）：
 * Codex 和 Antigravity 共用这一套。展示版本、模型表拉取时间、刷新按钮、失败原文（可复制）、
 * 新对话默认值（模型、跟随模型变化的思考等级、以及其余全部 ACP 配置项）和可折叠模型表。
 */

export interface AgentCatalogSectionProps {
  agentId: AgentId;
  openEnvironment(): void;
}

function useRelativeClock(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function formatExactTime(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

function pillClass(active: boolean): string {
  return cn(
    "inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium transition-[color,background-color,transform,translate,scale] duration-(--dur-1) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50",
    active
      ? "bg-primary/14 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_35%,transparent)]"
      : "bg-secondary/60 text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] hover:bg-secondary hover:text-foreground",
  );
}

function ErrorBanner({ error }: { error: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = () => {
    void navigator.clipboard.writeText(error).then(
      () => {
        setCopied(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 1500);
      },
      () => {
        // 剪贴板不可用时静默
      },
    );
  };
  const copyLabel = t(copied ? "settings:agent.copiedError" : "settings:agent.copyError");

  return (
    <div
      role="alert"
      className="overflow-hidden rounded-xl bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_25%,transparent)]"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-2">
        <span className="flex items-center gap-2 text-xs font-medium">
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
          <span>{t("settings:agent.fetchError")}</span>
        </span>
        <Button
          size="icon-xs"
          variant="ghost"
          title={copyLabel}
          aria-label={copyLabel}
          onClick={copy}
          className="size-6 text-destructive/80 hover:bg-destructive/15 hover:text-destructive"
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        </Button>
      </div>
      <pre className="m-0 max-h-32 overflow-y-auto border-t border-destructive/20 bg-destructive/[0.05] px-3.5 py-2 font-mono text-[11px] leading-relaxed break-all whitespace-pre-wrap text-destructive/90 select-text">
        {error}
      </pre>
    </div>
  );
}

function ThoughtControl({
  option,
  value,
  words,
  disabled,
  onSelect,
}: {
  option: ConfigOption;
  value: string | undefined;
  words: ConfigWords;
  disabled: boolean;
  onSelect(value: string | null): void;
}) {
  const { t } = useT();
  if (option.choices.length > 6) {
    return <AgentOptionPicker option={option} value={value} words={words} disabled={disabled} onSelect={onSelect} />;
  }
  const defaultLabel = option.value ? words.value(option, option.value) : "";
  return (
    <fieldset
      aria-label={words.name(option)}
      className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0 sm:justify-end"
    >
      <button
        type="button"
        aria-pressed={value === undefined}
        disabled={disabled}
        onClick={() => {
          if (value !== undefined) onSelect(null);
        }}
        className={pillClass(value === undefined)}
      >
        {defaultLabel
          ? t("settings:agent.defaultWith", { value: defaultLabel })
          : t("settings:agent.followDefaultShort")}
      </button>
      {option.choices.map((c) => {
        const active = value === c.value;
        return (
          <button
            key={c.value}
            type="button"
            aria-pressed={active}
            disabled={disabled}
            onClick={() => {
              if (!active) onSelect(c.value);
            }}
            className={pillClass(active)}
          >
            {words.value(option, c.value)}
          </button>
        );
      })}
    </fieldset>
  );
}

export function AgentCatalogSection({ agentId, openEnvironment }: AgentCatalogSectionProps) {
  const { t, locale } = useT();
  const { agents, loading, refresh, setDefault } = useAgentSettings();
  const now = useRelativeClock();
  const words = configWords(t);

  const agent = agents?.find((a) => a.id === agentId);
  if (loading && !agent) {
    return <div className="h-[180px] rounded-xl bg-secondary/25" />;
  }
  if (!agent) return null;

  if (!agent.installed) {
    const goEnv = t("settings:agent.goEnvironment");
    return (
      <div className="flex items-center gap-3 rounded-xl bg-card px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--border)]">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-warn/14 text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_28%,transparent)]">
          <AlertCircle className="size-4" aria-hidden />
        </span>
        <p className="m-0 min-w-0 flex-1 text-xs leading-relaxed text-muted-foreground">
          {t("settings:agent.notInstalled", { name: agent.name })}
        </p>
        <Button
          size="icon-sm"
          variant="secondary"
          title={goEnv}
          aria-label={goEnv}
          onClick={openEnvironment}
          className="shrink-0"
        >
          <ArrowUpRight />
        </Button>
      </div>
    );
  }

  const catalog = agent.catalog;
  const version = agentVersionOf(agent);
  const busy = agent.refreshing || refresh.pending;
  const saving = setDefault.pending;
  const refreshLabel = t("settings:agent.refresh");

  const fetchedRel = catalog ? relativeTime(catalog.fetchedAt, now) : undefined;
  const fetchedWhen = fetchedRel
    ? fetchedRel.key === "justNow"
      ? t("settings:agent.time.justNow")
      : t(`settings:agent.time.${fetchedRel.key}`, { count: fetchedRel.count })
    : undefined;

  const modelOpt = catalog ? modelOptionOf(catalog.options) : undefined;
  const activeModelVal = catalog ? effectiveModelValue(catalog, agent.defaults) : undefined;
  const activeModelLabel =
    modelOpt && activeModelVal !== undefined ? words.value(modelOpt, activeModelVal) : activeModelVal;
  const thoughtState = catalog ? thoughtStateForDefaults(catalog, agent.defaults) : undefined;
  const showThoughtRow =
    catalog !== undefined &&
    (thoughtState?.kind === "supported" ||
      thoughtState?.kind === "unsupported" ||
      thoughtOptionId(catalog) !== undefined);
  const others = catalog ? otherCatalogOptions(catalog) : [];

  const update = (id: string, value: string | null) => {
    void setDefault.run({ agent: agent.id, id, value });
  };

  return (
    <div className="flex flex-col gap-2.5">
      <section className="overflow-hidden rounded-xl bg-card shadow-[inset_0_0_0_1px_var(--border)]">
        <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-secondary/20 px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
            {version ? (
              <code className="rounded-md bg-secondary/80 px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-foreground/85 shadow-[inset_0_0_0_1px_var(--border)] select-text">
                v{version}
              </code>
            ) : null}
            {busy ? (
              <span className="inline-flex items-center gap-1.5 text-primary">
                <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
                <span>{t("settings:agent.refreshing")}</span>
              </span>
            ) : catalog && fetchedWhen ? (
              <span
                title={formatExactTime(catalog.fetchedAt, locale)}
                className="inline-flex items-center gap-1.5 tabular-nums"
              >
                <Clock className="size-3 shrink-0 opacity-75" aria-hidden />
                <span>{t("settings:agent.fetchedAt", { when: fetchedWhen })}</span>
              </span>
            ) : (
              <span>{t("settings:agent.noCatalogShort")}</span>
            )}
          </div>

          <Button
            size="icon-sm"
            variant="secondary"
            title={refreshLabel}
            aria-label={refreshLabel}
            disabled={busy}
            onClick={() => void refresh.run(agent.id)}
          >
            <RefreshCw className={cn(busy && "animate-spin motion-reduce:animate-none")} />
          </Button>
        </div>

        {!catalog ? (
          <div className="flex items-center gap-2.5 px-4 py-5 text-xs text-muted-foreground">
            {busy ? (
              <>
                <LoaderCircle
                  className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                  aria-hidden
                />
                <span>{t("settings:agent.fetchingHint", { name: agent.name })}</span>
              </>
            ) : (
              <span>{t("settings:agent.emptyCatalog")}</span>
            )}
          </div>
        ) : (
          <div className="divide-y divide-border/60">
            {modelOpt ? (
              <div className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[13px] font-medium text-foreground">{words.name(modelOpt)}</span>
                  <small className="truncate text-xs leading-snug text-muted-foreground">
                    {modelOpt.choices.find((c) => c.value === activeModelVal)?.description ??
                      (modelOpt.value
                        ? t("settings:agent.agentDefaultIs", { value: words.value(modelOpt, modelOpt.value) })
                        : t("settings:agent.newChatNote"))}
                  </small>
                </div>
                <AgentOptionPicker
                  option={modelOpt}
                  value={agent.defaults[modelOpt.id]}
                  words={words}
                  disabled={saving}
                  onSelect={(v) => update(modelOpt.id, v)}
                />
              </div>
            ) : null}

            {showThoughtRow && thoughtState ? (
              <div className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-5">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[13px] font-medium text-foreground">
                    {thoughtState.kind === "supported"
                      ? words.name(thoughtState.option)
                      : t("chat:config.thought_level")}
                  </span>
                  <small className="truncate text-xs leading-snug text-muted-foreground">
                    {thoughtState.kind === "supported" && activeModelLabel
                      ? t("settings:agent.thoughtForModel", { model: activeModelLabel })
                      : thoughtState.kind === "unsupported" && activeModelLabel
                        ? t("settings:agent.thoughtUnsupportedFor", { model: activeModelLabel })
                        : t("settings:agent.thoughtUnknown")}
                  </small>
                </div>

                {thoughtState.kind === "supported" ? (
                  <ThoughtControl
                    option={thoughtState.option}
                    value={agent.defaults[thoughtState.option.id]}
                    words={words}
                    disabled={saving}
                    onSelect={(v) => update(thoughtState.option.id, v)}
                  />
                ) : (
                  <span className="inline-flex h-7 shrink-0 items-center self-start rounded-md bg-secondary/55 px-2.5 text-xs text-muted-foreground sm:self-auto">
                    {t(
                      thoughtState.kind === "unsupported"
                        ? "settings:agent.thoughtUnsupported"
                        : "settings:agent.thoughtUnknown",
                    )}
                  </span>
                )}
              </div>
            ) : null}

            {others.map((opt) => {
              const selected = agent.defaults[opt.id];
              const effective = selected ?? opt.value;
              const desc = opt.choices.find((c) => c.value === effective)?.description;
              return (
                <div
                  key={opt.id}
                  className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-5"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[13px] font-medium text-foreground">{words.name(opt)}</span>
                    <small className="truncate text-xs leading-snug text-muted-foreground">
                      {desc ??
                        (opt.value
                          ? t("settings:agent.agentDefaultIs", { value: words.value(opt, opt.value) })
                          : t("settings:agent.newChatNote"))}
                    </small>
                  </div>
                  <AgentOptionPicker
                    option={opt}
                    value={selected}
                    words={words}
                    disabled={saving}
                    onSelect={(v) => update(opt.id, v)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {agent.error ? <ErrorBanner error={agent.error} /> : null}

      {catalog && modelOpt && modelOpt.choices.length > 0 ? (
        <AgentModelsCard
          catalog={catalog}
          modelOption={modelOpt}
          selectedDefault={agent.defaults[modelOpt.id]}
          words={words}
        />
      ) : null}
    </div>
  );
}
