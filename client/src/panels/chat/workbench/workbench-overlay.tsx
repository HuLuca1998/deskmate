import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Dock } from "../../../../../server/src/contract/workbench.ts";
import { Tip } from "../../../components/tooltip.tsx";
import { useT } from "../../../i18n/use-t.ts";
import { DUR, exit } from "../../../lib/motion.ts";
import { reducedMotion } from "../../../lib/reduced-motion.ts";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import { ViewPaneBody } from "./view-pane.tsx";
import type { SessionView } from "./views.ts";
import { ViewPicker } from "./workbench-bar.tsx";

/**
 * 中等宽度（或对话让不出停靠空间时）的盖层视图（任务 F 第 14 条）：
 * 从该视图对应的停靠边（左 / 右 / 下）滑入盖在对话上，点暗色遮罩或按 Esc 收回。
 * 进出动画只动 transform 和 opacity（硬规矩 5，docs/rules/08-motion.md §1、§3）。
 */

export interface OverlayState {
  view: SessionView;
  dock: Dock;
  size: number;
}

interface WorkbenchOverlayProps {
  session: string;
  project: string;
  overlay: OverlayState | null;
  /** 标题栏「+」：挑别的视图换进这个盖层 */
  views: readonly SessionView[];
  onPick(key: string): void;
  onClose(): void;
}

const SLIDE_CLOSED: Record<Dock, string> = {
  left: "-translate-x-full",
  right: "translate-x-full",
  bottom: "translate-y-full",
};

const EDGE_POS: Record<Dock, string> = {
  left: "inset-y-0 left-0 border-r border-border-strong",
  right: "inset-y-0 right-0 border-l border-border-strong",
  bottom: "inset-x-0 bottom-0 border-t border-border-strong",
};

export function WorkbenchOverlay({ session, project, overlay, views, onPick, onClose }: WorkbenchOverlayProps) {
  const { t } = useT();
  // 留住上一份内容，让退场动画（--dur-3 × 0.6）播完再卸载
  const [rendered, setRendered] = useState<OverlayState | null>(overlay);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (overlay) {
      setRendered(overlay);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setShown(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setShown(false);
    const delay = exit(reducedMotion() ? DUR[1] : DUR[3]) + 20;
    const timer = setTimeout(() => setRendered(null), delay);
    return () => clearTimeout(timer);
  }, [overlay]);

  useEffect(() => {
    if (!overlay) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [overlay, onClose]);

  if (!rendered) return null;

  const { view, dock, size } = rendered;
  const Icon = pluginIcon(view.icon);
  const title = t(view.titleKey);
  const style = dock === "bottom" ? { height: size } : { width: size };

  return (
    <div
      data-workbench-overlay={view.key}
      data-overlay-dock={dock}
      data-overlay-open={shown ? "true" : "false"}
      className={cn("absolute inset-0 z-20 overflow-hidden", !overlay && "pointer-events-none")}
    >
      <button
        type="button"
        tabIndex={-1}
        data-workbench-scrim=""
        aria-label={t("chat:workbench.closeOverlay")}
        onClick={onClose}
        className={cn(
          "absolute inset-0 bg-[var(--scrim)] transition-opacity",
          shown
            ? "opacity-100 duration-(--dur-2) ease-(--ease-out-soft)"
            : "opacity-0 [transition-duration:calc(var(--dur-2)*0.6)] ease-in",
        )}
      />
      <aside
        aria-label={title}
        style={style}
        className={cn(
          "absolute flex flex-col bg-surface-tool shadow-dialog will-change-transform transition-[opacity,transform,translate,scale]",
          EDGE_POS[dock],
          shown
            ? "translate-x-0 translate-y-0 opacity-100 duration-(--dur-3) ease-(--ease-out-soft)"
            : cn(
                SLIDE_CLOSED[dock],
                "opacity-0 [transition-duration:calc(var(--dur-3)*0.6)] ease-in motion-reduce:translate-x-0 motion-reduce:translate-y-0",
              ),
        )}
      >
        <header className="flex h-8 shrink-0 items-center justify-between gap-2 bg-surface-tool pr-1 pl-2.5 shadow-[inset_0_-1px_0_var(--border)]">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground/90">
            <Icon className="size-3.5 shrink-0 opacity-80" aria-hidden />
            <span className="truncate">{title}</span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <ViewPicker views={views} isOpen={(key) => key === view.key} onPick={onPick} />
            <Tip label={t("common:close")} shortcut="Esc" side="bottom">
              <Button
                variant="ghost"
                size="icon-xs"
                className="dm-touch-target size-6 rounded-sm text-muted-foreground opacity-70 hover:bg-secondary hover:text-foreground hover:opacity-100"
                aria-label={t("shell:closePanel", { name: title })}
                onClick={onClose}
              >
                <X className="size-3.5" />
              </Button>
            </Tip>
          </div>
        </header>
        <div className="min-h-0 flex-1">
          <ViewPaneBody session={session} project={project} view={view} />
        </div>
      </aside>
    </div>
  );
}
