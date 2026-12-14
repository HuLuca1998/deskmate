import { Check, Pencil, Plus, Server, Terminal, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CodexProvider } from "../../../../../server/src/contract/codex.ts";
import { useCodex } from "../../../hooks/use-codex.ts";
import { useT } from "../../../i18n/use-t.ts";
import { ConfirmDialog } from "../../shell/project-menu-dialogs.tsx";
import { Tip } from "../../tooltip.tsx";
import { ProviderDialog } from "./codex-provider-dialog.tsx";
import { canDeleteProvider, isLocked } from "./codex-view.ts";

/**
 * Codex 服务商列表（product.md 第 92 条）：
 * 展示每个 [model_providers.<id>] 的名称、地址、协议、WebSockets 与命令鉴权标记；
 * 支持一键切换、新增、编辑与安全删除（正在使用的服务商禁用删除）。
 */

export function CodexProvidersCard() {
  const { t } = useT();
  const { codex, save } = useCodex();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CodexProvider | undefined>(undefined);
  const [removing, setRemoving] = useState<CodexProvider | undefined>(undefined);

  if (!codex) {
    return <div className="h-[140px] rounded-xl bg-secondary/25" />;
  }

  const unreadable = codex.config === "unreadable";
  const providerLocked = unreadable || isLocked(codex, "modelProvider");
  const existingIds = codex.providers.map((p) => p.id);

  const openAdd = () => {
    setEditing(undefined);
    setDialogOpen(true);
  };

  const openEdit = (provider: CodexProvider) => {
    setEditing(provider);
    setDialogOpen(true);
  };

  const switchTo = async (provider: CodexProvider) => {
    const ok = await save.run({ modelProvider: provider.id });
    if (ok) {
      toast.success(t("settings:codex.providers.switched", { name: provider.name ?? provider.id }));
    }
  };

  const confirmRemove = async () => {
    if (!removing) return;
    const target = removing;
    const ok = await save.run({ removeProviders: [target.id] });
    if (ok) {
      setRemoving(undefined);
      toast.success(t("settings:codex.providers.deleted", { name: target.name ?? target.id }));
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-hidden rounded-xl bg-group shadow-[inset_0_0_0_1px_var(--group-ring)]">
        <div className="flex items-center justify-between gap-3 border-b border-border/60 bg-secondary/25 px-4 py-2">
          <span className="text-xs font-medium text-muted-foreground tabular-nums">
            {t("settings:codex.providers.count", { count: codex.providers.length })}
          </span>
          <Tip label={t("settings:codex.providers.add")}>
            <Button
              size="icon-xs"
              variant="secondary"
              aria-label={t("settings:codex.providers.add")}
              disabled={unreadable}
              onClick={openAdd}
              className="dm-touch-target rounded-sm"
            >
              <Plus />
            </Button>
          </Tip>
        </div>

        {codex.providers.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-muted-foreground">
            {t("settings:codex.providers.empty")}
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-border/60 p-0">
            {codex.providers.map((p) => {
              const active = codex.modelProvider === p.id;
              const deletable = canDeleteProvider(codex, p.id);
              const displayName = p.name ?? p.id;
              const deleteLabel = deletable
                ? t("settings:codex.providers.delete")
                : t("settings:codex.providers.deleteInUse");

              return (
                <li
                  key={p.id}
                  className={cn(
                    "flex items-center gap-3 px-4 py-3 transition-colors duration-(--dur-1)",
                    active && "bg-primary/[0.04]",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-8 shrink-0 place-items-center rounded-lg",
                      active
                        ? "bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_24%,transparent)]"
                        : "bg-secondary/65 text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]",
                    )}
                  >
                    <Server className="size-4" aria-hidden />
                  </span>

                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                      <b className="truncate text-body font-semibold text-foreground">{displayName}</b>
                      {p.name && p.name !== p.id ? (
                        <code className="shrink-0 font-mono text-caption leading-none text-muted-foreground">
                          {p.id}
                        </code>
                      ) : null}
                      {active ? (
                        <span className="shrink-0 rounded-full bg-primary/14 px-2 py-0.5 text-2xs leading-none font-medium text-primary">
                          {t("settings:codex.providers.inUse")}
                        </span>
                      ) : null}
                      {p.wireApi ? (
                        <span className="shrink-0 rounded-full bg-secondary/85 px-1.5 py-0.5 font-mono text-2xs leading-none text-muted-foreground">
                          {p.wireApi}
                        </span>
                      ) : null}
                      {p.supportsWebsockets !== undefined ? (
                        <span className="shrink-0 rounded-full bg-secondary/75 px-1.5 py-0.5 text-2xs leading-none text-muted-foreground">
                          {t(p.supportsWebsockets ? "settings:codex.providers.wsOn" : "settings:codex.providers.wsOff")}
                        </span>
                      ) : null}
                      {p.authCommand ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warn/12 px-1.5 py-0.5 text-2xs leading-none font-medium text-warn">
                          <Terminal className="size-2.5" aria-hidden />
                          <span>{t("settings:codex.providers.authCommandBadge")}</span>
                        </span>
                      ) : null}
                    </div>
                    <Tip label={p.baseUrl}>
                      <span
                        className={cn(
                          "truncate text-xs leading-snug text-muted-foreground",
                          p.baseUrl && "font-mono text-caption select-text",
                        )}
                      >
                        {p.baseUrl ?? t("settings:codex.providers.noBaseUrl")}
                      </span>
                    </Tip>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {!active ? (
                      <Tip label={t("settings:codex.providers.use")}>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          aria-label={t("settings:codex.providers.use")}
                          disabled={providerLocked || save.pending}
                          onClick={() => void switchTo(p)}
                          className="dm-touch-target rounded-sm text-muted-foreground hover:bg-primary-soft hover:text-primary-text"
                        >
                          <Check />
                        </Button>
                      </Tip>
                    ) : null}
                    <Tip label={t("settings:codex.providers.edit")}>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t("settings:codex.providers.edit")}
                        disabled={unreadable}
                        onClick={() => openEdit(p)}
                        className="dm-touch-target rounded-sm text-muted-foreground hover:text-foreground"
                      >
                        <Pencil />
                      </Button>
                    </Tip>
                    <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
                    <Tip label={deleteLabel}>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={deleteLabel}
                        disabled={!deletable || save.pending}
                        onClick={() => setRemoving(p)}
                        className="dm-touch-target rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                      >
                        <Trash2 />
                      </Button>
                    </Tip>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ProviderDialog
        open={dialogOpen}
        editing={editing}
        existingIds={existingIds}
        onClose={() => setDialogOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(removing)}
        pending={save.pending}
        onClose={() => setRemoving(undefined)}
        title={t("settings:codex.providers.deleteTitle", { name: removing?.name ?? removing?.id ?? "" })}
        note={t("settings:codex.providers.deleteNote")}
        confirm={t("settings:codex.providers.delete")}
        onConfirm={() => void confirmRemove()}
      />
    </div>
  );
}
