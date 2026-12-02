import { ChevronRight, LoaderCircle, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { PluginInfo, StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";
import { upgradePlugin } from "../../api/plugins.ts";
import { usePluginActions } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { pluginIcon } from "../../plugins/plugin-icons.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { StagedCard, shortCommit } from "./plugin-staged.tsx";
import { STATUS_DOT, statusText } from "./plugin-status.ts";

/**
 * 「插件」总览页的已安装插件列表（product.md 第 69 条）：
 * 集中展示全部已装插件、一键检查全部更新、逐个检查与确认更新、快速开关，
 * 点进任意插件跳到该插件自己的子菜单。
 */
export function PluginList(props: { plugins: readonly PluginInfo[]; onOpen(id: string): void }) {
  const { t } = useT();
  const actions = usePluginActions();
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const [checkingAll, setCheckingAll] = useState(false);
  const [staged, setStaged] = useState<Record<string, StagedPlugin>>({});

  const checkOne = async (plugin: PluginInfo, quiet = false): Promise<boolean> => {
    const id = plugin.manifest.id;
    const name = t(pluginTextKey.name(id));
    setChecking((prev) => new Set(prev).add(id));
    try {
      const got = await upgradePlugin(id);
      if (got.commit === plugin.commit) {
        setStaged((prev) => {
          if (!(id in prev)) return prev;
          const next = { ...prev };
          delete next[id];
          return next;
        });
        if (!quiet) toast.success(t("plugins:upgrade.latest", { name }));
        return false;
      }
      setStaged((prev) => ({ ...prev, [id]: got }));
      return true;
    } catch {
      if (!quiet) void actions.upgrade.run(id);
      return false;
    } finally {
      setChecking((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const checkAll = async () => {
    if (checkingAll || props.plugins.length === 0) return;
    setCheckingAll(true);
    let found = 0;
    try {
      for (const plugin of props.plugins) {
        if (await checkOne(plugin, true)) found++;
      }
      toast.success(
        found > 0
          ? t("plugins:upgrade.found", { count: found })
          : t("plugins:upgrade.allLatest", { count: props.plugins.length }),
      );
    } finally {
      setCheckingAll(false);
    }
  };

  const approve = async (id: string) => {
    const item = staged[id];
    if (!item) return;
    const list = await actions.install.run(item.token);
    if (!list) return;
    toast.success(t("plugins:upgrade.done", { name: t(pluginTextKey.name(id)) }));
    setStaged((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const dismiss = (id: string) => {
    setStaged((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };

  const checkAllLabel = t("plugins:upgrade.checkAll");

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <b className="text-[13px] font-medium text-foreground">{t("plugins:installed.group")}</b>
            <span className="rounded-full bg-secondary px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground tabular-nums">
              {props.plugins.length}
            </span>
          </div>
          <small className="text-xs leading-[1.45] text-muted-foreground">{t("plugins:installed.note")}</small>
        </div>
        <Button
          variant="secondary"
          size="icon-sm"
          title={checkAllLabel}
          aria-label={checkAllLabel}
          disabled={checkingAll}
          onClick={() => void checkAll()}
        >
          {checkingAll ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <RefreshCw />}
        </Button>
      </div>

      <div className="flex flex-col divide-y divide-border overflow-hidden rounded-lg bg-secondary/35 shadow-[inset_0_0_0_1px_var(--border)]">
        {props.plugins.map((plugin) => {
          const m = plugin.manifest;
          const id = m.id;
          const name = t(pluginTextKey.name(id));
          const Icon = pluginIcon(m.menu[0]?.icon ?? "puzzle");
          const busy = checking.has(id);
          const pendingUpdate = staged[id];
          const openLabel = t("plugins:installed.open", { name });
          const checkLabel = t("plugins:upgrade.check");
          return (
            <div key={id} className="flex flex-col gap-2.5 px-3.5 py-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => props.onOpen(id)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-md bg-background/80 text-foreground shadow-[inset_0_0_0_1px_var(--border)] [&_svg]:size-4">
                    <Icon />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <b className="truncate text-[13px] font-medium text-foreground">{name}</b>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">v{m.version}</span>
                      <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground/75 sm:inline">
                        {shortCommit(plugin.commit)}
                      </span>
                      {pendingUpdate ? (
                        <span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                          {t("plugins:upgrade.available")}
                        </span>
                      ) : null}
                    </span>
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[plugin.status])} />
                      <span className={cn("shrink-0", plugin.status === "error" && "text-destructive")}>
                        {statusText(plugin, t)}
                      </span>
                      <span aria-hidden className="text-muted-foreground/40">
                        ·
                      </span>
                      <span className="truncate">{t(pluginTextKey.description(id))}</span>
                    </span>
                  </span>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={checkLabel}
                    aria-label={checkLabel}
                    disabled={busy || checkingAll}
                    onClick={() => void checkOne(plugin)}
                  >
                    {busy ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <RefreshCw />}
                  </Button>
                  <Switch
                    aria-label={t(plugin.enabled ? "plugins:enable.off" : "plugins:enable.on", { name })}
                    checked={plugin.enabled}
                    disabled={actions.enable.pending}
                    onCheckedChange={(on) => void actions.enable.run(id, on)}
                  />
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground hover:text-foreground"
                    title={openLabel}
                    aria-label={openLabel}
                    onClick={() => props.onOpen(id)}
                  >
                    <ChevronRight />
                  </Button>
                </div>
              </div>
              {pendingUpdate ? (
                <StagedCard
                  staged={pendingUpdate}
                  pending={actions.install.pending}
                  onApprove={() => void approve(id)}
                  onDecline={() => dismiss(id)}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
