import { ArrowUpCircle, Check, CloudOff, LoaderCircle, RefreshCw, ShieldAlert, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type Translate, useT } from "../../i18n/use-t.ts";
import type { UpdateOutcome } from "../../plugins/plugin-updates.ts";
import { Tip } from "../tooltip.tsx";
import {
  type FormattedUpdateError,
  formatUpdateError,
  type PluginUpdateView,
  summarizeBatchOutcomes,
} from "./plugin-update-view.ts";

/**
 * 插件市场、已装列表与插件详情页共用的更新状态徽标、错误条与提示文案（product.md 第 103 条）。
 * 所有颜色只用主题变量（07-color），动作按钮用图标不写字（06-ui §5），动画只动 transform / opacity（08-motion §1）。
 */

export function UpdateStatusBadge({ view }: { view: PluginUpdateView }) {
  const { t } = useT();
  if (view.badge === "none") return null;

  if (view.badge === "updating") {
    return (
      <Badge
        variant="secondary"
        data-plugin-update-status="updating"
        className="gap-1 bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_24%,transparent)]"
      >
        <LoaderCircle className="size-3 animate-spin" aria-hidden />
        <span>{t("plugins:upgrade.updating")}</span>
      </Badge>
    );
  }

  if (view.badge === "review") {
    return (
      <Badge
        variant="secondary"
        data-plugin-update-status="review"
        className="gap-1 bg-warn/14 text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_30%,transparent)]"
      >
        <ShieldAlert className="size-3" aria-hidden />
        <span>{t("plugins:upgrade.needsApproval")}</span>
      </Badge>
    );
  }

  if (view.badge === "update-available") {
    const title =
      view.shortCommit && view.latestShortCommit
        ? t("plugins:upgrade.commits", { from: view.shortCommit, to: view.latestShortCommit })
        : undefined;
    return (
      <Tip label={title}>
        <Badge
          variant="secondary"
          data-plugin-update-status="update-available"
          className="gap-1 bg-primary/14 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_28%,transparent)]"
        >
          <ArrowUpCircle className="size-3" aria-hidden />
          <span>{t("plugins:upgrade.hasUpdate")}</span>
        </Badge>
      </Tip>
    );
  }

  if (view.badge === "updated") {
    return (
      <Badge
        variant="secondary"
        data-plugin-update-status="updated"
        className="gap-1 bg-ok/14 text-ok shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok)_26%,transparent)]"
      >
        <Check className="size-3" aria-hidden />
        <span>{t("plugins:upgrade.updated")}</span>
      </Badge>
    );
  }

  return (
    <Badge variant="secondary" data-plugin-update-status="latest" className="gap-1 text-muted-foreground">
      <Check className="size-3" aria-hidden />
      <span>{t("plugins:upgrade.upToDate")}</span>
    </Badge>
  );
}

/** 查更新失败（断网、仓库没了）：安静标一下，悬停看原始原因，点右侧重查 */
export function CheckErrorStrip(props: { pluginId: string; error: string; checking: boolean; onRecheck(): void }) {
  const { t } = useT();
  const recheckLabel = t("plugins:upgrade.recheck");
  return (
    <div
      data-plugin-check-error={props.pluginId}
      className="flex items-center gap-2 rounded-lg bg-secondary/55 px-3 py-1.5 text-caption text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]"
    >
      <CloudOff className="size-3.5 shrink-0 opacity-75" aria-hidden />
      <Tip label={props.error}>
        <span className="min-w-0 flex-1 truncate">{t("plugins:upgrade.checkFailed")}</span>
      </Tip>
      <Tip label={recheckLabel}>
        <Button
          variant="ghost"
          size="icon-xs"
          data-plugin-recheck={props.pluginId}
          disabled={props.checking}
          aria-label={recheckLabel}
          aria-busy={props.checking || undefined}
          onClick={props.onRecheck}
          className="dm-touch-target rounded-sm text-muted-foreground hover:text-foreground"
        >
          <RefreshCw className={cn(props.checking && "animate-spin")} />
        </Button>
      </Tip>
    </div>
  );
}

/** 点击更新失败：清晰列出原因并允许收起，上方更新按钮仍可直接重试 */
export function UpdateErrorStrip(props: { pluginId: string; error: FormattedUpdateError; onDismiss(): void }) {
  const { t } = useT();
  const closeLabel = t("common:close");
  return (
    <div
      data-plugin-update-error={props.pluginId}
      className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_28%,transparent)]"
    >
      <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="leading-snug break-words">{props.error.message}</span>
        {props.error.traceId ? (
          <small className="font-mono text-2xs opacity-80">{t("messages:traceId", { id: props.error.traceId })}</small>
        ) : null}
      </div>
      <Tip label={closeLabel}>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={closeLabel}
          onClick={props.onDismiss}
          className="dm-touch-target rounded-sm text-destructive/80 hover:bg-destructive/15 hover:text-destructive"
        >
          <X />
        </Button>
      </Tip>
    </div>
  );
}

/** 单个插件更新或审批后的轻提示 */
export function notifySingleOutcome(outcome: UpdateOutcome, name: string, t: Translate): void {
  if (outcome.kind === "installed") {
    toast.success(t("plugins:upgrade.done", { name }));
  } else if (outcome.kind === "latest") {
    toast.success(t("plugins:upgrade.latest", { name }));
  } else if (outcome.kind === "review") {
    toast.message(t("plugins:upgrade.reviewPrompt", { name }));
  } else {
    const err = formatUpdateError(outcome.error, t);
    toast.error(err.message, {
      description: err.traceId ? t("messages:traceId", { id: err.traceId }) : undefined,
    });
  }
}

/** 一键全部更新结束后的汇总提示 */
export function notifyBatchOutcomes(outcomes: readonly UpdateOutcome[], t: Translate): void {
  if (outcomes.length === 0) return;
  const { installed, latest, review, failed } = summarizeBatchOutcomes(outcomes);
  if (installed > 0 && review > 0) {
    toast.success(t("plugins:upgrade.batchDoneAndReview", { installed, review }));
  } else if (installed > 0) {
    toast.success(t("plugins:upgrade.batchDone", { count: installed }));
  } else if (review > 0) {
    toast.message(t("plugins:upgrade.batchReview", { count: review }));
  } else if (latest > 0 && failed === 0) {
    toast.success(t("plugins:upgrade.allLatest", { count: latest }));
  }
  if (failed > 0) {
    toast.error(t("plugins:upgrade.batchFailed", { count: failed }));
  }
}
