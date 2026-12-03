import { MessageSquare } from "lucide-react";
import { useEffect } from "react";
import { type PanelMeta, setChatPanels } from "../../components/shell/panels.ts";
import { useSessions } from "../../hooks/use-chat.ts";
import { chatPanelId } from "./chat-panels.ts";

/**
 * 对话清单 → 外壳的动态对话面板表（components/shell/panels.ts）。
 * 对话标题变化时标签页自动更新；对话被删掉后 dockview 里对应的面板自动关掉。
 */
export function useChatPanelSync(): void {
  const sessions = useSessions();
  useEffect(() => {
    if (sessions === undefined) return;
    const list: PanelMeta[] = sessions.map((s) => ({
      id: chatPanelId(s.id),
      icon: MessageSquare,
      chat: { sessionId: s.id, title: s.title, status: s.status },
    }));
    setChatPanels(list);
  }, [sessions]);
}
