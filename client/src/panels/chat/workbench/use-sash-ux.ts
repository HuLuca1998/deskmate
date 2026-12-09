import type { DockviewApi } from "dockview-react";
import { type RefObject, useEffect, useState } from "react";
import { type Dock, WORKBENCH_CHAT } from "../../../../../server/src/contract/workbench.ts";
import { defaultSideSize, detectMinClamp, dockOf, sashDock } from "./slots.ts";

/**
 * 工作台分隔缝的交互增强（任务 B 第 4–6 条）：
 * 1. 拖动中给当前分隔缝加 data-resizing 保持主题色高亮；
 * 2. 拖到比视图/对话保底还小时检测指针超拉，加 data-clamped 并返回提示位置（气泡提示「已到最小尺寸」）；
 * 3. 双击分隔缝将这一边恢复为 slots.ts 定义的默认大小。
 */

export interface ClampHint {
  x: number;
  y: number;
}

interface SashUxOptions {
  host: RefObject<HTMLDivElement | null>;
  apiRef: RefObject<DockviewApi | undefined>;
  onResetSlot(dock: Dock, size: number): void;
}

function orientationOf(sash: HTMLElement): "horizontal" | "vertical" {
  const split = sash.closest(".dv-split-view-container");
  return split?.classList.contains("dv-vertical") ? "vertical" : "horizontal";
}

function groupForDock(api: DockviewApi, dock: Dock) {
  const chat = api.getPanel(WORKBENCH_CHAT);
  if (!chat) return undefined;
  const chatBox = chat.api.group.element.getBoundingClientRect();
  for (const panel of api.panels) {
    if (panel.id === WORKBENCH_CHAT) continue;
    if (dockOf(panel.api.group.element.getBoundingClientRect(), chatBox) === dock) return panel.group;
  }
  return undefined;
}

export function useSashUx({ host, apiRef, onResetSlot }: SashUxOptions): ClampHint | null {
  const [clampHint, setClampHint] = useState<ClampHint | null>(null);

  useEffect(() => {
    const el = host.current;
    if (!el) return;

    let activeSash: HTMLElement | null = null;
    let activeDock: Dock | undefined;
    let activeOrientation: "horizontal" | "vertical" = "horizontal";

    const clearDrag = () => {
      if (activeSash) {
        activeSash.removeAttribute("data-resizing");
        activeSash.removeAttribute("data-clamped");
        activeSash = null;
      }
      activeDock = undefined;
      setClampHint(null);
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(".dv-sash") : null;
      if (!target || !el.contains(target)) return;
      const api = apiRef.current;
      const chat = api?.getPanel(WORKBENCH_CHAT);
      if (!api || !chat) return;
      activeSash = target;
      activeOrientation = orientationOf(target);
      activeDock = sashDock(
        target.getBoundingClientRect(),
        chat.api.group.element.getBoundingClientRect(),
        activeOrientation,
      );
      target.setAttribute("data-resizing", "true");
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!activeSash || !activeDock) return;
      const api = apiRef.current;
      const chat = api?.getPanel(WORKBENCH_CHAT);
      const group = api ? groupForDock(api, activeDock) : undefined;
      if (!api || !chat || !group) return;
      const sashRect = activeSash.getBoundingClientRect();
      const chatRect = chat.api.group.element.getBoundingClientRect();
      const groupRect = group.element.getBoundingClientRect();
      const isVertical = activeOrientation === "vertical";
      const clamped = detectMinClamp({
        dock: activeDock,
        pointerPos: isVertical ? event.clientY : event.clientX,
        sashCenter: isVertical ? sashRect.top + sashRect.height / 2 : sashRect.left + sashRect.width / 2,
        viewSize: isVertical ? groupRect.height : groupRect.width,
        chatSize: isVertical ? chatRect.height : chatRect.width,
      });
      activeSash.toggleAttribute("data-clamped", clamped);
      if (clamped) {
        const hostRect = el.getBoundingClientRect();
        setClampHint({
          x: Math.max(72, Math.min(hostRect.width - 72, sashRect.left + sashRect.width / 2 - hostRect.left)),
          y: Math.max(24, Math.min(hostRect.height - 24, sashRect.top + sashRect.height / 2 - hostRect.top)),
        });
      } else {
        setClampHint(null);
      }
    };

    const onDoubleClick = (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(".dv-sash") : null;
      if (!target || !el.contains(target)) return;
      const api = apiRef.current;
      const chat = api?.getPanel(WORKBENCH_CHAT);
      if (!api || !chat) return;
      const orientation = orientationOf(target);
      const dock = sashDock(
        target.getBoundingClientRect(),
        chat.api.group.element.getBoundingClientRect(),
        orientation,
      );
      if (!dock) return;
      const group = groupForDock(api, dock);
      if (!group) return;
      const chatRect = chat.api.group.element.getBoundingClientRect();
      const groupRect = group.element.getBoundingClientRect();
      // 参照尺寸取这一边和对话的合并跨度，保证复位到 slots.ts 约定的默认大小且不挤破对话保底
      const combined = {
        width: dock === "bottom" ? el.clientWidth : chatRect.width + groupRect.width,
        height: dock === "bottom" ? chatRect.height + groupRect.height : el.clientHeight,
      };
      const size = defaultSideSize(dock, combined);
      group.api.setSize(dock === "bottom" ? { height: size } : { width: size });
      onResetSlot(dock, size);
    };

    el.addEventListener("pointerdown", onPointerDown);
    el.addEventListener("dblclick", onDoubleClick);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", clearDrag);
    window.addEventListener("pointercancel", clearDrag);
    return () => {
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("dblclick", onDoubleClick);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", clearDrag);
      window.removeEventListener("pointercancel", clearDrag);
      clearDrag();
    };
  }, [host, apiRef, onResetSlot]);

  return clampHint;
}
