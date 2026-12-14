import { ArrowUpCircle, Eraser, FolderOpen, LoaderCircle, RefreshCw, RotateCw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { usePluginUpdates } from "../../hooks/use-plugin-updates.ts";
import { usePluginActions } from "../../hooks/use-plugins.ts";
import { formatBytes, useStorage } from "../../hooks/use-storage.ts";
import { useT } from "../../i18n/use-t.ts";
import { isDesktop } from "../../lib/platform.ts";
import { isErrored } from "../../plugins/plugin-panels.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { Collapse } from "../collapse.tsx";
import { Tip } from "../tooltip.tsx";
import { StagedCard, shortCommit } from "./plugin-staged.tsx";
import { STATUS_DOT, statusText } from "./plugin-status.ts";
import {
  CheckErrorStrip,
  notifySingleOutcome,
  UpdateErrorStrip,
  UpdateStatusBadge,
} from "./plugin-update-feedback.tsx";
import { applyUpdateOutcomes, type CardFeedback, resolvePluginUpdateView } from "./plugin-update-view.ts";

/** 卸载前问一句：默认连它存的设置和数据一起删（product.md 待定第 14 条，Claude 的倾向） */
function RemoveConfirm(props: { name: string; pending: boolean; onCancel(): void; onRemove(keepData: boolean): void }) {
  const { t } = useT();
  const [keepData, setKeepData] = useState(false);
  const cancel = t("plugins:remove.cancel");
  const confirm = t("plugins:remove.confirm");
  // 出来时焦点放到「取消」上，Esc 只收起这一问、不连设置一起关（找茬：外壳 #3）
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => cancelRef.current?.focus({ preventScroll: true }), []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: 只接住里面冒上来的 Esc
    <div
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        e.preventDefault();
        props.onCancel();
      }}
      className="flex flex-wrap items-center gap-3 rounded-lg bg-destructive/8 px-3 py-2.5"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <b className="text-xs font-semibold">{t("plugins:remove.ask", { name: props.name })}</b>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch
            size="sm"
            checked={keepData}
            onCheckedChange={setKeepData}
            aria-label={t("plugins:remove.keepData")}
          />
          {t("plugins:remove.keepData")}
        </span>
      </div>
      {/* 让主人拍板后果的按钮写字（06-ui §5） */}
      <div className="ml-auto flex gap-2">
        <Button
          ref={cancelRef}
          variant="secondary"
          size="sm"
          onClick={props.onCancel}
          className="dm-touch-target rounded-lg"
        >
          {cancel}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={props.pending}
          onClick={() => props.onRemove(keepData)}
          className="dm-touch-target rounded-lg"
        >
          <Trash2 />
          {confirm}
        </Button>
      </div>
    </div>
  );
}

/**
 * 单个插件子菜单顶部的状态与操作卡：状态、版本、提交号、来源，右边检查/一键更新、卸载、开关（图标按钮，06-ui §5）。
 * 与插件市场共用 usePluginUpdates：没多要权限的新版直接装，多要权限的展开审批卡等主人点头（product.md 第 103 条）。
 */
