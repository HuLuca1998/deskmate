import type { McpService } from "../modules/mcp/service.ts";
import type { Chat } from "./create.ts";

/**
 * 把对话接到 MCP 网关上（adr-016、adr-026）：挂载属于哪个对话、网关要主人点头时在哪个对话里问、
 * 派子 agent 和目标的工具按那个对话在树里的位置给。客户端和无头服务的真 agent 模式共用。
 */
export function wireMcp(mcp: McpService, chat: Chat): void {
  mcp.origin = (token) => chat.sessions?.originOfMount(token);
  mcp.askOwner = async (token, tool) => chat.sessions?.askTool(token, tool);
  mcp.kernel = {
    list(token) {
      const session = chat.sessions.originOfMount(token)?.session;
      return session
        ? [...chat.dispatch.tools(session), ...chat.goals.tools(session)].map(
            (t) => ({ ...t }),
          )
        : [];
    },
    call(token, name, args) {
      const session = chat.sessions.originOfMount(token)?.session;
      if (!session) return undefined;
      const done =
        chat.dispatch.call(session, name, args) ??
        chat.goals.call(session, name, args);
      return done
        ? Promise.resolve(done).then((r) => ({
            content: [{ type: "text", text: r.text }],
            isError: r.isError,
          }))
        : undefined;
    },
  };
}
