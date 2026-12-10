import { ArrowRight, ArrowUpCircle, Check, Download, ExternalLink, LoaderCircle, RefreshCw, Store } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PluginInfo, StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";
import { usePluginUpdates } from "../../hooks/use-plugin-updates.ts";
import { usePluginActions, usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { pluginIcon } from "../../plugins/plugin-icons.ts";
import rawMarket from "../../plugins/plugin-market.json";
import { type MarketEntry, pickMarketText, readMarketRegistry } from "../../plugins/plugin-market.ts";
import { Tip } from "../tooltip.tsx";
import { StagedCard } from "./plugin-staged.tsx";
import {
  CheckErrorStrip,
  notifyBatchOutcomes,
  notifySingleOutcome,
  UpdateErrorStrip,
  UpdateStatusBadge,
} from "./plugin-update-feedback.tsx";
import {
  applyUpdateOutcomes,
  type CardFeedback,
  type MarketUpdateSummary,
  type PluginUpdateView,
  resolvePluginUpdateView,
  summarizeMarketUpdates,
} from "./plugin-update-view.ts";
import { pluginSectionId } from "./plugins-section.tsx";
import { MARKET_TAB, type SettingsEnv, type SettingsSection } from "./sections.ts";

/**
 * 插件市场（product.md 第 75、103 条）：
 * 清单来自随 App 发布的 plugin-market.json；已装插件展示版本号与短提交号，
 * 有新版本时标出并支持单张或一键全部更新；多要权限的新版在卡片内展开审批卡。
 */
const MARKET_ENTRIES = readMarketRegistry(rawMarket);

function MarketHeader(props: {
  summary: MarketUpdateSummary;
  checking: boolean;
  onUpdateAll(): void;
  onRecheck(): void;
}) {
  const { t } = useT();
  const { summary, checking } = props;
  const showUpdateAll = summary.actionableIds.length > 0 || summary.updatingCount > 0;
  const updateCount = summary.updatingCount > 0 ? summary.updatingCount : summary.actionableIds.length;
  const updateAllLabel = t("plugins:upgrade.updateAll", { count: updateCount });
  const recheckLabel = t("plugins:upgrade.recheck");

  return (
    <div
      data-market-header=""
      className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-card/90 px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]"
    >
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <i
            aria-hidden
            className={cn("size-1.5 rounded-full", summary.installedCount > 0 ? "bg-ok" : "bg-muted-foreground/50")}
          />
          <span className="tabular-nums">
            {t("plugins:market.summaryInstalled", { installed: summary.installedCount, total: summary.total })}
          </span>
        </span>

        {summary.installedCount > 0 ? (
          summary.updatingCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-primary">
              <LoaderCircle className="size-3 animate-spin" aria-hidden />
              <span className="tabular-nums">
                {t("plugins:market.summaryUpdating", { count: summary.updatingCount })}
              </span>
            </span>
          ) : checking ? (
            <span className="inline-flex items-center gap-1.5">
              <LoaderCircle className="size-3 animate-spin" aria-hidden />
              <span>{t("plugins:market.summaryChecking")}</span>
            </span>
          ) : summary.actionableIds.length > 0 ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-primary">
              <i aria-hidden className="size-1.5 rounded-full bg-primary" />
              <span className="tabular-nums">
                {t("plugins:market.summaryUpdates", { count: summary.actionableIds.length })}
              </span>
            </span>
          ) : summary.reviewCount > 0 ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-warn">
              <i aria-hidden className="size-1.5 rounded-full bg-warn" />
              <span className="tabular-nums">{t("plugins:market.summaryReview", { count: summary.reviewCount })}</span>
            </span>
          ) : summary.checkErrorCount > 0 ? (
            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden className="size-1.5 rounded-full bg-muted-foreground/60" />
              <span className="tabular-nums">
                {t("plugins:market.summaryCheckFailed", { count: summary.checkErrorCount })}
              </span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden className="size-1.5 rounded-full bg-ok" />
              <span>{t("plugins:market.summaryAllLatest")}</span>
            </span>
          )
        ) : null}

        {summary.actionableIds.length > 0 && summary.reviewCount > 0 && summary.updatingCount === 0 ? (
          <span className="inline-flex items-center gap-1.5 font-medium text-warn">
            <i aria-hidden className="size-1.5 rounded-full bg-warn" />
            <span className="tabular-nums">{t("plugins:market.summaryReview", { count: summary.reviewCount })}</span>
          </span>
        ) : null}
      </div>

      {summary.installedCount > 0 ? (
        <div className="flex shrink-0 items-center gap-1.5">
          {showUpdateAll ? (
            <Tip label={updateAllLabel}>
              <Button
                size="sm"
                variant="default"
                data-market-update-all=""
                aria-label={updateAllLabel}
                aria-busy={summary.updatingCount > 0 || undefined}
                disabled={summary.updatingCount > 0 || summary.actionableIds.length === 0}
                onClick={props.onUpdateAll}
                className="dm-touch-target h-7 animate-[dm-pop-in_var(--dur-2)_var(--ease-pop)_backwards] gap-1.5 rounded-md px-2.5"
              >
                {summary.updatingCount > 0 ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <ArrowUpCircle className="size-3.5" />
                )}
                <span className="font-mono text-caption font-semibold tabular-nums">{updateCount}</span>
              </Button>
            </Tip>
          ) : null}
          <Tip label={recheckLabel}>
            <Button
              size="icon-sm"
              variant="secondary"
              data-market-recheck=""
              aria-label={recheckLabel}
              aria-busy={checking || undefined}
              disabled={checking || summary.updatingCount > 0}
              onClick={props.onRecheck}
              className="dm-touch-target rounded-md"
            >
              <RefreshCw className={cn(checking && "animate-spin")} />
            </Button>
          </Tip>
        </div>
      ) : null}
    </div>
  );
}

