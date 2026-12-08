import { Eraser, FolderOpen, LoaderCircle, RefreshCw, RotateCw, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { PluginInfo, StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";
import { usePluginActions } from "../../hooks/use-plugins.ts";
import { formatBytes, useStorage } from "../../hooks/use-storage.ts";
import { useT } from "../../i18n/use-t.ts";
import { isErrored } from "../../plugins/plugin-panels.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { StagedCard, shortCommit } from "./plugin-staged.tsx";
import { STATUS_DOT, statusText } from "./plugin-status.ts";

/** 卸载前问一句：默认连它存的设置和数据一起删（product.md 待定第 14 条，Claude 的倾向） */
function RemoveConfirm(props: { name: string; pending: boolean; onCancel(): void; onRemove(keepData: boolean): void }) {
  const { t } = useT();
  const [keepData, setKeepData] = useState(false);
  const cancel = t("plugins:remove.cancel");
  const confirm = t("plugins:remove.confirm");
  return (
    <div className="flex animate-[dm-pop-in_var(--dur-3)_var(--ease-pop)_backwards] items-center gap-3 rounded-lg bg-destructive/8 px-3 py-2.5 motion-reduce:animate-none">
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
      <Button variant="secondary" size="icon" title={cancel} aria-label={cancel} onClick={props.onCancel}>
        <X />
      </Button>
      <Button
        variant="destructive"
        size="icon"
        title={confirm}
        aria-label={confirm}
        disabled={props.pending}
        onClick={() => props.onRemove(keepData)}
      >
        <Trash2 />
      </Button>
    </div>
  );
}

/**
 * 单个插件子菜单顶部的状态与操作卡：状态、版本、提交号、来源，右边检查更新、卸载、开关（都是图标按钮，06-ui §5）。
 * 更新先拉下来检查，给主人看多要了哪些权限，点头了才换上；卸载先问一句。
 */
export function PluginCard({ plugin }: { plugin: PluginInfo }) {
  const { t } = useT();
  const actions = usePluginActions();
  const storage = useStorage();
  const id = plugin.manifest.id;
  const name = t(pluginTextKey.name(id));
  const [staged, setStaged] = useState<StagedPlugin | undefined>(undefined);
  const [removing, setRemoving] = useState(false);
  const upgradeLabel = t("plugins:upgrade.check");
  const restartLabel = t("plugins:error.restart");
  const removeLabel = t("plugins:remove.button");
  const canRestart = isErrored(plugin) && Boolean(plugin.manifest.main);
  const openStateLabel = t("plugins:storage.openConfig", { name });
  const clearCacheLabel = t("plugins:storage.clearCache", { name });
  const cacheBytes = storage.summary?.pluginsCache.find((p) => p.id === id)?.bytes ?? 0;

  const checkUpgrade = async () => {
    setRemoving(false);
    const got = await actions.upgrade.run(id);
    if (!got) return;
    if (got.commit === plugin.commit) {
      toast.success(t("plugins:upgrade.latest", { name }));
      return;
    }
    setStaged(got);
  };

  const approve = async () => {
    if (!staged) return;
    const list = await actions.install.run(staged.token);
    if (!list) return;
    toast.success(t("plugins:upgrade.done", { name }));
    setStaged(undefined);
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
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <i aria-hidden className={cn("size-2 shrink-0 rounded-full", STATUS_DOT[plugin.status])} />
            <span className={cn("truncate font-medium", plugin.status === "error" && "text-destructive")}>
              {statusText(plugin, t)}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-muted-foreground">
            <span className="shrink-0 rounded bg-background/70 px-1.5 py-0.5 text-foreground/85">
              v{plugin.manifest.version}
            </span>
            <span className="shrink-0" title={plugin.commit}>
              {shortCommit(plugin.commit)}
            </span>
            <span className="truncate" title={plugin.source}>
              {plugin.source}
              {plugin.ref ? `@${plugin.ref}` : ""}
            </span>
          </span>
        </div>
        {canRestart ? (
          <Button
            variant="secondary"
            size="icon-sm"
            title={restartLabel}
            aria-label={restartLabel}
            disabled={actions.restart.pending}
            onClick={() => void actions.restart.run(id)}
          >
            {actions.restart.pending ? (
              <LoaderCircle className="animate-spin motion-reduce:animate-none" />
            ) : (
              <RotateCw />
            )}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          data-plugin-check-upgrade=""
          title={upgradeLabel}
          aria-label={upgradeLabel}
          disabled={actions.upgrade.pending}
          onClick={() => void checkUpgrade()}
        >
          {actions.upgrade.pending ? (
            <LoaderCircle className="animate-spin motion-reduce:animate-none" />
          ) : (
            <RefreshCw />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="text-muted-foreground hover:text-destructive"
          title={removeLabel}
          aria-label={removeLabel}
          aria-expanded={removing}
          onClick={() => {
            setStaged(undefined);
            setRemoving((r) => !r);
          }}
        >
          <Trash2 />
        </Button>
        <Switch
          aria-label={t(plugin.enabled ? "plugins:enable.off" : "plugins:enable.on", { name })}
          checked={plugin.enabled}
          disabled={actions.enable.pending}
          onCheckedChange={(on) => void actions.enable.run(id, on)}
        />
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
        <span className="truncate font-mono tabular-nums">
          {t("plugins:storage.cacheSummary", { size: formatBytes(cacheBytes) })}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            title={openStateLabel}
            aria-label={openStateLabel}
            disabled={storage.open.pending}
            onClick={() => void storage.open.run({ target: "pluginState", pluginId: id })}
          >
            <FolderOpen />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            title={clearCacheLabel}
            aria-label={clearCacheLabel}
            disabled={storage.clear.pending || cacheBytes === 0}
            onClick={() => void clearCache()}
          >
            <Eraser />
          </Button>
        </div>
      </div>
      {removing ? (
        <RemoveConfirm
          name={name}
          pending={actions.remove.pending}
          onCancel={() => setRemoving(false)}
          onRemove={(keepData) => void remove(keepData)}
        />
      ) : null}
      {staged ? (
        <StagedCard
          staged={staged}
          pending={actions.install.pending}
          onApprove={() => void approve()}
          onDecline={() => setStaged(undefined)}
        />
      ) : null}
    </div>
  );
}