export function PluginCard({ plugin }: { plugin: PluginInfo }) {
  const { t } = useT();
  const actions = usePluginActions();
  const updates = usePluginUpdates();
  const storage = useStorage();
  const id = plugin.manifest.id;
  const name = t(pluginTextKey.name(id));
  const [feedback, setFeedback] = useState<ReadonlyMap<string, CardFeedback>>(() => new Map());
  const [removing, setRemoving] = useState(false);

  const view = resolvePluginUpdateView({
    installed: plugin,
    check: updates.checks.get(id),
    busy: updates.busy.has(id),
    review: updates.reviews.get(id),
    feedback: feedback.get(id),
  });

  const upgradeLabel = view.hasUpdate ? t("plugins:upgrade.updateOne", { name }) : t("plugins:upgrade.check");
  const restartLabel = t("plugins:error.restart");
  const removeLabel = t("plugins:remove.button");
  const canRestart = isErrored(plugin) && Boolean(plugin.manifest.main);
  const openStateLabel = t("plugins:storage.openConfig", { name });
  const clearCacheLabel = t("plugins:storage.clearCache", { name });
  const cacheBytes = storage.summary?.pluginsCache.find((p) => p.id === id)?.bytes ?? 0;

  const clearFeedback = () => {
    setFeedback((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  };

  const runUpgrade = async () => {
    setRemoving(false);
    clearFeedback();
    const outcomes = await updates.update([id]);
    const first = outcomes[0];
    if (!first) return;
    setFeedback((prev) => applyUpdateOutcomes(prev, outcomes, t));
    notifySingleOutcome(first, name, t);
  };

  const approve = async () => {
    clearFeedback();
    const outcome = await updates.approve(id);
    setFeedback((prev) => applyUpdateOutcomes(prev, [outcome], t));
    notifySingleOutcome(outcome, name, t);
  };

  const remove = async (keepData: boolean) => {
    const list = await actions.remove.run(id, keepData);
    if (list) toast.success(t("plugins:remove.done", { name }));
  };

  const clearCache = async () => {
    const next = await storage.clear.run({ scope: "plugin", pluginId: id });
    if (next) toast.success(t("plugins:storage.cacheCleared", { name }));
  };

  return (
    <div className="flex flex-col gap-3 rounded-lg bg-secondary/45 px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
          <span className="flex min-w-0 flex-wrap items-center gap-1.5 text-muted-foreground">
            <i aria-hidden className={cn("size-2 shrink-0 rounded-full", STATUS_DOT[plugin.status])} />
            <span className={cn("truncate font-medium", plugin.status === "error" && "text-destructive")}>
              {statusText(plugin, t)}
            </span>
            <UpdateStatusBadge view={view} />
          </span>
          <span className="flex min-w-0 items-center gap-2 font-mono text-caption text-muted-foreground">
            <span className="shrink-0 rounded bg-background/70 px-1.5 py-0.5 text-foreground/85">
              v{plugin.manifest.version}
            </span>
            <Tip label={plugin.commit}>
              <span className="shrink-0">{shortCommit(plugin.commit)}</span>
            </Tip>
            <Tip label={plugin.source}>
              <span className="truncate">
                {plugin.source}
                {plugin.ref ? `@${plugin.ref}` : ""}
              </span>
            </Tip>
          </span>
        </div>
        {canRestart ? (
          <Tip label={restartLabel}>
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label={restartLabel}
              aria-busy={actions.restart.pending || undefined}
              disabled={actions.restart.pending}
              onClick={() => void actions.restart.run(id)}
              className="dm-touch-target rounded-md"
            >
              {actions.restart.pending ? <LoaderCircle className="animate-spin" /> : <RotateCw />}
            </Button>
          </Tip>
        ) : null}
        <Tip label={upgradeLabel}>
          <Button
            variant={view.hasUpdate && !view.review ? "default" : "ghost"}
            size="icon-sm"
            data-plugin-check-upgrade=""
            aria-label={upgradeLabel}
            aria-busy={view.busy || undefined}
            disabled={view.busy}
            onClick={() => void runUpgrade()}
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
        <span aria-hidden className="h-4 w-px bg-border" />
        <Tip label={removeLabel}>
          <Button
            variant="ghost"
            size="icon-sm"
            className="dm-touch-target rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
            aria-label={removeLabel}
            aria-expanded={removing}
            onClick={() => {
              updates.dismiss(id);
              setRemoving((r) => !r);
            }}
          >
            <Trash2 />
          </Button>
        </Tip>
        <Switch
          aria-label={t(plugin.enabled ? "plugins:enable.off" : "plugins:enable.on", { name })}
          checked={plugin.enabled}
          disabled={actions.enable.pending}
          onCheckedChange={(on) => void actions.enable.run(id, on)}
        />
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-caption text-muted-foreground">
        <span className="truncate font-mono tabular-nums">
          {t("plugins:storage.cacheSummary", { size: formatBytes(cacheBytes) })}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {isDesktop ? (
            <Tip label={openStateLabel}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={openStateLabel}
                disabled={storage.open.pending}
                onClick={() => void storage.open.run({ target: "pluginState", pluginId: id })}
                className="dm-touch-target rounded-md text-muted-foreground"
              >
                <FolderOpen />
              </Button>
            </Tip>
          ) : null}
          {isDesktop ? <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" /> : null}
          <Tip label={clearCacheLabel}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={clearCacheLabel}
              disabled={storage.clear.pending || cacheBytes === 0}
              onClick={() => void clearCache()}
              className="dm-touch-target rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
            >
              <Eraser />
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
      {view.updateError ? <UpdateErrorStrip pluginId={id} error={view.updateError} onDismiss={clearFeedback} /> : null}
      <Collapse open={removing}>
        <RemoveConfirm
          name={name}
          pending={actions.remove.pending}
          onCancel={() => setRemoving(false)}
          onRemove={(keepData) => void remove(keepData)}
        />
      </Collapse>
      {view.review ? (
        <StagedCard
          staged={view.review}
          pending={view.busy}
          onApprove={() => void approve()}
          onDecline={() => updates.dismiss(id)}
        />
      ) : null}
    </div>
  );
}