function MarketCard({
  entry,
  installed,
  view,
  checkingUpdates,
  onOpenInstalled,
  onUpdate,
  onApproveUpdate,
  onDismissUpdate,
  onDismissError,
  onRecheck,
}: {
  entry: MarketEntry;
  installed: PluginInfo | undefined;
  view: PluginUpdateView;
  checkingUpdates: boolean;
  onOpenInstalled(): void;
  onUpdate(): void;
  onApproveUpdate(): void;
  onDismissUpdate(): void;
  onDismissError(): void;
  onRecheck(): void;
}) {
  const { t, locale } = useT();
  const actions = usePluginActions();
  const [staged, setStaged] = useState<StagedPlugin | undefined>(undefined);
  const [inspecting, setInspecting] = useState(false);

  const Icon = pluginIcon(entry.icon);
  const name = pickMarketText(entry.name, locale);
  const summary = pickMarketText(entry.summary, locale);

  const startInstall = async () => {
    if (inspecting) return;
    setInspecting(true);
    setStaged(undefined);
    try {
      const got = await actions.inspect.run(entry.repo, entry.ref);
      if (got) setStaged(got);
    } finally {
      setInspecting(false);
    }
  };

  const approveInstall = async () => {
    if (!staged) return;
    const list = await actions.install.run(staged.token);
    if (!list) return;
    toast.success(t("plugins:install.done", { name: staged.manifest.name }));
    setStaged(undefined);
  };

  const showUpdateBtn = Boolean(installed && (view.busy || (view.hasUpdate && !view.review)));
  const updateOneLabel = t("plugins:upgrade.updateOne", { name });

  return (
    <div
      data-market-card={entry.id}
      className={cn(
        "flex flex-col gap-3 rounded-2xl bg-card/75 p-4 shadow-[inset_0_0_0_1px_var(--border)]",
        view.review
          ? "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_42%,transparent)]"
          : view.hasUpdate
            ? "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_36%,transparent)]"
            : null,
      )}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_22%,transparent)]">
          <Icon className="size-5" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <b className="text-title font-semibold text-foreground">{name}</b>
            <span className="font-mono text-caption text-muted-foreground">@{entry.author}</span>
            {installed ? (
              <Tip
                label={t("plugins:upgrade.versionTitle", {
                  version: installed.manifest.version,
                  commit: view.shortCommit,
                })}
              >
                <span
                  data-market-version={installed.manifest.version}
                  data-market-commit={view.shortCommit}
                  className="inline-flex h-5 items-center gap-1 rounded-full bg-secondary/90 px-2 font-mono text-caption leading-none text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)] tabular-nums"
                >
                  <Check className="size-3 shrink-0 text-ok" aria-hidden />
                  <span>v{installed.manifest.version}</span>
                  <span aria-hidden className="text-muted-foreground/45">
                    ·
                  </span>
                  <span className="text-muted-foreground">{view.shortCommit}</span>
                </span>
              </Tip>
            ) : null}
            <UpdateStatusBadge view={view} />
          </div>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">{summary}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {entry.tags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-secondary px-2 py-0.5 font-mono text-2xs text-muted-foreground"
              >
                {tag}
              </span>
            ))}
            <Tip label={t("plugins:market.openRepo", { name })}>
              <a
                href={entry.repo}
                target="_blank"
                rel="noreferrer"
                className="ml-auto inline-flex items-center gap-1 font-mono text-caption text-muted-foreground underline-offset-4 transition-colors duration-(--dur-1) hover:text-foreground hover:underline"
              >
                <span>GitHub</span>
                <ExternalLink className="size-3" />
              </a>
            </Tip>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {installed ? (
            <>
              {showUpdateBtn ? (
                <Tip label={updateOneLabel}>
                  <Button
                    variant="default"
                    size="sm"
                    data-market-update={entry.id}
                    disabled={view.busy}
                    aria-label={updateOneLabel}
                    aria-busy={view.busy || undefined}
                    onClick={onUpdate}
                    className="dm-touch-target h-7 gap-1.5 rounded-md px-2.5 text-xs"
                  >
                    {view.busy ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <ArrowUpCircle className="size-3.5" />
                    )}
                    <span>{t("plugins:upgrade.updateShort")}</span>
                  </Button>
                </Tip>
              ) : null}
              <Tip label={t("plugins:installed.open", { name })}>
                <Button
                  variant="secondary"
                  size="icon-sm"
                  aria-label={t("plugins:installed.open", { name })}
                  onClick={onOpenInstalled}
                  className="dm-touch-target rounded-md"
                >
                  <ArrowRight className="size-4" />
                </Button>
              </Tip>
            </>
          ) : (
            <Tip label={t("plugins:market.install", { name })}>
              <Button
                variant="default"
                size="sm"
                disabled={inspecting}
                aria-label={t("plugins:market.install", { name })}
                aria-busy={inspecting || undefined}
                onClick={() => void startInstall()}
                className="dm-touch-target h-7 gap-1.5 rounded-md px-2.5 text-xs"
              >
                {inspecting ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                <span>{t("plugins:market.installShort")}</span>
              </Button>
            </Tip>
          )}
        </div>
      </div>

      {view.checkError ? (
        <CheckErrorStrip pluginId={entry.id} error={view.checkError} checking={checkingUpdates} onRecheck={onRecheck} />
      ) : null}

      {view.updateError ? (
        <UpdateErrorStrip pluginId={entry.id} error={view.updateError} onDismiss={onDismissError} />
      ) : null}

      {view.review ? (
        <StagedCard staged={view.review} pending={view.busy} onApprove={onApproveUpdate} onDecline={onDismissUpdate} />
      ) : staged ? (
        <StagedCard
          staged={staged}
          pending={actions.install.pending}
          onApprove={() => void approveInstall()}
          onDecline={() => setStaged(undefined)}
        />
      ) : null}
    </div>
  );
}

