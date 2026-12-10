import type { ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { Tip } from "../tooltip.tsx";

export interface SegOption<T extends string> {
  value: T;
  /** 用途：只有图标时写进悬停提示和无障碍标签 */
  label: string;
  /** 给了就只画图标（docs/rules/06-ui.md §5.3）；不给就画文字 */
  icon?: ReactNode;
}

/** 几选一分段控件（docs/rules/06-ui.md §5.3、§5.5）：统一高度 h-7（28px）、同心圆角与唯一强调选中态 */
export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: readonly SegOption<T>[];
  onChange(value: T): void;
}) {
  return (
    <ToggleGroup
      variant="default"
      size="sm"
      spacing={1}
      aria-label={props.label}
      value={[props.value]}
      onValueChange={(values) => {
        const next = props.options.find((o) => values.includes(o.value));
        if (next && next.value !== props.value) props.onChange(next.value);
      }}
      className="h-7 gap-0.5 rounded-md bg-secondary/70 p-0.5 ring-1 ring-inset ring-border"
    >
      {props.options.map((option) => {
        const item = (
          <ToggleGroupItem
            key={option.value}
            value={option.value}
            aria-label={option.label}
            className={cn(
              "dm-touch-target h-6 min-w-0 rounded-sm border-0 bg-transparent text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground aria-pressed:bg-primary-soft aria-pressed:text-primary-text aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary-border aria-pressed:hover:bg-primary-hover [&_svg]:size-3.5",
              option.icon ? "w-8 px-0" : "px-2.5",
            )}
          >
            {option.icon ?? option.label}
          </ToggleGroupItem>
        );
        return option.icon ? (
          <Tip key={option.value} label={option.label}>
            {item}
          </Tip>
        ) : (
          item
        );
      })}
    </ToggleGroup>
  );
}
