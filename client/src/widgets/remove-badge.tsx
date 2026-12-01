import { Minus } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 编辑时组件左上角的减号（product.md 第 50 条）：骑在外角上，不压住内容；冒出来是弹出，
 * 退出编辑时（leaving）淡出缩小再卸载（docs/rules/08-motion.md §3：退场 = 进场 × 0.6，ease-in）。
 * 组件格和「已停用」的淡格子共用这一个。
 */
export function RemoveBadge({ label, leaving, onRemove }: { label: string; leaving?: boolean; onRemove(): void }) {
  return (
    <button
      type="button"
      tabIndex={leaving ? -1 : undefined}
      className={cn(
        "absolute -top-1.5 -left-1.5 z-10 grid size-[22px] place-items-center rounded-full bg-foreground text-background shadow-(--shadow-badge) transition-transform duration-(--dur-1) hover:scale-[1.16] active:scale-[0.88] motion-reduce:animate-none",
        leaving
          ? "pointer-events-none animate-[dm-pop-out_calc(var(--dur-2)*0.6)_ease-in_forwards]"
          : "animate-[dm-pop-in_var(--dur-3)_var(--ease-pop)_backwards]",
      )}
      title={label}
      aria-label={label}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onRemove}
    >
      <Minus className="size-[11px]" strokeWidth={2.6} />
    </button>
  );
}
