import { ArrowUpCircle, ChevronRight, LoaderCircle, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { usePluginUpdates } from "../../hooks/use-plugin-updates.ts";
import { usePluginActions } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { pluginIcon } from "../../plugins/plugin-icons.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { Tip } from "../tooltip.tsx";
import { StagedCard, shortCommit } from "./plugin-staged.tsx";
import { STATUS_DOT, statusText } from "./plugin-status.ts";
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
  hasEffectiveUpdate,
  resolvePluginUpdateView,
} from "./plugin-update-view.ts";

/**
 * 「插件」总览页的已安装插件列表（product.md 第 69、103 条）：
 * 与插件市场、插件详情共用同一套 usePluginUpdates 逻辑：查远端提交、一键更新无新增权限的插件、
 * 多要权限的就地展开审批卡。点进任意插件跳到该插件自己的子菜单。
 */
export function PluginList(props: { plugins: readonly PluginInfo[]; onOpen(id: string): void }) {
  const { t } = useT();
  const actions = usePluginActions();
  const updates = usePluginUpdates();
  const [feedback, setFeedback] = useState<ReadonlyMap<string, CardFeedback>>(() => new Map());

  const actionableIds = useMemo(
    () =>
      props.plugins
        .filter((p) => hasEffectiveUpdate(p, updates.checks.get(p.manifest.id)) && !updates.reviews.has(p.manifest.id))
        .map((p) => p.manifest.id),
    [props.plugins, updates.checks, updates.reviews],
  );
  const updatingCount = updates.busy.size;

  const clearFeedback = (ids: readonly string[]) => {
    setFeedback((prev) => {
      const next = new Map(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  };

  const runUpdateOne = async (id: string) => {
    clearFeedback([id]);
    const outcomes = await updates.update([id]);
    const first = outcomes[0];
    if (!first) return;
    setFeedback((prev) => applyUpdateOutcomes(prev, outcomes, t));
    notifySingleOutcome(first, t(pluginTextKey.name(id)), t);
  };

  const runUpdateAll = async () => {
    if (actionableIds.length === 0) return;
    clearFeedback(actionableIds);
    const outcomes = await updates.update(actionableIds);
    if (outcomes.length === 0) return;
    setFeedback((prev) => applyUpdateOutcomes(prev, outcomes, t));
    notifyBatchOutcomes(outcomes, t);
  };

  const approve = async (id: string) => {
    clearFeedback([id]);
    const outcome = await updates.approve(id);
    setFeedback((prev) => applyUpdateOutcomes(prev, [outcome], t));
    notifySingleOutcome(outcome, t(pluginTextKey.name(id)), t);
  };

  const recheckLabel = t("plugins:upgrade.checkAll");
  const updateAllCount = updatingCount > 0 ? updatingCount : actionableIds.length;
  const updateAllLabel = t("plugins:upgrade.updateAll", { count: updateAllCount });

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <b className="text-body font-medium text-foreground">{t("plugins:installed.group")}</b>
            <span className="rounded-full bg-secondary px-1.5 py-0.5 font-mono text-2xs leading-none text-muted-foreground tabular-nums">
              {props.plugins.length}
            </span>
          </div>
          <small className="text-xs leading-[1.45] text-muted-foreground">{t("plugins:installed.note")}</small>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {actionableIds.length > 0 || updatingCount > 0 ? (
            <Tip label={updateAllLabel}>
              <Button
                variant="default"
                size="sm"
                aria-label={updateAllLabel}
                aria-busy={updatingCount > 0 || undefined}
                disabled={updatingCount > 0 || actionableIds.length === 0}
                onClick={() => void runUpdateAll()}
                className="dm-touch-target h-7 gap-1.5 rounded-md px-2.5"
              >
                {updatingCount > 0 ? (
                  <LoaderCircle className="size-3.5 animate-spin" />
                ) : (
                  <ArrowUpCircle className="size-3.5" />
                )}
                <span className="font-mono text-caption font-semibold tabular-nums">{updateAllCount}</span>
              </Button>
            </Tip>
          ) : null}
          <Tip label={recheckLabel}>
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label={recheckLabel}
              aria-busy={updates.checking || undefined}
              disabled={updates.checking || updatingCount > 0}
              onClick={updates.recheck}
              className="dm-touch-target rounded-md"
            >
              <RefreshCw className={cn(updates.checking && "animate-spin")} />
            </Button>
          </Tip>
        </div>
      </div>

      <div className="flex flex-col divide-y divide-border overflow-hidden rounded-lg bg-secondary/35 shadow-[inset_0_0_0_1px_var(--border)]">
        {props.plugins.map((plugin) => {
          const m = plugin.manifest;
          const id = m.id;
          const name = t(pluginTextKey.name(id));
          const Icon = pluginIcon(m.menu[0]?.icon ?? "puzzle");
          const view = resolvePluginUpdateView({
            installed: plugin,
            check: updates.checks.get(id),
            busy: updates.busy.has(id),
            review: updates.reviews.get(id),
            feedback: feedback.get(id),
          });
          const openLabel = t("plugins:installed.open", { name });
          const actionLabel = view.hasUpdate ? t("plugins:upgrade.updateOne", { name }) : t("plugins:upgrade.check");
          return (
            <div key={id} className="flex flex-col gap-2.5 px-3.5 py-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => props.onOpen(id)}
                  className="dm-press-row -m-1.5 flex min-w-0 flex-1 items-center gap-3 rounded-md p-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-md bg-background/80 text-foreground shadow-[inset_0_0_0_1px_var(--border)] [&_svg]:size-4">
                    <Icon />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <b className="truncate text-body font-medium text-foreground">{name}</b>
                      <span className="shrink-0 font-mono text-caption text-muted-foreground">v{m.version}</span>
                      <span className="hidden shrink-0 font-mono text-caption text-muted-foreground/75 sm:inline">
                        {shortCommit(plugin.commit)}
                      </span>
                      <UpdateStatusBadge view={view} />
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[plugin.status])} />
                      <span className={cn("shrink-0", plugin.status === "error" && "text-destructive")}>
                        {statusText(plugin, t)}
                      </span>
                      <span aria-hidden className="text-muted-foreground">
                        ·
                      </span>
                      <span className="truncate">{t(pluginTextKey.description(id))}</span>
                    </span>
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Tip label={actionLabel}>
                    <Button
                      variant={view.hasUpdate && !view.review ? "default" : "ghost"}
                      size="icon-sm"
                      aria-label={actionLabel}
                      aria-busy={view.busy || undefined}
                      disabled={view.busy}
                      onClick={() => void runUpdateOne(id)}
                      className="dm-touch-target rounded-md"
                    >
                      {view.busy ? (
                        <LoaderCircle className="animate-spin" />
                      ) : view.hasUpdate && !view.review ? (
                        <ArrowUpCircle />
                      ) : (
                        <RefreshCw />
                      )}
                    </Button>
                  </Tip>
                  <Switch
                    aria-label={t(plugin.enabled ? "plugins:enable.off" : "plugins:enable.on", { name })}
                    checked={plugin.enabled}
                    disabled={actions.enable.pending}
                    onCheckedChange={(on) => void actions.enable.run(id, on)}
                  />
                  <Tip label={openLabel}>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="dm-touch-target rounded-md text-muted-foreground hover:text-foreground"
                      aria-label={openLabel}
                      onClick={() => props.onOpen(id)}
                    >
                      <ChevronRight />
                    </Button>
                  </Tip>
                </div>
              </div>
              {view.checkError ? (
                <CheckErrorStrip
                  pluginId={id}
                  error={view.checkError}
                  checking={updates.checking}
                  onRecheck={updates.recheck}
                />
              ) : null}
              {view.updateError ? (
                <UpdateErrorStrip pluginId={id} error={view.updateError} onDismiss={() => clearFeedback([id])} />
              ) : null}
              {view.review ? (
                <StagedCard
                  staged={view.review}
                  pending={view.busy}
                  onApprove={() => void approve(id)}
                  onDecline={() => updates.dismiss(id)}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
