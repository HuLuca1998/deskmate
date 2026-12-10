import { LoaderCircle, RotateCw, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Tip } from "../../../components/tooltip.tsx";
import { usePlugins } from "../../../hooks/use-plugins.ts";
import { useT } from "../../../i18n/use-t.ts";
import { inClient } from "../../../lib/platform.ts";
import { PluginErrorPanel } from "../../../plugins/plugin-error-panel.tsx";
import { PluginFrame } from "../../../plugins/plugin-frame.tsx";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import { isErrored } from "../../../plugins/plugin-panels.ts";
import { type SessionView, viewOpenKey, viewSrc } from "./views.ts";

/**
 * 会话工作台单个工具视图的内容区（停靠面板、中等宽度盖层、手机全屏页共用）：
 * - 底色落在 L1（bg-surface-tool，介于菜单 L0 与对话 L2 之间），深浅主题下都能同时与菜单和对话拉出层次；
 * - 加载中显示柔和转圈提示，出错或超时提供重试按钮，插件进程崩溃复用 PluginErrorPanel；
 * - 浏览器端遇到 deskmate-plugin:// 页面时给出清晰说明而不是一块空白（adr-024 §4）。
 */

const LOAD_TIMEOUT_MS = 8000;

interface ViewPaneBodyProps {
  session: string;
  project: string;
  view: SessionView;
  className?: string;
}

export function ViewPaneBody({ session, project, view, className }: ViewPaneBodyProps) {
  const { t } = useT();
  const { plugins } = usePlugins();
  const pluginInfo = plugins.find((p) => p.manifest.id === view.plugin);
  const name = t(view.titleKey);
  const Icon = pluginIcon(view.icon);
  const src = viewSrc(view, session, project);
  // 看的是「真在客户端里」，不是按哪种外壳来画：仿客户端外壳的浏览器照样加载不了插件的协议
  const webPluginUnsupported = !inClient && src.startsWith("deskmate-plugin:");

  const [loadState, setLoadState] = useState<"loading" | "ready" | "error" | "timeout">("loading");
  const [attempt, setAttempt] = useState(0);
  const frameKey = `${src}#${attempt}`;

  useEffect(() => {
    if (!frameKey || webPluginUnsupported || (pluginInfo && isErrored(pluginInfo))) return;
    setLoadState("loading");
    const timer = setTimeout(() => {
      setLoadState((now) => (now === "loading" ? "timeout" : now));
    }, LOAD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [frameKey, webPluginUnsupported, pluginInfo]);

  const onLoadChange = useCallback((state: "loading" | "ready" | "error") => {
    setLoadState(state);
  }, []);

  if (pluginInfo && isErrored(pluginInfo)) {
    return (
      <div
        data-workbench-view={view.key}
        data-workbench-state="plugin-error"
        className={cn("h-full bg-surface-tool", className)}
      >
        <PluginErrorPanel pluginId={view.plugin} error={pluginInfo.error} retryAt={pluginInfo.retryAt} />
      </div>
    );
  }

  if (webPluginUnsupported) {
    return (
      <div
        data-workbench-view={view.key}
        data-workbench-state="web-unavailable"
        className={cn(
          "flex h-full animate-[wb-view-in_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col items-center justify-center gap-2.5 bg-surface-tool px-5 text-center",
          className,
        )}
      >
        <span className="grid size-10 place-items-center rounded-xl bg-secondary text-muted-foreground ring-1 ring-border/80">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="space-y-1">
          <p className="m-0 text-xs font-medium text-foreground">{t("chat:workbench.webUnavailable")}</p>
          <p className="m-0 text-caption text-muted-foreground">{t("chat:workbench.webUnavailableHint")}</p>
        </div>
      </div>
    );
  }

  const failed = loadState === "error" || loadState === "timeout";
  const retryLabel = t("chat:workbench.retry");

  return (
    <div
      data-workbench-view={view.key}
      data-workbench-state={loadState}
      className={cn(
        "relative h-full animate-[wb-view-in_var(--dur-2)_var(--ease-out-soft)_backwards] bg-surface-tool",
        className,
      )}
    >
      {!failed ? (
        <PluginFrame
          key={`${src}#${attempt}`}
          plugin={view.plugin}
          src={src}
          openKey={viewOpenKey(session, view.key)}
          title={name}
          onLoadChange={onLoadChange}
          className="size-full"
        />
      ) : null}

      {loadState === "loading" ? (
        <div
          aria-live="polite"
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-surface-tool text-muted-foreground"
        >
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
          <span className="text-caption">{t("chat:workbench.loading", { name })}</span>
        </div>
      ) : null}

      {failed ? (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface-tool px-5 text-center"
        >
          <span className="grid size-9 place-items-center rounded-xl bg-destructive-soft text-destructive ring-1 ring-destructive-border">
            <TriangleAlert className="size-4" aria-hidden />
          </span>
          <p className="m-0 text-xs font-medium text-foreground">
            {t(loadState === "timeout" ? "chat:workbench.loadTimeout" : "chat:workbench.loadFailed", { name })}
          </p>
          <Tip label={retryLabel}>
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label={retryLabel}
              onClick={() => setAttempt((n) => n + 1)}
              className="dm-touch-target rounded-md"
            >
              <RotateCw />
            </Button>
          </Tip>
        </div>
      ) : null}
    </div>
  );
}
