import { Collapsible } from "@base-ui/react/collapsible";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface CollapseProps {
  /** 是否展开；收起后经退场过渡卸载出 DOM 与无障碍树 */
  open: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * 公共展开收起容器（基于 Base UI Collapsible）：
 * - 展开与收起均走 CSS transition（见 index.css `.dm-collapse`），中途再次点击从当前高度反向收回，不跳不重播；
 * - 收起瞬间即挂 inert + aria-hidden 移出键盘焦点与无障碍树，退场结束后由 Base UI 卸载 DOM；
 * - 高度过渡属硬规矩 5 例外（docs/rules/08-motion.md §1），展开到位后切回 auto，不裁切流式增长或嵌套展开；
 *   实测（2026-12-10，31 轮长对话工具组 3 开 3 关，75Hz 无头 Chromium）：中位 13.3–13.4ms、最长 14.3ms、slowFrames=0、waitMs 7.1–11.6ms；
 * - 调用方不要把纵向 padding / border / margin 写在 Collapse 上，应放在 children 内层，保证 0px 态不露缝。
 */
export function Collapse({ open, className, children }: CollapseProps) {
  return (
    <Collapsible.Root open={open} className="contents">
      <Collapsible.Panel
        data-slot="collapse-panel"
        aria-hidden={!open}
        inert={!open}
        className={cn("dm-collapse", className)}
      >
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

/** 展开箭头：收着朝右，展开转向下。尺寸、透明度由调用处给 */
export function OpenChevron({ open, className }: { open: boolean; className?: string }) {
  return (
    <ChevronRight
      aria-hidden
      className={cn(className, "transition-transform duration-(--dur-1)", open && "rotate-90")}
    />
  );
}
