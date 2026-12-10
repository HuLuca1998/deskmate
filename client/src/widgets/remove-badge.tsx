import { Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { Tip } from "../components/tooltip.tsx";

/**
 * 编辑时组件左上角的减号（product.md 第 50 条）：骑在外角上，不压住内容；
 * 进出走可打断 CSS transition（motion.css `.dm-edit-badge`），快速进出编辑态从当前状态就地反向收回。
 * 组件格和「已停用」的淡格子共用这一个。
 */
export function RemoveBadge({ label, leaving, onRemove }: { label: string; leaving?: boolean; onRemove(): void }) {
  return (
    <Tip label={label} disabled={leaving}>
      <button
        type="button"
        data-edit-badge="remove"
        data-leaving={leaving ? "" : undefined}
        tabIndex={leaving ? -1 : undefined}
        className={cn(
          "dm-press-icon dm-edit-badge absolute -top-1.5 -left-1.5 z-10 grid size-[22px] place-items-center rounded-full bg-foreground text-background shadow-(--shadow-badge) hover:scale-[1.16]",
        )}
        aria-label={label}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onRemove}
      >
        <Minus className="size-[11px]" strokeWidth={2.6} />
      </button>
    </Tip>
  );
}
