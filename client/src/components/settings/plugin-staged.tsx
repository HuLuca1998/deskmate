import {
  Activity,
  Check,
  FileText,
  GitBranch,
  Globe,
  Music,
  Sparkles,
  Terminal,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { transportTarget } from "../../../../server/src/contract/mcp.ts";
import type { StagedPlugin } from "../../../../server/src/contract/plugins/info.ts";
import { useT } from "../../i18n/use-t.ts";
import { Tip } from "../tooltip.tsx";
import { isUnpinnedRunner } from "./mcp/mcp-helpers.ts";
import { stagedUpgradeDiff } from "./plugin-staged-diff.ts";

/** 提交号只露前 7 位，悬停看全的 */
export const shortCommit = (commit: string) => commit.slice(0, 7);

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] gap-3 py-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </div>
  );
}

/**
 * 检查过、等主人点头的插件（docs/adr-009-外来插件与热安装.md §4，product.md「默认采用」的「外来插件」）：
 * 名字、来源、提交号、要连的地址、要不要「正在播放」。是更新的，多要的权限标出来，要再点一次头。
 * 清单里的字都是外人写的，只当纯文本放进去。同意是强调色的实心按钮，不同意是次要按钮（06-ui §5）。
 */
export function StagedCard({
  staged,
  pending,
  onApprove,
  onDecline,
}: {
  staged: StagedPlugin;
  pending: boolean;
  onApprove(): void;
  onDecline(): void;
}) {
  const { t } = useT();
  const m = staged.manifest;
  const up = staged.upgrade;
  const diff = stagedUpgradeDiff(staged);
  const added = (host: string) => diff.addedHosts.has(host);
  const ws = m.permissions.workspace;
  const workspaceCaps: ("files" | "git")[] = [
    ...(ws?.files === "read" ? (["files"] as const) : []),
    ...(ws?.git === "read" ? (["git"] as const) : []),
  ];
  const contributes = [
    m.menu.length > 0 ? t("plugins:staged.menu", { count: m.menu.length }) : "",
    m.widgets.length > 0 ? t("plugins:staged.widgets", { count: m.widgets.length }) : "",
    m.desktop.length > 0 ? t("plugins:staged.desktop", { count: m.desktop.length }) : "",
    m.mcp.length > 0 ? t("plugins:staged.mcpCount", { count: m.mcp.length }) : "",
    m.settings.fields.length > 0 || m.settings.page ? t("plugins:staged.settings") : "",
  ].filter(Boolean);
  const approve = t(up ? "plugins:staged.approveUpgrade" : "plugins:staged.approve");
  const decline = t("plugins:staged.decline");
  return (
    <div className="flex animate-[dm-pop-in_var(--dur-3)_var(--ease-pop)_backwards] flex-col gap-3 rounded-lg bg-card p-3.5 shadow-tile">
      <div className="flex items-baseline gap-2">
        <b className="truncate text-sm font-semibold">{m.name}</b>
        <small className="font-mono text-xs text-muted-foreground">v{m.version}</small>
      </div>
      <p className="m-0 text-xs leading-[1.45] text-muted-foreground">{m.description}</p>
      {up && diff.moreAsked ? (
        <p className="m-0 rounded-md bg-warn/12 px-2.5 py-1.5 text-xs text-warn">{t("plugins:staged.moreAsked")}</p>
      ) : null}
      <dl className="m-0 text-xs">
        <Line label={t("plugins:staged.source")}>
          <span className="font-mono">{staged.source}</span>
          {staged.ref ? <span className="ml-1.5 font-mono text-muted-foreground">@{staged.ref}</span> : null}
        </Line>
        <Line label={t("plugins:staged.commit")}>
          {up ? (
            <Tip label={`${up.from} → ${staged.commit}`}>
              <span className="font-mono">
                {shortCommit(up.from)} → {shortCommit(staged.commit)}
              </span>
            </Tip>
          ) : (
            <Tip label={staged.commit}>
              <span className="font-mono">{shortCommit(staged.commit)}</span>
            </Tip>
          )}
        </Line>
        <Line label={t("plugins:staged.hosts")}>
          {m.permissions.hosts.length === 0 ? (
            <span className="text-muted-foreground">{t("plugins:staged.noHosts")}</span>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {m.permissions.hosts.map((host) => (
                <li key={host} className={cn("flex items-center gap-1.5 font-mono", added(host) && "text-warn")}>
                  <Globe className="size-3 shrink-0 opacity-70" aria-hidden />
                  <span className="truncate">{host}</span>
                  {added(host) ? <small className="font-sans">{t("plugins:staged.added")}</small> : null}
                </li>
              ))}
            </ul>
          )}
        </Line>
        <Line label={t("plugins:staged.media")}>
          {m.permissions.media ? (
            <span className={cn("flex items-center gap-1.5", diff.addedMedia && "text-warn")}>
              <Music className="size-3 shrink-0 opacity-70" aria-hidden />
              {t("plugins:staged.mediaYes")}
              {diff.addedMedia ? <small>{t("plugins:staged.added")}</small> : null}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("plugins:staged.mediaNo")}</span>
          )}
        </Line>
        <Line label={t("plugins:staged.pet")}>
          {m.permissions.pet ? (
            <span className={cn("flex items-center gap-1.5", diff.addedPet && "text-warn")}>
              <Sparkles className="size-3 shrink-0 opacity-70" aria-hidden />
              {t("plugins:staged.petYes")}
              {diff.addedPet ? <small>{t("plugins:staged.added")}</small> : null}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("plugins:staged.petNo")}</span>
          )}
        </Line>
        <Line label={t("plugins:staged.systemMonitor")}>
          {m.permissions.systemMonitor ? (
            <span className={cn("flex items-center gap-1.5", diff.addedSystemMonitor && "text-warn")}>
              <Activity className="size-3 shrink-0 opacity-70" aria-hidden />
              {t("plugins:staged.systemMonitorYes")}
              {diff.addedSystemMonitor ? <small>{t("plugins:staged.added")}</small> : null}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("plugins:staged.systemMonitorNo")}</span>
          )}
        </Line>
        {m.permissions.tools ? (
          <Line label={t("plugins:staged.tools")}>
            <span
              className={cn("flex items-center gap-1.5", diff.addedTools && "text-warn")}
              data-staged-change={diff.addedTools ? "tools" : undefined}
            >
              <Wrench className="size-3 shrink-0 opacity-70" aria-hidden />
              {t("plugins:staged.toolsYes")}
              {diff.addedTools ? <small>{t("plugins:staged.added")}</small> : null}
            </span>
          </Line>
        ) : null}
        {workspaceCaps.length > 0 ? (
          <Line label={t("plugins:staged.workspace")}>
            <div
              data-staged-workspace=""
              data-staged-change={diff.addedWorkspace.size > 0 ? "workspace" : undefined}
              className={cn(
                "flex flex-col gap-1.5 rounded-md p-2",
                diff.addedWorkspace.size > 0
                  ? "bg-warn/8 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_48%,transparent)]"
                  : "bg-secondary/45 shadow-[inset_0_0_0_1px_var(--border)]",
              )}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {workspaceCaps.map((cap) => {
                  const addedCap = diff.addedWorkspace.has(cap);
                  return (
                    <span
                      key={cap}
                      data-staged-workspace-cap={cap}
                      data-staged-change={addedCap ? "workspace" : undefined}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium",
                        addedCap
                          ? "bg-warn/14 text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_40%,transparent)]"
                          : "bg-background/80 text-foreground shadow-[inset_0_0_0_1px_var(--border)]",
                      )}
                    >
                      {cap === "files" ? (
                        <FileText className="size-3 shrink-0 opacity-80" aria-hidden />
                      ) : (
                        <GitBranch className="size-3 shrink-0 opacity-80" aria-hidden />
                      )}
                      <span>{t(cap === "files" ? "plugins:workspace.capFiles" : "plugins:workspace.capGit")}</span>
                      {addedCap ? <small className="font-sans">{t("plugins:staged.added")}</small> : null}
                    </span>
                  );
                })}
                <span className="text-caption text-muted-foreground">{t("plugins:staged.workspacePerProject")}</span>
              </div>
              <div className="flex items-start gap-1.5 rounded bg-warn/12 px-2 py-1.5 text-caption leading-snug text-foreground">
                <TriangleAlert className="mt-0.5 size-3 shrink-0 text-warn" aria-hidden />
                <span>{t("plugins:workspace.riskNote")}</span>
              </div>
            </div>
          </Line>
        ) : null}
        {m.mcp.length > 0 || diff.removedMcp.length > 0 ? (
          <Line label={t("plugins:staged.mcp")}>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {m.mcp.map((entry) => {
                const isStdio = entry.transport.kind === "stdio";
                const unpinned = isUnpinnedRunner(entry.transport);
                const changed = diff.changedMcp.has(entry.id);
                return (
                  <li
                    key={entry.id}
                    data-staged-mcp={entry.id}
                    data-staged-change={changed ? "mcp" : undefined}
                    className={cn(
                      "flex flex-col gap-1.5 rounded-md p-2",
                      changed
                        ? "bg-warn/8 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_48%,transparent)]"
                        : "bg-secondary/45 shadow-[inset_0_0_0_1px_var(--border)]",
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isStdio ? (
                        <Terminal
                          className={cn("size-3 shrink-0", changed ? "text-warn" : "text-muted-foreground")}
                          aria-hidden
                        />
                      ) : (
                        <Globe
                          className={cn("size-3 shrink-0", changed ? "text-warn" : "text-muted-foreground")}
                          aria-hidden
                        />
                      )}
                      <span className={cn("font-medium", changed ? "text-warn" : "text-foreground")}>{entry.name}</span>
                      <span className="rounded-full bg-background/80 px-1.5 py-0.5 text-2xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
                        {t(isStdio ? "plugins:staged.mcpStdio" : "plugins:staged.mcpHttp")}
                      </span>
                      {changed ? (
                        <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-warn/14 px-1.5 py-0.5 text-2xs leading-none font-medium text-warn">
                          <i aria-hidden className="size-1.5 rounded-full bg-warn" />
                          {t("plugins:staged.mcpChangedTag")}
                        </span>
                      ) : null}
                    </div>
                    {entry.description ? (
                      <p className="m-0 text-caption leading-snug text-muted-foreground">{entry.description}</p>
                    ) : null}
                    <code
                      className={cn(
                        "block rounded bg-background/80 px-2 py-1 font-mono text-caption leading-relaxed break-all text-foreground/90 select-text",
                        changed
                          ? "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_30%,transparent)]"
                          : "shadow-[inset_0_0_0_1px_var(--border)]",
                      )}
                    >
                      {transportTarget(entry.transport)}
                    </code>
                    {isStdio ? (
                      <div className="flex flex-col gap-1 rounded bg-warn/12 px-2 py-1.5 text-caption leading-snug text-warn">
                        <span className="flex items-start gap-1.5">
                          <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                          <span>{t("plugins:staged.mcpStdioWarn")}</span>
                        </span>
                        {unpinned ? (
                          <span className="flex items-start gap-1.5">
                            <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
                            <span>{t("plugins:staged.mcpUnpinnedWarn")}</span>
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
              {diff.removedMcp.map((id) => (
                <li
                  key={id}
                  data-staged-mcp={id}
                  data-staged-change="mcp"
                  className="flex items-center gap-1.5 rounded-md bg-warn/8 px-2 py-1.5 text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_48%,transparent)]"
                >
                  <Terminal className="size-3 shrink-0 opacity-70" aria-hidden />
                  <span className="font-mono">{id}</span>
                  <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-warn/14 px-1.5 py-0.5 text-2xs leading-none font-medium text-warn">
                    <i aria-hidden className="size-1.5 rounded-full bg-warn" />
                    {t("plugins:staged.mcpRemovedTag")}
                  </span>
                </li>
              ))}
            </ul>
          </Line>
        ) : null}
        {contributes.length > 0 ? (
          <Line label={t("plugins:staged.adds")}>{contributes.join(t("plugins:staged.joiner"))}</Line>
        ) : null}
      </dl>
      <div className="flex items-center justify-end gap-2">
        <small className="mr-auto text-xs text-muted-foreground">{t("plugins:staged.ask")}</small>
        <Tip label={decline}>
          <Button
            variant="secondary"
            size="icon"
            data-staged-decline=""
            aria-label={decline}
            disabled={pending}
            onClick={onDecline}
            className="dm-touch-target rounded-lg"
          >
            <X />
          </Button>
        </Tip>
        <Tip label={approve}>
          <Button
            size="icon"
            data-staged-approve=""
            aria-label={approve}
            disabled={pending}
            onClick={onApprove}
            className="dm-touch-target rounded-lg"
          >
            <Check />
          </Button>
        </Tip>
      </div>
    </div>
  );
}
