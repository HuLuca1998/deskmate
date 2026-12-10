import { FileText, Folder, FolderLock, GitBranch, LoaderCircle, ShieldOff, Upload, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { useProjects } from "../../hooks/use-chat.ts";
import { useWorkspaceGrants } from "../../hooks/use-workspace-grants.ts";
import { useT } from "../../i18n/use-t.ts";
import type { WorkspaceGrant } from "../../lib/workspace-grants.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { Tip } from "../tooltip.tsx";

/**
 * 单个插件设置子菜单里的「项目授权」卡片（product.md 第 96 条、adr-020 §3、adr-025 §2）：
 * 列出此插件已获授权的项目与读文件/读 Git/Git 写能力，每个项目可单独撤销，右上角支持一键全撤；撤销立即生效。
 * 动作按钮只用图标并配 title 与 aria-label（硬规矩 7）。
 */
export function PluginWorkspaceSection({ plugin, grants }: { plugin: PluginInfo; grants: readonly WorkspaceGrant[] }) {
  const { t } = useT();
  const projects = useProjects();
  const { revoke } = useWorkspaceGrants();
  const [revokingKey, setRevokingKey] = useState<string | undefined>(undefined);
  const id = plugin.manifest.id;
  const pluginName = t(pluginTextKey.name(id));
  const revokeAllLabel = t("plugins:workspace.settings.revokeAll", { plugin: pluginName });

  const revokeOne = async (projectId: string, projectName: string) => {
    setRevokingKey(projectId);
    try {
      const ok = await revoke.run(id, projectId);
      if (ok) toast.success(t("plugins:workspace.settings.revokedOne", { project: projectName }));
    } finally {
      setRevokingKey(undefined);
    }
  };

  const revokeAll = async () => {
    setRevokingKey("*");
    try {
      const ok = await revoke.run(id);
      if (ok) toast.success(t("plugins:workspace.settings.revokedAll", { plugin: pluginName }));
    } finally {
      setRevokingKey(undefined);
    }
  };

  return (
    <div
      data-plugin-workspace-grants={id}
      className="flex flex-col gap-2.5 rounded-lg bg-secondary/45 px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--border)]"
    >
      <div className="flex items-center gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/14 text-primary">
          <FolderLock className="size-3.5" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="text-xs font-semibold text-foreground">{t("plugins:workspace.settings.title")}</b>
          <small className="text-caption leading-snug text-muted-foreground">
            {t("plugins:workspace.settings.note", { name: pluginName })}
          </small>
        </div>
        {grants.length > 0 ? (
          <Tip label={revokeAllLabel}>
            <Button
              variant="ghost"
              size="icon-sm"
              data-workspace-revoke-all=""
              className="dm-touch-target rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
              aria-label={revokeAllLabel}
              aria-busy={revokingKey === "*" || undefined}
              disabled={revoke.pending}
              onClick={() => void revokeAll()}
            >
              {revokingKey === "*" ? <LoaderCircle className="animate-spin" /> : <ShieldOff />}
            </Button>
          </Tip>
        ) : null}
      </div>

      {grants.length === 0 ? (
        <p
          data-workspace-grants-empty=""
          className="m-0 border-t border-border/70 pt-2.5 text-xs leading-relaxed text-muted-foreground"
        >
          {t("plugins:workspace.settings.empty")}
        </p>
      ) : (
        <div className="flex flex-col divide-y divide-border/70 border-t border-border/70 pt-1">
          {grants.map((grant) => {
            const proj = projects?.find((p) => p.id === grant.project);
            const projectName = proj?.name ?? t("plugins:workspace.settings.unknownProject");
            const projectPath = proj?.path ?? grant.project;
            const sourceMismatch = grant.source !== plugin.source;
            const revokeLabel = t("plugins:workspace.settings.revokeOne", {
              plugin: pluginName,
              project: projectName,
            });
            return (
              <div
                key={grant.project}
                data-workspace-grant-row={grant.project}
                className="flex items-center gap-2.5 py-2 first:pt-1.5 last:pb-0.5"
              >
                <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-xs font-medium text-foreground">{projectName}</span>
                  <Tip label={projectPath}>
                    <span className="truncate font-mono text-caption text-muted-foreground">{projectPath}</span>
                  </Tip>
                  {sourceMismatch ? (
                    <small className="text-2xs text-warn">{t("plugins:workspace.settings.sourceChanged")}</small>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  {grant.files ? (
                    <span
                      data-workspace-grant-cap="files"
                      className="inline-flex items-center gap-1 rounded-full bg-background/80 px-2 py-0.5 text-2xs font-medium text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)]"
                    >
                      <FileText className="size-2.5 text-primary-text" aria-hidden />
                      {t("plugins:workspace.capFiles")}
                    </span>
                  ) : null}
                  {grant.git ? (
                    <span
                      data-workspace-grant-cap="git"
                      className="inline-flex items-center gap-1 rounded-full bg-background/80 px-2 py-0.5 text-2xs font-medium text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)]"
                    >
                      <GitBranch className="size-2.5 text-primary-text" aria-hidden />
                      {t("plugins:workspace.capGit")}
                    </span>
                  ) : null}
                  {grant.gitWrite ? (
                    <Tip label={t("plugins:workspace.capGitWrite")}>
                      <span
                        data-workspace-grant-cap="gitWrite"
                        className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-2xs font-medium text-warn shadow-[inset_0_0_0_1px_var(--warn-border)]"
                      >
                        <Upload className="size-2.5 shrink-0" aria-hidden />
                        {t("plugins:workspace.capGitWriteShort")}
                      </span>
                    </Tip>
                  ) : null}
                </div>
                <Tip label={revokeLabel}>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    data-workspace-revoke={grant.project}
                    className="dm-touch-target shrink-0 rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                    aria-label={revokeLabel}
                    aria-busy={revokingKey === grant.project || undefined}
                    disabled={revoke.pending}
                    onClick={() => void revokeOne(grant.project, projectName)}
                  >
                    {revokingKey === grant.project ? <LoaderCircle className="animate-spin" /> : <X />}
                  </Button>
                </Tip>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
