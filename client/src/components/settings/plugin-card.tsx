import { LoaderCircle, RefreshCw, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { PluginInfo, StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";
import { usePluginActions } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { StagedCard, shortCommit } from "./plugin-staged.tsx";
import { statusText } from "./plugin-status.ts";

const STATUS_DOT: Record<PluginInfo["status"], string> = {
  running: "bg-ok",
  idle: "bg-ok",
  disabled: "bg-muted-foreground/50",
  error: "bg-destructive",
  incompatible: "bg-warn",
};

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
 * 设置里一个已装的插件：版本、来源、提交号、状态，右边开关、更新、卸载（都是图标按钮，06-ui §5）。
 * 更新先拉下来检查，给主人看多要了哪些权限，点头了才换上；卸载先问一句。
 */
export function PluginCard({ plugin }: { plugin: PluginInfo }) {
  const { t } = useT();
  const actions = usePluginActions();
  const id = plugin.manifest.id;
  const name = t(pluginTextKey.name(id));
  const [staged, setStaged] = useState<StagedPlugin | undefined>(undefined);
  const [removing, setRemoving] = useState(false);
  const upgradeLabel = t("plugins:upgrade.check");
  const removeLabel = t("plugins:remove.button");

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

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[plugin.status])} />
            <span className={cn("truncate", plugin.status === "error" && "text-destructive")}>
              {statusText(plugin, t)}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-muted-foreground">
            <span className="shrink-0">v{plugin.manifest.version}</span>
            <span className="shrink-0" title={plugin.commit}>
              {shortCommit(plugin.commit)}
            </span>
            <span className="truncate" title={plugin.source}>
              {plugin.source}
              {plugin.ref ? `@${plugin.ref}` : ""}
            </span>
          </span>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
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
