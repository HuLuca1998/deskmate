import { FolderOpen, LoaderCircle } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { LoadFailed } from "../../components/load-failed.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useChatActions, useEnvironmentState } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { isDesktop } from "../../lib/platform.ts";
import { configPills, configWords, percent, tokens } from "./chat-panels.ts";

/**
 * 环境信息（adr-017 §8）：对话工作台里的一个视图（product.md 第 145 条 2026-12-16，原来是顶栏 ⓘ 弹出的浮层）。
 * 开着才去取。
 */
export function EnvironmentPane({ id, project }: { id: string; project: string }) {
  const { t } = useT();
  const words = configWords(t);
  const { env, failed, retrying, retry } = useEnvironmentState(id, true);
  const reveal = useChatActions().revealProject.run;
  const onReveal = () => void reveal(project);
  const row = (label: string, value: ReactNode, key = label) => (
    <Fragment key={key}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0 break-words select-text">{value}</dd>
    </Fragment>
  );
  const pct = env?.usage ? percent(env.usage.used, env.usage.size) : 0;
  return (
    <section
      aria-label={t("chat:env.title")}
      data-chat-env-panel=""
      className="h-full overflow-y-auto overscroll-contain p-3 text-xs text-foreground"
    >
      {!env && failed ? (
        <LoadFailed onRetry={retry} busy={retrying} />
      ) : !env ? (
        <div className="grid h-24 place-items-center text-muted-foreground">
          <LoaderCircle className="size-4 animate-spin" aria-label={t("chat:env.loading")} />
        </div>
      ) : (
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
          {row(t("chat:env.host"), env.host)}
          {row(
            t("chat:env.project"),
            isDesktop ? (
              <Tip label={t("chat:env.reveal")}>
                <button
                  type="button"
                  aria-label={t("chat:env.reveal")}
                  onClick={onReveal}
                  className="dm-press flex max-w-full items-center gap-1 rounded-sm text-left outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="truncate">{env.project.name}</span>
                  <FolderOpen className="size-3 shrink-0 opacity-60" aria-hidden />
                </button>
              </Tip>
            ) : (
              <span className="truncate">{env.project.name}</span>
            ),
          )}
          {row(
            t("chat:env.path"),
            <span className="font-mono text-caption text-muted-foreground">{env.project.path}</span>,
          )}
          {env.cwd
            ? row(
                t("chat:env.space"),
                <span data-env-space="" className="flex min-w-0 flex-col gap-0.5">
                  <span className="font-mono text-caption break-all text-muted-foreground">{env.cwd}</span>
                  {env.base ? (
                    <span className="text-caption text-muted-foreground">
                      {t("chat:env.spaceBase", { base: env.base })}
                    </span>
                  ) : null}
                </span>,
              )
            : null}
          {env.git
            ? row(
                t("chat:env.git"),
                <span className="font-mono text-caption">
                  {env.git.branch}
                  {env.git.worktree ? <span className="ml-1.5 text-primary">{t("chat:env.worktree")}</span> : null}
                </span>,
              )
            : null}
          {row(
            t("chat:env.instructions"),
            env.instructions.length > 0 ? (
              <span className="font-mono text-caption">{env.instructions.join(" · ")}</span>
            ) : (
              t("chat:env.none")
            ),
          )}
          {row(
            t("chat:env.agent"),
            <span className="inline-flex items-center gap-1.5">
              <AgentIconById id={env.agent.id} className="size-3.5 text-muted-foreground" />
              <span>{[env.agent.name, env.agent.version].filter(Boolean).join(" ")}</span>
            </span>,
          )}
          {configPills(env.config, words).map(({ option }) =>
            row(words.name(option), words.value(option, option.value), option.id),
          )}
          {row(t("chat:env.mcp"), t("chat:env.mcpCount", { count: env.mcpTools }))}
          {env.usage
            ? row(
                t("chat:env.context"),
                <span className="flex items-center gap-2 tabular-nums">
                  {tokens(env.usage.used)} / {tokens(env.usage.size)}
                  <span className="h-1 flex-1 overflow-hidden rounded-full bg-secondary">
                    <span
                      className={cn(
                        "block h-full origin-left rounded-full",
                        pct >= 90 ? "bg-destructive" : "bg-primary",
                      )}
                      style={{ transform: `scaleX(${pct / 100})` }}
                    />
                  </span>
                </span>,
              )
            : null}
        </dl>
      )}
    </section>
  );
}
