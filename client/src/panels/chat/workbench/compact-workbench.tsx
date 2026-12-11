import { Info, MessageSquare } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Tip } from "../../../components/tooltip.tsx";
import { useT } from "../../../i18n/use-t.ts";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import { dropWaiting, registerWorkbench } from "./bus.ts";
import { ViewPaneBody } from "./view-pane.tsx";
import type { SessionView } from "./views.ts";
import type { WorkbenchControls } from "./workbench.tsx";

/**
 * 手机 / 窄屏（宽度 < COMPACT_WIDTH）下的会话工作台（docs/adr-024 §3，任务 G 第 18–19 条）：
 * - 不停靠、不拖放、不挂里层 dockview；
 * - 顶上一排可横向滚动的切换栏：对话 / 文件 / 预览 / Git… + 环境信息按钮，所有点击目标 >= 44×44px；
 * - 切到视图时，视图整屏盖在对话上（对话保持挂载，滚动位置与输入框内容不丢）；按 Esc 或点「对话」切回。
 */

interface CompactWorkbenchProps {
  session: string;
  project: string;
  views: readonly SessionView[];
  controls: { current: WorkbenchControls | undefined };
  onOpenChange(open: ReadonlySet<string>): void;
  envOpen: boolean;
  onToggleEnv(): void;
  extraAction?: ReactNode;
  children: ReactNode;
}

export function CompactWorkbench({
  session,
  project,
  views,
  controls,
  onOpenChange,
  envOpen,
  onToggleEnv,
  extraAction,
  children,
}: CompactWorkbenchProps) {
  const { t } = useT();
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const activeKeyRef = useRef<string | null>(null);
  activeKeyRef.current = activeKey;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;

  const select = useCallback((next: string | null) => {
    activeKeyRef.current = next;
    setActiveKey(next);
    onOpenChangeRef.current(next ? new Set([next]) : new Set());
  }, []);

  useEffect(() => {
    if (activeKey && !views.some((v) => v.key === activeKey)) select(null);
  }, [activeKey, views, select]);

  useEffect(() => {
    controls.current = {
      toggle: (key) => select(activeKeyRef.current === key ? null : key),
      reset: () => select(null),
    };
    const off = registerWorkbench(session, {
      show: (key) => {
        if (!views.some((v) => v.key === key)) return false;
        select(key);
        return true;
      },
      showing: (key) => activeKeyRef.current === key,
    });
    return () => {
      controls.current = undefined;
      off();
      dropWaiting(session);
    };
  }, [controls, session, views, select]);

  useEffect(() => {
    if (!activeKey) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      select(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeKey, select]);

  const activeView = activeKey ? views.find((v) => v.key === activeKey) : undefined;

  return (
    <div data-workbench-compact="" className="flex min-h-0 flex-1 flex-col">
      <div
        role="tablist"
        aria-label={t("chat:workbench.more")}
        data-workbench-switcher=""
        className="flex shrink-0 items-center gap-1 border-b border-border-strong bg-surface-tool px-1.5 py-0.5"
      >
        <div className="flex min-w-0 flex-1 touch-pan-x items-center gap-1 overflow-x-auto overscroll-x-contain pr-4 [mask-image:linear-gradient(to_right,black_calc(100%-16px),transparent)]">
          <button
            type="button"
            role="tab"
            aria-selected={activeKey === null}
            data-workbench-tab="chat"
            onClick={() => select(null)}
            className={cn(
              "dm-press inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
              activeKey === null
                ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <MessageSquare className="size-3.5 shrink-0" aria-hidden />
            <span>{t("chat:workbench.chatTab")}</span>
          </button>
          {views.map((view) => {
            const Icon = pluginIcon(view.icon);
            const name = t(view.titleKey);
            const selected = activeKey === view.key;
            return (
              <button
                key={view.key}
                type="button"
                role="tab"
                aria-selected={selected}
                data-workbench-tab={view.key}
                onClick={() => select(selected ? null : view.key)}
                className={cn(
                  "dm-press inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  selected
                    ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                <Icon className="size-3.5 shrink-0" aria-hidden />
                <span>{name}</span>
              </button>
            );
          })}
        </div>
        {extraAction}
        <Tip label={t("chat:env.title")} side="bottom" disabled={envOpen}>
          <Button
            data-chat-env=""
            variant="ghost"
            size="icon"
            aria-label={t("chat:env.title")}
            aria-pressed={envOpen}
            onClick={onToggleEnv}
            className={cn(
              "size-11 shrink-0 rounded-lg",
              envOpen
                ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground",
            )}
          >
            <Info className="size-4" />
          </Button>
        </Tip>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
        {activeView ? (
          <div
            data-workbench-sheet={activeView.key}
            className="absolute inset-0 z-10 flex flex-col bg-surface-tool animate-[wb-view-in_var(--dur-2)_var(--ease-out-soft)_backwards]"
          >
            <ViewPaneBody session={session} project={project} view={activeView} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
