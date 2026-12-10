import { Check, Pin, SquarePen } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useDesktopCards, usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { isDesktop } from "../../lib/platform.ts";
import { isLive } from "../../plugins/plugin-panels.ts";
import { Tip } from "../tooltip.tsx";
import { getPluginPanels, panelMeta, subscribePluginPanels } from "./panels.ts";
import { useShell } from "./shell-context.ts";

/**
 * 页面右下角统一悬浮操作栏（product.md 第 80 条）：
 * 平时极淡虚化退居右下角不打扰阅读，鼠标移入或聚焦时立刻清晰浮现（纯 opacity + transform，08-motion §1）。
 * 首页提供「编辑首页 / 完成」+「固定到桌面」；其余面板提供「固定到桌面」（插件若声明专属桌面卡片则直接开关该卡片）。
 */
export function PageCornerActions({ id }: { id: string }) {
  const { t } = useT();
  const { pins, homeEdit } = useShell();
  const { plugins } = usePlugins();
  const cards = useDesktopCards();
  useSyncExternalStore(subscribePluginPanels, getPluginPanels);

  // 固定到桌面、桌面卡片、编辑首页（打开组件库窗口）只在客户端有意义（docs/adr-024 §3）
  if (!isDesktop) return null;

  const isHome = id === "home";
  const editing = isHome && homeEdit.editing;
  const pluginId = panelMeta(id)?.plugin?.id;
  const pluginInfo = pluginId ? plugins.find((p) => p.manifest.id === pluginId && isLive(p)) : undefined;
  const desktopCard = pluginInfo?.manifest.desktop[0];

  const pinOn =
    pluginId && desktopCard ? cards.open.includes(`${pluginId}.${desktopCard.id}`) : pins.pinned.includes(id);
  const pinLabel = t(pinOn ? "shell:pin.unpin" : "shell:pin.pin");
  const editLabel = t(editing ? "shell:home.done" : "shell:home.edit");

  const togglePin = () => {
    if (pluginId && desktopCard) {
      cards.set(pluginId, desktopCard.id, !pinOn);
      return;
    }
    if (pinOn) pins.unpin(id);
    else pins.pin(id);
  };

  return (
    <div
      className={cn(
        "absolute right-[max(0.875rem,var(--safe-right))] bottom-[max(0.875rem,var(--safe-bottom))] z-30 flex items-center gap-1 rounded-full bg-popover p-1 shadow-dialog ring-1 ring-border transition-[opacity,transform,translate,scale] duration-(--dur-2) ease-out-soft",
        editing
          ? "scale-100 opacity-95 hover:opacity-100"
          : "scale-[0.95] opacity-65 hover:scale-100 hover:opacity-100 focus-within:scale-100 focus-within:opacity-100 motion-reduce:scale-100",
      )}
    >
      {isHome ? (
        <Tip label={editLabel} side="top">
          <Button
            variant={editing ? "default" : "ghost"}
            size="icon"
            className={cn(
              "size-8 rounded-full",
              !editing && "text-foreground/85 hover:bg-foreground/12 hover:text-foreground",
            )}
            aria-pressed={editing}
            aria-label={editLabel}
            onClick={() => homeEdit.setEditing(!editing)}
          >
            {editing ? <Check /> : <SquarePen />}
          </Button>
        </Tip>
      ) : null}
      <Tip label={pinLabel} side="top">
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            "size-8 rounded-full",
            pinOn
              ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover"
              : "text-foreground/85 hover:bg-foreground/12 hover:text-foreground",
          )}
          aria-pressed={pinOn}
          aria-label={pinLabel}
          onClick={togglePin}
        >
          <Pin fill={pinOn ? "currentColor" : "none"} />
        </Button>
      </Tip>
    </div>
  );
}
