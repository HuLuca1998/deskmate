import { type RefObject, useEffect, useRef, useState } from "react";
import type { DragState } from "../../../../server/src/contract/drag.ts";
import { dragBus } from "../../lib/drag-bus.ts";
import { DUR } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { canGoOn, type WidgetRegistry } from "../../widgets/registry.ts";
import { type Cell, canPlace, cellNear } from "./edit-grid.ts";
import type { CellSize, GridSpec, HomeItem } from "./grid.ts";

/**
 * 接住从组件库拖过来的组件（contract/drag.ts）：首页和岛各用一份。
 * 主进程说鼠标在这一处（over）时，按鼠标在这个窗口里的位置换算到格子坐标，组件正中对着鼠标来对格子；
 * 「放在这里」的框只写 transform；放不下（被占、这一处不收这个组件）就变成危险色。
 * 松手时在这一处、放得下，就调 onDrop 自己放；新的那一格从小弹出来。
 */
export function useExternalDrop(opts: {
  place: "home" | "island";
  /** 按格子坐标排、可能整体缩放过的那一层（dataset.scale 是倍数，没有就是 1） */
  gridRef: RefObject<HTMLElement | null>;
  grid: GridSpec;
  items: readonly HomeItem[];
  registry: WidgetRegistry;
  onDrop(widget: string, size: CellSize, at: Cell): string | undefined;
  onStart?(): void;
}) {
  const [incoming, setIncoming] = useState<HomeItem | undefined>(undefined);
  const frameRef = useRef<HTMLDivElement>(null);
  const latest = useRef(opts);
  latest.current = opts;

  useEffect(() => {
    let target: { cell: Cell; valid: boolean } | undefined;
    const locate = (s: DragState) => {
      const { gridRef, grid, items, registry, place } = latest.current;
      const el = gridRef.current;
      if (!el) return undefined;
      const rect = el.getBoundingClientRect();
      const scale = Number(el.dataset.scale ?? "1") || 1;
      const width = s.w * grid.cell + (s.w - 1) * grid.gap;
      const height = s.h * grid.cell + (s.h - 1) * grid.gap;
      const left = (s.x - window.screenX - rect.left) / scale - width / 2;
      const top = (s.y - window.screenY - rect.top) / scale - height / 2;
      const size = { w: s.w, h: s.h };
      const cell = cellNear(left, top, size, grid);
      const spec = registry.get(s.widget);
      const valid = !!spec && canGoOn(spec, place, size) && canPlace(items, size, cell, grid);
      return { cell, valid };
    };
    return dragBus.subscribe((s) => {
      const { place, grid } = latest.current;
      if (s.phase === "start") latest.current.onStart?.();
      const here = s.over === place;
      if (s.phase === "end" || s.phase === "cancel") {
        const last = here ? locate(s) : undefined;
        setIncoming(undefined);
        target = undefined;
        if (s.phase === "end" && last?.valid) {
          const key = latest.current.onDrop(s.widget, { w: s.w, h: s.h }, last.cell);
          if (key && !reducedMotion()) {
            requestAnimationFrame(() =>
              latest.current.gridRef.current?.querySelector<HTMLElement>(`[data-key="${key}"]`)?.animate(
                [
                  { opacity: 0, transform: "scale(0.86)" },
                  { opacity: 1, transform: "none" },
                ],
                {
                  duration: DUR[3],
                  easing: "cubic-bezier(0.2, 0.9, 0.25, 1.06)",
                },
              ),
            );
          }
        }
        return;
      }
      if (!here) {
        if (target) setIncoming(undefined);
        target = undefined;
        return;
      }
      target = locate(s);
      if (!target) return;
      setIncoming((now) =>
        now?.widget === s.widget && now.w === s.w && now.h === s.h
          ? now
          : { key: "incoming", widget: s.widget, x: target?.cell.x ?? 0, y: target?.cell.y ?? 0, w: s.w, h: s.h },
      );
      const frame = frameRef.current;
      if (frame) {
        const step = grid.cell + grid.gap;
        frame.style.transform = `translate(${target.cell.x * step}px, ${target.cell.y * step}px)`;
        frame.toggleAttribute("data-bad", !target.valid);
      }
    });
  }, []);

  return { incoming, frameRef };
}
