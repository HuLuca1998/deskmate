import {
  Bot,
  FileCode2,
  FolderOpen,
  Gauge,
  GitBranch,
  LoaderCircle,
  Monitor,
  Plug,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useEnvironment } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { formatTokenCount, sortConfigOptions, usagePercent } from "./chat-panels.ts";

interface EnvironmentCardProps {
  sessionId: string;
  open: boolean;
  onClose(): void;
  onRevealProject(): void;
}

function EnvRow({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0">
      <span className="mt-0.5 shrink-0 text-muted-foreground/85" aria-hidden>
        {icon}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
        <div className="min-w-0 text-xs text-foreground">{children}</div>
      </div>
    </div>
  );
}

/**
 * 右上角可折叠的环境信息浮层（adr-017 §8，product.md 第 90 条）：
 * 浮在消息流上方右侧，不挤压正文；展开才请求 useEnvironment(id, true)；出现/消失仅动 transform + opacity。
 */
export function EnvironmentCard({ sessionId, open, onClose, onRevealProject }: EnvironmentCardProps) {
  const { t } = useT();
  const env = useEnvironment(sessionId, open);
  const closeLabel = t("chat:header.closeEnvironment");
  const sortedConfig = env ? sortConfigOptions(env.config) : [];

  return (
    <aside
      aria-label={t("chat:env.title")}
      aria-hidden={!open}
      className={cn(
        "absolute top-13 right-3.5 z-30 w-80 max-w-[calc(100%-1.75rem)] origin-top-right rounded-2xl bg-popover/95 p-3.5 text-popover-foreground shadow-dialog ring-1 ring-border backdrop-blur-md transition-[opacity,transform] duration-(--dur-2) ease-(--ease-pop) motion-reduce:transition-none",
        open
          ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
          : "pointer-events-none -translate-y-1.5 scale-[0.96] opacity-0",
      )}
    >
      <div className="mb-2.5 flex items-center justify-between border-b border-border/70 pb-2">
        <span className="text-xs font-semibold tracking-wide text-foreground">{t("chat:env.title")}</span>
        <Button
          variant="ghost"
          size="icon-xs"
          title={closeLabel}
          aria-label={closeLabel}
          tabIndex={open ? 0 : -1}
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground"
        >
          <X />
        </Button>
      </div>

      {!env ? (
        <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
          <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          <span>{t("chat:env.loading")}</span>
        </div>
      ) : (
        <div className="max-h-[min(72vh,620px)] divide-y divide-border/55 overflow-y-auto pr-0.5">
          <EnvRow icon={<Monitor className="size-3.5" />} label={t("chat:env.host")}>
            <span className="font-medium select-text">{env.host}</span>
          </EnvRow>

          <EnvRow icon={<FolderOpen className="size-3.5" />} label={t("chat:env.project")}>
            <button
              type="button"
              tabIndex={open ? 0 : -1}
              title={t("chat:env.revealProject")}
              onClick={onRevealProject}
              className="group flex w-full flex-col items-start rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="font-medium text-foreground underline-offset-2 group-hover:text-primary group-hover:underline">
                {env.project.name}
              </span>
              <span className="w-full truncate font-mono text-[11px] text-muted-foreground select-text">
                {env.project.path}
              </span>
            </button>
          </EnvRow>

          {env.git ? (
            <EnvRow icon={<GitBranch className="size-3.5" />} label={t("chat:env.git")}>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate font-mono text-[11.5px] font-medium select-text">{env.git.branch}</span>
                {env.git.worktree ? (
                  <span className="rounded-full bg-primary/14 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                    {t("chat:env.worktree")}
                  </span>
                ) : null}
              </div>
            </EnvRow>
          ) : null}

          <EnvRow icon={<FileCode2 className="size-3.5" />} label={t("chat:env.instructions")}>
            {env.instructions.length > 0 ? (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {env.instructions.map((file) => (
                  <span
                    key={file}
                    className="rounded-md bg-secondary/80 px-1.5 py-0.5 font-mono text-[11px] text-foreground/90 select-text"
                  >
                    {file}
                  </span>
                ))}
              </div>
            ) : (
              <span className="text-muted-foreground">{t("chat:env.none")}</span>
            )}
          </EnvRow>

          <EnvRow icon={<Bot className="size-3.5" />} label={t("chat:env.agent")}>
            <div className="flex items-baseline gap-1.5">
              <span className="font-medium">{env.agent.name}</span>
              {env.agent.version ? (
                <span className="font-mono text-[11px] text-muted-foreground select-text">{env.agent.version}</span>
              ) : null}
            </div>
          </EnvRow>

          {sortedConfig.length > 0 ? (
            <EnvRow icon={<SlidersHorizontal className="size-3.5" />} label={t("chat:env.config")}>
              <div className="flex flex-col gap-1 pt-0.5">
                {sortedConfig.map((opt) => {
                  const chosen = opt.choices.find((c) => c.value === opt.value);
                  return (
                    <div key={opt.id} className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="truncate text-muted-foreground">{opt.name}</span>
                      <span className="truncate font-medium text-foreground">{chosen?.name ?? opt.value}</span>
                    </div>
                  );
                })}
              </div>
            </EnvRow>
          ) : null}

          <EnvRow icon={<Plug className="size-3.5" />} label={t("chat:env.mcpTools")}>
            <span className="font-mono tabular-nums">{t("chat:env.mcpCount", { count: env.mcpTools })}</span>
          </EnvRow>

          {env.usage ? (
            <EnvRow icon={<Gauge className="size-3.5" />} label={t("chat:env.context")}>
              {(() => {
                const pct = usagePercent(env.usage.used, env.usage.size);
                const barColor = pct >= 90 ? "bg-destructive" : pct >= 75 ? "bg-warn" : "bg-primary";
                return (
                  <div className="flex flex-col gap-1.5 pt-0.5">
                    <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                      <span>
                        {formatTokenCount(env.usage.used)} / {formatTokenCount(env.usage.size)}
                      </span>
                      <span className="text-muted-foreground">{pct}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className={cn(
                          "h-full w-full origin-left rounded-full transition-transform duration-(--dur-2) ease-(--ease-out-soft)",
                          barColor,
                        )}
                        style={{ transform: `scaleX(${pct / 100})` }}
                      />
                    </div>
                  </div>
                );
              })()}
            </EnvRow>
          ) : null}
        </div>
      )}
    </aside>
  );
}
