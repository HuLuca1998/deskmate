import { ChevronDown, LoaderCircle, RotateCw, Settings, TriangleAlert } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { pluginSectionId } from "../components/settings/plugins-section.tsx";
import { Shell } from "../components/shell/shell-context.ts";
import { usePluginActions } from "../hooks/use-plugins.ts";
import { i18n } from "../i18n/index.ts";
import { useT } from "../i18n/use-t.ts";
import { classifyPluginError, retrySecondsLeft } from "./plugin-error.ts";
import { pluginTextKey } from "./plugin-text.ts";

interface PluginErrorPanelProps {
  pluginId: string;
  error?: string;
  retryAt?: number;
}

/**
 * 出错插件的面板（product.md 第 101 条）：不加载插件页面，展示人类可读的出错原因、
 * 宿主自动重启状态（有 retryAt 时倒计时）、手动重启图标按钮，以及默认收起的原始详情。
 * 视觉沿用 PanelFallback 的克制卡片语言，所有颜色取自主题变量（07-color），动画只动 transform / opacity（08-motion）。
 */
export function PluginErrorPanel({ pluginId, error, retryAt }: PluginErrorPanelProps) {
  const { t } = useT();
  const shell = useContext(Shell);
  const actions = usePluginActions();
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (retryAt === undefined) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [retryAt]);

  const nameKey = pluginTextKey.name(pluginId);
  const name = i18n.exists(nameKey) ? t(nameKey) : pluginId;
  const kind = classifyPluginError(error);
  const retrying = retryAt !== undefined;
  const seconds = retrySecondsLeft(retryAt, now);
  const rawDetail = error?.trim() ?? "";

  const statusBadge = retrying
    ? seconds && seconds > 0
      ? t("plugins:error.retryingIn", { seconds })
      : t("plugins:error.retryingNow")
    : t("plugins:error.stoppedBadge");
  const reasonText = t(`plugins:error.reason.${kind}`);
  const hintText = t(retrying ? "plugins:error.retryingHint" : "plugins:error.stoppedHint");
  const restartLabel = t(retrying ? "plugins:error.restartNow" : "plugins:error.restart");
  const settingsLabel = t("plugins:desktop.openSettings", { name });
  const detailsToggleLabel = t(expanded ? "plugins:error.hideDetails" : "plugins:error.showDetails");

  return (
    <div
      role="alert"
      data-plugin-error-panel={retrying ? "retrying" : "stopped"}
      className="@container flex h-full w-full flex-col overflow-y-auto bg-background text-foreground [background-image:var(--panel-glow)]"
    >
      <div className="flex min-h-full w-full items-center justify-center p-4 @[420px]:p-6">
        <div className="w-full max-w-[460px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-hidden rounded-2xl bg-card shadow-[inset_0_0_0_1px_var(--border),var(--shadow-tile)] motion-reduce:animate-none">
          <div className="flex flex-col items-center gap-3.5 px-4 py-5 text-center @[360px]:flex-row @[360px]:items-start @[360px]:px-5 @[360px]:text-left">
            <span
              className={cn(
                "grid size-10 shrink-0 place-items-center rounded-xl",
                retrying
                  ? "bg-warn/12 text-warn shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_28%,transparent)]"
                  : "bg-destructive/10 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_24%,transparent)]",
              )}
            >
              {retrying ? (
                <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <TriangleAlert className="size-5" aria-hidden />
              )}
            </span>

            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center justify-center gap-2 @[360px]:justify-start">
                <h2 className="m-0 max-w-full truncate text-[14px] font-semibold tracking-[-0.01em] text-foreground">
                  {name}
                </h2>
                <span
                  className={cn(
                    "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] leading-none font-medium text-foreground tabular-nums ring-1 ring-inset",
                    retrying ? "bg-warn/14 ring-warn/35" : "bg-destructive/12 ring-destructive/30",
                  )}
                >
                  <i
                    aria-hidden
                    className={cn(
                      "size-1.5 rounded-full",
                      retrying
                        ? "animate-[dm-breathe_1.4s_ease-in-out_infinite] bg-warn motion-reduce:animate-none"
                        : "bg-destructive",
                    )}
                  />
                  {statusBadge}
                </span>
              </div>
              <p className="m-0 text-[13px] font-medium text-foreground">{reasonText}</p>
              <p className="m-0 text-xs leading-relaxed text-muted-foreground">{hintText}</p>
            </div>

            <div className="flex shrink-0 items-center justify-center gap-1.5 pt-0.5 @[360px]:justify-end">
              <Button
                variant="default"
                size="icon-sm"
                data-plugin-restart=""
                title={restartLabel}
                aria-label={restartLabel}
                disabled={actions.restart.pending}
                onClick={() => void actions.restart.run(pluginId)}
              >
                {actions.restart.pending ? (
                  <LoaderCircle className="animate-spin motion-reduce:animate-none" />
                ) : (
                  <RotateCw />
                )}
              </Button>
              {shell ? (
                <Button
                  variant="secondary"
                  size="icon-sm"
                  title={settingsLabel}
                  aria-label={settingsLabel}
                  onClick={() => shell.openSettings(pluginSectionId(pluginId))}
                >
                  <Settings />
                </Button>
              ) : null}
            </div>
          </div>

          {rawDetail ? (
            <div className="border-t border-border/60 bg-secondary/25 px-4 py-2.5 @[360px]:px-5">
              <div className="flex items-center gap-2">
                <i
                  aria-hidden
                  className={cn("size-1.5 shrink-0 rounded-full", retrying ? "bg-warn" : "bg-destructive")}
                />
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {t("plugins:error.detailsTitle")}
                </span>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  data-plugin-error-details=""
                  title={detailsToggleLabel}
                  aria-label={detailsToggleLabel}
                  aria-expanded={expanded}
                  onClick={() => setExpanded((open) => !open)}
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  <ChevronDown
                    className={cn(
                      "size-3.5 transition-[transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft) motion-reduce:transition-none",
                      expanded && "rotate-180",
                    )}
                  />
                </Button>
              </div>

              {expanded ? (
                <pre className="mt-2 mb-0 max-h-36 animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-y-auto rounded-lg bg-background/80 px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground shadow-[inset_0_0_0_1px_var(--border)] select-text motion-reduce:animate-none">
                  {rawDetail}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
