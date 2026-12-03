import type { RefObject } from "react";
import type { WidgetRegistry } from "../../widgets/registry.ts";
import { WidgetTile } from "../../widgets/widget-tile.tsx";
import type { Cell } from "./edit-grid.ts";
import type { GridSpec, HomeItem } from "./grid.ts";

/** 编辑时空着的格子：虚线框、中间一个小点，淡入；退出编辑时（leaving）淡出缩小（product.md 第 48、51 条） */
export function Slots({ cells, leaving }: { cells: readonly Cell[]; leaving?: boolean }) {
  return (
    <>
      {cells.map(({ x, y }) => (
        <i
          key={`${x}-${y}`}
          aria-hidden
          className={`relative ${leaving ? "animate-[dm-pop-out_calc(var(--dur-2)*0.6)_ease-in_forwards]" : "animate-[dm-slot-in_var(--dur-2)_var(--ease-out-soft)_backwards]"} rounded-[calc(var(--tile-radius)*0.55)] border border-dashed border-foreground/20 bg-foreground/[0.02] after:absolute after:top-1/2 after:left-1/2 after:size-[3px] after:-translate-1/2 after:rounded-full after:bg-foreground/20 motion-reduce:animate-none`}
          style={{ gridColumn: x + 1, gridRow: y + 1 }}
        />
      ))}
    </>
  );
}

const size = (n: number, grid: GridSpec) => n * grid.cell + (n - 1) * grid.gap;

/** 「放在这里」的框：在格子之间滑（只动 transform），放不下时变成危险色（data-bad） */
export function DropFrame({
  item,
  grid,
  frameRef,
}: {
  item: HomeItem;
  grid: GridSpec;
  frameRef: RefObject<HTMLDivElement | null>;
}) {
  const step = grid.cell + grid.gap;
  return (
    <div
      ref={frameRef}
      aria-hidden
      className="pointer-events-none absolute top-0 left-0 z-10 rounded-tile border-2 border-dashed border-primary bg-primary/10 shadow-[0_0_20px_color-mix(in_srgb,var(--primary)_18%,transparent)] transition-transform duration-(--dur-1) ease-out-soft data-[bad]:border-destructive data-[bad]:bg-destructive/10 motion-reduce:transition-none"
      style={{
        width: size(item.w, grid),
        height: size(item.h, grid),
        transform: `translate(${item.x * step}px, ${item.y * step}px)`,
      }}
    />
  );
}

/**
 * 在这一处里拖着换位置时：放置框和跟着鼠标的影子。
 * 两个都摆在 (0,0)，位置只写在 transform 上，由 useTileDrag 每一帧改。
 */
export function DragLayer({
  item,
  registry,
  grid,
  ghostRef,
  frameRef,
}: {
  item: HomeItem;
  registry: WidgetRegistry;
  grid: GridSpec;
  ghostRef: RefObject<HTMLDivElement | null>;
  frameRef: RefObject<HTMLDivElement | null>;
}) {
  const spec = registry.get(item.widget);
  const step = grid.cell + grid.gap;
  return (
    <>
      <DropFrame item={item} grid={grid} frameRef={frameRef} />
      <div
        ref={ghostRef}
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 z-20 grid origin-center drop-shadow-[0_20px_34px_var(--lift-shadow)]"
        style={{
          width: size(item.w, grid),
          height: size(item.h, grid),
          gridTemplateColumns: `repeat(${item.w}, ${grid.cell}px)`,
          gridTemplateRows: `repeat(${item.h}, ${grid.cell}px)`,
          gap: grid.gap,
          transform: `translate(${item.x * step}px, ${item.y * step}px)`,
        }}
      >
        {spec ? <WidgetTile spec={spec} item={{ ...item, x: 0, y: 0 }} order={0} preview /> : null}
      </div>
    </>
  );
}
