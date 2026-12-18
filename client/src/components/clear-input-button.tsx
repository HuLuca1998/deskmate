import { X } from "lucide-react";
import { Tip } from "./tooltip.tsx";

/** 输入框右端的清空叉：父级要 relative；tight 是矮一档的输入框（h-7），叉再靠边半格 */
export function ClearInputButton({ label, onClick, tight }: { label: string; onClick(): void; tight?: boolean }) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className={`dm-press-icon absolute top-1/2 ${tight ? "right-0.5" : "right-1"} grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring`}
      >
        <X className="size-3.5" />
      </button>
    </Tip>
  );
}
