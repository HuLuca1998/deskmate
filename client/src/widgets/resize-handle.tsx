import { useRef } from "react";
import { cn } from "@/lib/utils";
import { Tip } from "../components/tooltip.tsx";
import type { CellSize } from "../panels/home/grid.ts";

/** 一格加缝的基准步进（44 + 8 = 52），用来把鼠标位移换算成目标格数 */
const CELL_STEP = 52;
/** 拖动超过这个像素才算拉拽缩放，没超过松手则顺次切尺寸 */
const DRAG_THRESHOLD = 5;

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  startW: number;
  startH: number;
  scale: number;
  dragged: boolean;
}

/**
 * 编辑态右下角的弧形缩放手柄（仿 macOS 控制中心编辑手柄，product.md 第 77 条）：
 * 贴在组件右下圆角外缘；按住拖动按目标尺寸吸附到最近的可用尺寸，单点顺次切换尺寸。
 * 进出编辑的弹出/淡出与左上角减号保持一致（只动 transform / opacity，docs/rules/08-motion.md §1、§3）。
 */
export function ResizeHandle({
  label,
  size,
  leaving,
  onResize,
  onCycleSize,
}: {
  label: string;
  size: CellSize;
  leaving?: boolean;
  onResize(targetW: number, targetH: number): void;
  onCycleSize(): void;
}) {
  const dragRef = useRef<DragState | null>(null);

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    const scale = Number(event.currentTarget.closest<HTMLElement>("[data-scale]")?.dataset.scale ?? "1") || 1;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startW: size.w,
      startH: size.h,
      scale,
      dragged: false,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const dx = (event.clientX - drag.startX) / drag.scale;
    const dy = (event.clientY - drag.startY) / drag.scale;
    if (!drag.dragged && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    drag.dragged = true;
    onResize(Math.max(1, drag.startW + dx / CELL_STEP), Math.max(1, drag.startH + dy / CELL_STEP));
  };

  const finish = (event: React.PointerEvent<HTMLButtonElement>, fireClick: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (fireClick && !drag.dragged) onCycleSize();
  };

  return (
    <Tip label={label} disabled={leaving}>
      <button
        type="button"
        tabIndex={leaving ? -1 : undefined}
        className={cn(
          "dm-press-icon absolute -right-1.5 -bottom-1.5 z-10 grid size-6 cursor-nwse-resize touch-none place-items-center text-foreground/95 outline-none hover:scale-[1.14] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          leaving
            ? "pointer-events-none animate-[dm-pop-out_calc(var(--dur-2)*0.6)_ease-in_forwards]"
            : "animate-[dm-pop-in_var(--dur-3)_var(--ease-pop)_backwards]",
        )}
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finish(event, true)}
        onPointerCancel={(event) => finish(event, false)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onCycleSize();
          }
        }}
      >
        <svg
          viewBox="0 0 20 20"
          className="size-[18px] drop-shadow-[0_1px_2.5px_color-mix(in_srgb,var(--background)_75%,transparent)]"
          fill="none"
          aria-hidden
        >
          <path d="M16 5.5A10.5 10.5 0 0 1 5.5 16" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" />
        </svg>
      </button>
    </Tip>
  );
}
