import { MessageSquare } from "lucide-react";
import { useEffect } from "react";
import { type PanelMeta, setChatPanels } from "../../components/shell/panels.ts";
import { ownerStatus } from "../../components/shell/project-menu.ts";
import { useAllSessions } from "../../hooks/use-chat.ts";
import { chatPanelId } from "./chat-panels.ts";
import { cleanSessionTitle } from "./notice.ts";

/**
 * 对话清单 → 外壳的动态对话面板表（components/shell/panels.ts）。
 * 含子对话（从任务面板点开时标签标题、状态和存活校验都能对上；侧栏仍只列主对话）。
 */
export function useChatPanelSync(): void {
  const sessions = useAllSessions();
  useEffect(() => {
    if (sessions === undefined) return;
    const list: PanelMeta[] = sessions.map((s) => ({
      id: chatPanelId(s.id),
      icon: MessageSquare,
      chat: {
        sessionId: s.id,
        title: s.parent ? cleanSessionTitle(s.title, { step: s.step, role: s.role }) : s.title,
        // 标题上那颗「等你答复」的点按主人眼里的状态算：等上级 agent 的不亮
        status: ownerStatus(s),
      },
    }));
    setChatPanels(list);
  }, [sessions]);
}
