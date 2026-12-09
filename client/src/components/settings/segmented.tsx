import type { ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

export interface SegOption<T extends string> {
  value: T;
  /** 用途：只有图标时写进悬停提示和无障碍标签 */
  label: string;
  /** 给了就只画图标（docs/rules/06-ui.md §5）；不给就画文字 */
  icon?: ReactNode;
}

/** 几选一：shadcn 的 ToggleGroup 只许选一个、不许全取消 */
export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: readonly SegOption<T>[];
  onChange(value: T): void;
}) {
  return (
    <ToggleGroup
      variant="outline"
      size="sm"
      spacing={0}
      aria-label={props.label}
      value={[props.value]}
      onValueChange={(values) => {
        const next = props.options.find((o) => values.includes(o.value));
        if (next && next.value !== props.value) props.onChange(next.value);
      }}
    >
      {props.options.map((option) => (
        <ToggleGroupItem
          key={option.value}
          value={option.value}
          title={option.label}
          aria-label={option.label}
          className={cn(
            "text-muted-foreground aria-pressed:bg-primary-soft aria-pressed:text-primary-text aria-pressed:hover:bg-primary-hover",
            option.icon ? "w-10" : "px-3",
          )}
        >
          {option.icon ?? option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
