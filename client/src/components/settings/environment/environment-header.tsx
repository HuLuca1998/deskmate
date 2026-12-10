import {
  ArrowUpCircle,
  Clock,
  Download,
  ListChecks,
  LoaderCircle,
  RefreshCw,
  SquareTerminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useEnvironment } from "../../../hooks/use-environment.ts";
import { useT } from "../../../i18n/use-t.ts";
import { Tip } from "../../tooltip.tsx";
import { envStore, useEnvStore } from "./env-store.ts";
import { envSummary, installRequests, selectableMissing, updates, updating } from "./env-view.ts";
import { ConfirmJobsDialog, JobsPanel } from "./environment-jobs.tsx";

/**
 * 「环境」页顶部总览卡（product.md 第 91 条）：
 * 终端 shell 读取状态、上次检查时间、环境健康摘要，以及刷新 / 全部更新 / 装选中项动作按钮；
 * 下方紧接后台任务队列和命令确认对话框。
 */

function formatCheckedAt(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

export function EnvironmentHeader() {
  const { t, locale } = useT();
  const { env, check } = useEnvironment();
  const { selected } = useEnvStore();

  const installs = installRequests(env, selected);
  const ups = updates(env);
  const missingIds = selectableMissing(env);
  const summary = envSummary(env);
  const checking = Boolean(env?.checking || check.pending);
  const shellOk = env?.shell.ok ?? true;

  const refreshLabel = t("settings:env.refresh");
  const updateAllLabel = t("settings:env.updateAll", { count: ups.length });
  const installLabel = t("settings:env.installPicked", { count: installs.length });
  const pickAllLabel = t("settings:env.pickAllMissing");
  const clearLabel = t("settings:env.clearPicked");
  const allMissingPicked = missingIds.length > 0 && missingIds.every((id) => selected.has(id));

  const togglePickAll = () => {
    if (allMissingPicked) {
      envStore.clear();
      return;
    }
    for (const id of missingIds) {
      if (!selected.has(id)) envStore.toggle(id);
    }
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="overflow-hidden rounded-xl bg-card shadow-[inset_0_0_0_1px_var(--border)]">
        <div className="flex items-center gap-3 px-4 py-3">
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-lg shadow-[inset_0_0_0_1px_var(--border)]",
              shellOk
                ? "bg-ok/12 text-ok shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok)_24%,transparent)]"
                : "bg-warn/14 text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_28%,transparent)]",
            )}
          >
            {shellOk ? (
              <SquareTerminal className="size-4" aria-hidden />
            ) : (
              <TriangleAlert className="size-4" aria-hidden />
            )}
          </span>

          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-body font-semibold text-foreground">
                {t(shellOk ? "settings:env.shellOk" : "settings:env.shellFallback")}
              </b>
              {env?.shell.path ? (
                <code className="rounded-md bg-secondary/80 px-1.5 py-0.5 font-mono text-2xs leading-none text-foreground/85 shadow-[inset_0_0_0_1px_var(--border)] select-text">
                  {env.shell.path}
                </code>
              ) : null}
            </div>
            <small className="flex items-center gap-1.5 truncate text-caption text-muted-foreground">
              <Clock className="size-3 shrink-0 opacity-75" aria-hidden />
              <span className="truncate">
                {checking
                  ? t("settings:env.checking")
                  : env?.checkedAt
                    ? t("settings:env.checkedAt", { when: formatCheckedAt(env.checkedAt, locale) })
                    : t("settings:env.notChecked")}
              </span>
            </small>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {missingIds.length > 1 ? (
              <Tip label={pickAllLabel}>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={pickAllLabel}
                  aria-pressed={allMissingPicked}
                  onClick={togglePickAll}
                  className={cn(
                    "dm-touch-target h-7 gap-1.5 rounded-md px-2 text-xs",
                    allMissingPicked
                      ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )}
                >
                  <ListChecks className="size-3.5" />
                  <span>{t("settings:env.pickAllShort")}</span>
                </Button>
              </Tip>
            ) : null}
            {installs.length > 0 ? (
              <Tip label={installLabel}>
                <Button
                  size="sm"
                  aria-label={installLabel}
                  onClick={() => envStore.ask(installs)}
                  className="dm-touch-target h-7 animate-[enter-fade_var(--dur-1)_var(--ease-out-soft)_backwards] gap-1.5 rounded-md px-2.5 text-xs"
                >
                  <Download className="size-3.5" />
                  <span>{t("settings:env.action.install")}</span>
                  <span className="font-mono text-caption tabular-nums">{installs.length}</span>
                </Button>
              </Tip>
            ) : null}
            {ups.length > 0 || updating(env) ? (
              <Tip label={updateAllLabel}>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label={updateAllLabel}
                  aria-busy={updating(env) || undefined}
                  onClick={() => envStore.ask(ups)}
                  disabled={ups.length === 0}
                  className="dm-touch-target h-7 gap-1.5 rounded-md px-2.5 text-xs shadow-[inset_0_0_0_1px_var(--border)]"
                >
                  {updating(env) ? (
                    <LoaderCircle className="size-3.5 animate-spin text-primary" />
                  ) : (
                    <ArrowUpCircle className="size-3.5 text-primary" />
                  )}
                  <span>{t("settings:env.action.update")}</span>
                  <span className="font-mono text-caption font-medium text-foreground tabular-nums">{ups.length}</span>
                </Button>
              </Tip>
            ) : null}
            <Tip label={refreshLabel}>
              <Button
                size="icon-sm"
                variant="secondary"
                aria-label={refreshLabel}
                aria-busy={checking || undefined}
                disabled={checking}
                onClick={() => void check.run()}
                className="dm-touch-target rounded-md"
              >
                <RefreshCw className={cn(checking && "animate-spin")} />
              </Button>
            </Tip>
          </div>
        </div>

        {summary.total > 0 ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border/60 bg-secondary/25 px-4 py-2 text-caption text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <i aria-hidden className="size-1.5 rounded-full bg-ok" />
              <span className="tabular-nums">
                {t("settings:env.summaryInstalled", { installed: summary.installed, total: summary.total })}
              </span>
            </span>

            {summary.updatableCopies > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-primary">
                <i aria-hidden className="size-1.5 rounded-full bg-primary" />
                <span className="font-medium tabular-nums">
                  {t("settings:env.summaryUpdates", { count: summary.updatableCopies })}
                </span>
              </span>
            ) : env?.checkedAt ? (
              <span className="inline-flex items-center gap-1.5">
                <span>{t("settings:env.summaryUpToDate")}</span>
              </span>
            ) : null}

            {summary.missing > 0 ? (
              <span className="inline-flex items-center gap-1.5 text-warn">
                <i aria-hidden className="size-1.5 rounded-full bg-warn" />
                <span className="font-medium tabular-nums">
                  {t("settings:env.summaryMissing", { count: summary.missing })}
                </span>
              </span>
            ) : null}

            {installs.length > 0 ? (
              <span className="ml-auto inline-flex items-center gap-1 text-primary">
                <span className="font-medium tabular-nums">
                  {t("settings:env.summarySelected", { count: installs.length })}
                </span>
                <Tip label={clearLabel}>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={clearLabel}
                    onClick={() => envStore.clear()}
                    className="dm-touch-target rounded-sm text-muted-foreground hover:text-foreground"
                  >
                    <X />
                  </Button>
                </Tip>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <JobsPanel />
      <ConfirmJobsDialog />
    </div>
  );
}
