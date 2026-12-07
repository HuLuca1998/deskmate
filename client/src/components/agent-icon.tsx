import { SquareTerminal } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AgentId } from "../../../server/src/contract/chat/views.ts";
import { useAgents } from "../hooks/use-chat.ts";
import { safeIconUrl } from "./settings/agent/agent-view.ts";

/**
 * 各家 agent 的单色模板图标（adr-019 §3，product.md 第 93 条）：
 * 运行时从本机装的 app 里读出来的 PNG（只有透明度有意义），作为 CSS mask-image 填 currentColor，
 * 所以自动跟着文字颜色和深浅主题变；读不到时退回通用终端图标。
 */

export interface AgentIconProps {
  /** data:image/png 地址；缺失或无效时退回通用图标 */
  icon?: string;
  className?: string;
  "aria-hidden"?: boolean;
}

export function AgentIcon({ icon, className, "aria-hidden": ariaHidden = true }: AgentIconProps) {
  const url = safeIconUrl(icon);
  if (!url) {
    return <SquareTerminal aria-hidden={ariaHidden} className={cn("size-4 shrink-0", className)} />;
  }
  const mask = `url("${url}")`;
  return (
    <span
      data-slot="agent-icon"
      aria-hidden={ariaHidden}
      className={cn("pointer-events-none inline-block size-4 shrink-0 bg-current", className)}
      style={{
        maskImage: mask,
        maskSize: "contain",
        maskRepeat: "no-repeat",
        maskPosition: "center",
        WebkitMaskImage: mask,
        WebkitMaskSize: "contain",
        WebkitMaskRepeat: "no-repeat",
        WebkitMaskPosition: "center",
      }}
    />
  );
}

/** 按 agent id 从已缓存的 agent 清单里取图标（设置侧栏、对话环境浮层等不直接拿 AgentInfo 的地方用） */
export function AgentIconById({ id, className }: { id: AgentId; className?: string }) {
  const agents = useAgents();
  const icon = agents?.find((a) => a.id === id)?.icon;
  return <AgentIcon icon={icon} className={className} />;
}