function PluginMarketPanel({ env }: { env: SettingsEnv }) {
  const { t, locale } = useT();
  const { plugins } = usePlugins();
  const updates = usePluginUpdates();
  const [feedback, setFeedback] = useState<ReadonlyMap<string, CardFeedback>>(() => new Map());

  const installedById = useMemo(() => new Map(plugins.map((p) => [p.manifest.id, p])), [plugins]);
  const summary = useMemo(
    () => summarizeMarketUpdates(MARKET_ENTRIES, plugins, updates.checks, updates.busy, updates.reviews),
    [plugins, updates.checks, updates.busy, updates.reviews],
  );

  const clearFeedback = (ids: readonly string[]) => {
    setFeedback((prev) => {
      const next = new Map(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  };

  const runUpdateOne = async (entry: MarketEntry) => {
    clearFeedback([entry.id]);
    const outcomes = await updates.update([entry.id]);
    if (outcomes.length === 0) return;
    setFeedback((prev) => applyUpdateOutcomes(prev, outcomes, t));
    const first = outcomes[0];
    if (first) notifySingleOutcome(first, pickMarketText(entry.name, locale), t);
  };

  const runUpdateAll = async () => {
    const targets = summary.actionableIds;
    if (targets.length === 0) return;
    clearFeedback(targets);
    const outcomes = await updates.update(targets);
    if (outcomes.length === 0) return;
    setFeedback((prev) => applyUpdateOutcomes(prev, outcomes, t));
    notifyBatchOutcomes(outcomes, t);
  };

  const runApprove = async (entry: MarketEntry) => {
    clearFeedback([entry.id]);
    const outcome = await updates.approve(entry.id);
    setFeedback((prev) => applyUpdateOutcomes(prev, [outcome], t));
    notifySingleOutcome(outcome, pickMarketText(entry.name, locale), t);
  };

  if (MARKET_ENTRIES.length === 0) {
    return <p className="m-0 py-8 text-center text-xs text-muted-foreground">{t("plugins:market.empty")}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      <MarketHeader
        summary={summary}
        checking={updates.checking}
        onUpdateAll={() => void runUpdateAll()}
        onRecheck={updates.recheck}
      />
      {MARKET_ENTRIES.map((entry) => {
        const installed = installedById.get(entry.id);
        const view = resolvePluginUpdateView({
          installed,
          check: updates.checks.get(entry.id),
          busy: updates.busy.has(entry.id),
          review: updates.reviews.get(entry.id),
          feedback: feedback.get(entry.id),
        });
        return (
          <MarketCard
            key={entry.id}
            entry={entry}
            installed={installed}
            view={view}
            checkingUpdates={updates.checking}
            onOpenInstalled={() => env.openTab?.(pluginSectionId(entry.id))}
            onUpdate={() => void runUpdateOne(entry)}
            onApproveUpdate={() => void runApprove(entry)}
            onDismissUpdate={() => updates.dismiss(entry.id)}
            onDismissError={() => clearFeedback([entry.id])}
            onRecheck={updates.recheck}
          />
        );
      })}
    </div>
  );
}

export const PLUGIN_MARKET_SECTION: SettingsSection = {
  id: MARKET_TAB,
  title: "plugins:market.section",
  subtitle: "plugins:market.note",
  icon: <Store />,
  badge:
    MARKET_ENTRIES.length > 0 ? (
      <span className="ml-auto rounded-full bg-secondary px-1.5 py-0.5 font-mono text-2xs leading-none text-muted-foreground tabular-nums">
        {MARKET_ENTRIES.length}
      </span>
    ) : undefined,
  items: [
    {
      id: "plugin.market",
      name: "plugins:market.section",
      note: "plugins:market.note",
      bare: true,
      control: (env) => <PluginMarketPanel env={env} />,
    },
  ],
};
