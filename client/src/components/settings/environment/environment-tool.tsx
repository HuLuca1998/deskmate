import { ArrowUpCircle, ChevronRight, LoaderCircle, LogIn, Pin, Trash2, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ToolId } from "../../../../../server/src/contract/environment.ts";
import { useEnvironment } from "../../../hooks/use-environment.ts";
import { useT } from "../../../i18n/use-t.ts";
import { Collapse } from "../../collapse.tsx";
import { ConfirmDialog } from "../../shell/project-menu-dialogs.tsx";
import { Tip } from "../../tooltip.tsx";
import { envStore, useEnvStore } from "./env-store.ts";
import { activeCopyOf, busy, homeOf, sourceLabel, updatableCopiesOf, updating } from "./env-view.ts";
import { ToolDetailsDrawer } from "./environment-copies.tsx";
import { MissingActions, StatusMedallion, ToolIconBtn } from "./environment-tool-parts.tsx";

/**
 * 「环境」里的一项依赖卡片（product.md 第 91 条）：
 * 折起态一眼看清状态、名称、命令、来源、登录态、版本与快捷动作；
 * 点开展开路径详情（单份）或多份版本单选切换。
 */
export function ToolCard({ id }: { id: ToolId }) {
  const { t, locale } = useT();
  const { env, terminal, remove } = useEnvironment();
  const { selected } = useEnvStore();
  const tool = env?.tools.find((x) => x.id === id);

  const [expanded, setExpanded] = useState(false);
  const [confirmSingleRemove, setConfirmSingleRemove] = useState(false);

  // 之前固定的那份不见了时自动展开，方便主人直接改选
  const pinnedMissing = tool?.pinnedMissing ?? false;
  useEffect(() => {
    if (pinnedMissing) setExpanded(true);
  }, [pinnedMissing]);

  if (!tool) return <div className="-my-1.5 h-[60px] rounded-xl bg-secondary/25" />;

  const name = t(`settings:env.tool.${id}.name`);
  const why = t(`settings:env.tool.${id}.why`);
  const missing = tool.copies.length === 0;
  const multi = tool.copies.length > 1;
  const isBusy = busy(env, tool.id);
  const picked = selected.has(tool.id);
  const activeCopy = activeCopyOf(tool);
  const updatable = updatableCopiesOf(tool);
  const home = homeOf(tool.copies.map((c) => c.path));
  const activeSrc = activeCopy ? sourceLabel(activeCopy) : undefined;
  const activeSrcText = activeSrc ? t(activeSrc.key, activeSrc.params) : undefined;
  // 来源和工具同名（比如 Homebrew 自己）且没固定时，折起行不重复贴一遍来源标签
  const showSourceChip = Boolean(activeSrcText && (tool.pinned || activeSrcText !== name));
  const activeUpdatable = Boolean(activeCopy?.latest && activeCopy.updatable);
  const hasOtherUpdates = updatable.some((c) => c.real !== activeCopy?.real);

  const missingDeps = missing
    ? tool.needs.filter((dep) => (env?.tools.find((x) => x.id === dep)?.copies.length ?? 0) === 0)
    : [];
  const depFormatter = missingDeps.length > 0 ? new Intl.ListFormat(locale, { type: "conjunction" }) : undefined;
  const toggleLabel = t(expanded ? "settings:env.collapseTool" : "settings:env.expandTool", { name });

  const headerContent = (
    <>
      <StatusMedallion tool={tool} activeCopy={activeCopy} isBusy={isBusy} picked={picked} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <b className="truncate text-body font-semibold text-foreground">{name}</b>
          <code className="shrink-0 font-mono text-caption leading-none text-muted-foreground">{tool.bin}</code>
          {showSourceChip ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-secondary/80 px-2 py-0.5 text-2xs leading-none text-muted-foreground">
              {tool.pinned ? (
                <Pin className="size-2.5 shrink-0 text-primary" aria-label={t("settings:env.pinnedBadge")} />
              ) : null}
              <span>{activeSrcText}</span>
            </span>
          ) : null}
          {!missing && activeCopy && !activeCopy.onPath ? (
            <span className="shrink-0 rounded-full bg-secondary px-1.5 py-0.5 text-2xs leading-none text-muted-foreground">
              {t("settings:env.offPath")}
            </span>
          ) : null}
          {tool.login ? (
            <span
              className={cn(
                "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-2xs leading-none font-medium",
                tool.login === "in" ? "bg-ok/12 text-ok" : "bg-warn/15 text-warn",
              )}
            >
              <i aria-hidden className={cn("size-1.5 rounded-full", tool.login === "in" ? "bg-ok" : "bg-warn")} />
              {t(`settings:env.login.${tool.login}`)}
            </span>
          ) : null}
          {missingDeps.length > 0 && depFormatter ? (
            <span className="shrink-0 rounded-full bg-secondary/70 px-1.5 py-0.5 text-2xs leading-none text-muted-foreground">
              {t("settings:env.needsDeps", {
                names: depFormatter.format(missingDeps.map((d) => t(`settings:env.tool.${d}.name`))),
              })}
            </span>
          ) : null}
        </span>
        <span className="truncate text-xs leading-snug text-muted-foreground">{why}</span>
      </span>
    </>
  );

  return (
    <article
      className={cn(
        "-my-1.5 overflow-hidden rounded-xl bg-group shadow-[inset_0_0_0_1px_var(--group-ring)] transition-colors duration-(--dur-1)",
        missing &&
          picked &&
          "bg-primary/[0.04] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_45%,transparent)]",
        tool.pinnedMissing && "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_45%,transparent)]",
      )}
    >
      <div className="flex items-center gap-2.5 px-3.5 py-2.5">
        {missing ? (
          <div className="flex min-w-0 flex-1 items-center gap-3">{headerContent}</div>
        ) : (
          <button
            type="button"
            aria-expanded={expanded}
            aria-label={toggleLabel}
            onClick={() => setExpanded((v) => !v)}
            className="dm-press-row -m-1.5 flex min-w-0 flex-1 items-center gap-3 rounded-lg p-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {headerContent}
          </button>
        )}

        <div className="flex shrink-0 items-center gap-1.5">
          {missing ? (
            <MissingActions tool={tool} isBusy={isBusy} picked={picked} />
          ) : (
            <>
              {activeCopy?.latest ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-caption font-medium text-primary tabular-nums">
                  <span>{activeCopy.version ?? "?"}</span>
                  <span aria-hidden>→</span>
                  <span>{activeCopy.latest}</span>
                </span>
              ) : activeCopy?.version ? (
                <span className="font-mono text-xs text-muted-foreground tabular-nums">{activeCopy.version}</span>
              ) : null}

              {tool.login === "out" ? (
                <ToolIconBtn
                  variant="secondary"
                  tone="warn"
                  icon={<LogIn />}
                  label={t("settings:env.login.go", { name })}
                  onClick={() => void terminal.run(tool.id, "login")}
                />
              ) : null}

              {activeCopy && updating(env, tool.id, activeCopy.real) ? (
                <ToolIconBtn
                  tone="primary"
                  disabled
                  icon={<LoaderCircle className="animate-spin" />}
                  label={t("settings:env.updating")}
                  onClick={() => {}}
                />
              ) : activeUpdatable && activeCopy?.latest ? (
                <ToolIconBtn
                  tone="primary"
                  icon={<ArrowUpCircle />}
                  label={t("settings:env.updateTo", { version: activeCopy.latest })}
                  onClick={() => envStore.ask([{ tool: tool.id, action: "update", copy: activeCopy.real }])}
                />
              ) : null}

              {!multi && activeCopy?.removable ? (
                <ToolIconBtn
                  tone="danger"
                  icon={<Trash2 />}
                  label={t("settings:env.remove")}
                  onClick={() => setConfirmSingleRemove(true)}
                />
              ) : null}

              {multi ? (
                <Tip label={toggleLabel}>
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={toggleLabel}
                    onClick={() => setExpanded((v) => !v)}
                    className={cn(
                      "dm-press dm-touch-target inline-flex h-6 items-center gap-1 rounded-sm px-1.5 text-caption font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      expanded
                        ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover"
                        : "bg-secondary/75 text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] hover:bg-secondary hover:text-foreground",
                    )}
                  >
                    {hasOtherUpdates ? <i aria-hidden className="size-1.5 rounded-full bg-primary" /> : null}
                    <span className="tabular-nums">{t("settings:env.copiesCount", { count: tool.copies.length })}</span>
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        "size-3 transition-[transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft)",
                        expanded && "rotate-90",
                      )}
                    />
                  </button>
                </Tip>
              ) : (
                <Tip label={toggleLabel}>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={toggleLabel}
                    aria-expanded={expanded}
                    onClick={() => setExpanded((v) => !v)}
                    className="dm-touch-target rounded-sm text-muted-foreground hover:text-foreground"
                  >
                    <ChevronRight
                      className={cn(
                        "transition-[transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft)",
                        expanded && "rotate-90",
                      )}
                    />
                  </Button>
                </Tip>
              )}
            </>
          )}
        </div>
      </div>

      {tool.pinnedMissing ? (
        <div
          role="status"
          className="flex items-center gap-2 border-t border-warn/25 bg-warn/10 px-3.5 py-2 text-caption text-warn"
        >
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
          <span>{t("settings:env.pinnedMissing")}</span>
        </div>
      ) : null}

      <Collapse open={expanded && !missing}>
        <ToolDetailsDrawer tool={tool} activeCopy={activeCopy} home={home} />
      </Collapse>

      {!multi && activeCopy?.removable ? (
        <ConfirmDialog
          open={confirmSingleRemove}
          pending={remove.pending}
          onClose={() => setConfirmSingleRemove(false)}
          title={t("settings:env.removeTitle", { name })}
          note={t("settings:env.removeNote")}
          confirm={t("settings:env.remove")}
          onConfirm={() => void remove.run(tool.id).then(() => setConfirmSingleRemove(false))}
        />
      ) : null}
    </article>
  );
}
