import {
  Check,
  Database,
  Globe,
  MessageSquareText,
  ShieldAlert,
  Terminal,
  TriangleAlert,
  Wrench,
  X,
  Zap,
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
 * 名字、来源、提交号和声明的权限。是更新的，多要的权限标出来，要再点一次头。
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
  const freeTools = m.permissions.freeTools ?? [];
  const hasAddedFreeTools = freeTools.some((name) => diff.addedFreeTools.has(name));
  const allFreeToolsAdded = freeTools.length > 0 && freeTools.every((name) => diff.addedFreeTools.has(name));
  const dataQuota = m.permissions.dataQuota && m.permissions.dataQuota > 1 ? m.permissions.dataQuota : undefined;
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
      <p
        data-staged-trust-notice=""
        className="m-0 flex items-start gap-2 rounded-md bg-warn-soft px-2.5 py-2 text-xs leading-relaxed text-warn ring-1 ring-inset ring-warn-border"
      >
        <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>{t("plugins:staged.trustNotice")}</span>
      </p>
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
        {m.permissions.context ? (
          <Line label={t("plugins:staged.context")}>
            <span
              className={cn("flex items-start gap-1.5", diff.addedContext && "text-warn")}
              data-staged-change={diff.addedContext ? "context" : undefined}
            >
              <MessageSquareText className="mt-0.5 size-3 shrink-0 opacity-70" aria-hidden />
              <span>
                {t("plugins:staged.contextYes")}
                {diff.addedContext ? <small className="ml-1.5">{t("plugins:staged.added")}</small> : null}
              </span>
            </span>
          </Line>
        ) : null}
        {freeTools.length > 0 ? (
          <Line label={t("plugins:staged.freeTools")}>
            <div className="flex flex-col gap-1.5" data-staged-change={hasAddedFreeTools ? "freeTools" : undefined}>
              <span className={cn("flex items-start gap-1.5", allFreeToolsAdded && "text-warn")}>
                <Zap className="mt-0.5 size-3 shrink-0 opacity-70" aria-hidden />
                <span>
                  {t("plugins:staged.freeToolsNote")}
                  {allFreeToolsAdded ? <small className="ml-1.5">{t("plugins:staged.added")}</small> : null}
                </span>
              </span>
              <div className="flex flex-wrap gap-1">
                {freeTools.map((name) => {
                  const isNew = diff.addedFreeTools.has(name);
                  return (
                    <code
                      key={name}
                      className={cn(
                        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-caption leading-snug break-all select-text",
                        isNew
                          ? "bg-warn-soft text-warn ring-1 ring-inset ring-warn-border"
                          : "bg-secondary/60 text-foreground ring-1 ring-inset ring-border",
                      )}
                    >
                      {name}
                      {isNew && !allFreeToolsAdded ? (
                        <small className="font-sans">{t("plugins:staged.added")}</small>
                      ) : null}
                    </code>
                  );
                })}
              </div>
            </div>
          </Line>
        ) : null}
        {dataQuota !== undefined ? (
          <Line label={t("plugins:staged.dataQuota")}>
            <span
              className={cn("flex items-start gap-1.5", diff.grewDataQuota && "text-warn")}
              data-staged-change={diff.grewDataQuota ? "dataQuota" : undefined}
            >
              <Database className="mt-0.5 size-3 shrink-0 opacity-70" aria-hidden />
              <span>
                {t("plugins:staged.dataQuotaValue", { mb: dataQuota })}
                {diff.grewDataQuota ? <small className="ml-1.5">{t("plugins:staged.added")}</small> : null}
              </span>
            </span>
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
