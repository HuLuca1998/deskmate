import { Tooltip } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { normalizeTip, TIP_COLLISION_PADDING, TIP_DELAY, TIP_SIDE_OFFSET, TIP_TIMEOUT } from "./tooltip.ts";

export type TipSide = "top" | "bottom" | "left" | "right";
export type TipAlign = "start" | "center" | "end";

export interface TipGroupProps {
  children: ReactNode;
  /** 首个提示延迟（ms），默认 420ms */
  delay?: number;
  /** 组内相邻按钮零延迟切换窗口（ms），默认 400ms */
  timeout?: number;
}

/**
 * 悬停提示延迟组（基于 Base UI Tooltip.Provider）：
 * 同一组内首个按钮悬停延迟出现，随后移到相邻按钮立刻切换且跳过进场动画（data-instant）。
 * 已在应用根部（main.tsx）挂载一层，工具栏或独立弹层可按需套用独立分组。
 */
export function TipGroup({ children, delay = TIP_DELAY, timeout = TIP_TIMEOUT }: TipGroupProps) {
  return (
    <Tooltip.Provider delay={delay} closeDelay={0} timeout={timeout}>
      {children}
    </Tooltip.Provider>
  );
}

export interface TipProps {
  /** 提示文案；空或 undefined 时直接原样返回 children，不挂载提示 */
  label: string | undefined;
  /** 可选快捷键（如 ⌘1、⌥5、Esc），在提示右侧以等宽徽章展示 */
  shortcut?: string;
  /** 首选弹出方向，遇视口边缘自动翻转防遮挡 */
  side?: TipSide;
  align?: TipAlign;
  /** 与触发元素的间距（px），默认 6px */
  sideOffset?: number;
  /** 禁用提示（例如下拉菜单已展开时隐藏按钮提示，避免双浮层叠压） */
  disabled?: boolean;
  /** 触发元素（单个 ReactElement，经 Base UI render prop 直接复用不增 DOM 包裹层） */
  children: ReactElement;
  className?: string;
}

/**
 * 全应用统一的悬停提示组件（docs/rules/06-ui.md §5.6）：
 * - 替换浏览器原生 title（触发按钮仍保留 aria-label）；
 * - 从触发点展开（transform-origin: var(--transform-origin)），进场 --dur-2，退场 × 0.6；
 * - 组内切换零延迟零动画（data-instant），键盘聚焦同样触发，点击后自动收起；
 * - 不遮挡触发按钮、自动避让视口边缘。
 */
export function Tip({
  label,
  shortcut,
  side = "top",
  align = "center",
  sideOffset = TIP_SIDE_OFFSET,
  disabled = false,
  children,
  className,
}: TipProps) {
  const normalized = normalizeTip(label, shortcut);
  if (!normalized) return children;
  return (
    <Tooltip.Root disabled={disabled}>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionPadding={TIP_COLLISION_PADDING}
          className="pointer-events-none isolate z-[70] outline-none"
        >
          <Tooltip.Popup
            data-slot="tooltip-popup"
            className={cn(
              "dm-tooltip pointer-events-none inline-flex max-w-64 items-center gap-1.5 rounded-md bg-popover px-2 py-1 text-xs leading-snug font-medium text-popover-foreground shadow-tile ring-1 ring-border-strong",
              className,
            )}
          >
            <span className="min-w-0 break-words">{normalized.text}</span>
            {normalized.shortcut ? (
              <kbd className="inline-flex h-4 shrink-0 items-center rounded bg-secondary px-1 font-mono text-caption leading-none text-muted-foreground ring-1 ring-inset ring-border">
                {normalized.shortcut}
              </kbd>
            ) : null}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
