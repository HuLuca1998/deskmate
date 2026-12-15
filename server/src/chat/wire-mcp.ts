import { isRec } from "../contract/chat/shape.ts";
import type { McpService } from "../modules/mcp/service.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { Chat } from "./create.ts";
import { dispatchView } from "./dispatch/view.ts";

/** 派遣工具的结果是 JSON 字符串，还原成对象给 dispatchView 取子会话 id 等字段 */
const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * 把对话接到 MCP 网关上（adr-016、adr-026）：挂载属于哪个对话、网关要主人点头时在哪个对话里问、
 * 派子 agent 和目标的工具按那个对话在树里的位置给。客户端和无头服务的真 agent 模式共用。
 */
export function wireMcp(
  mcp: McpService,
  chat: Chat,
  plugins: () => PluginService | undefined,
): void {
  mcp.origin = (token) => chat.sessions?.originOfMount(token);
  mcp.askOwner = async (token, tool) => chat.sessions?.askTool(token, tool);
  // 每次调用记进那个对话（adr-028 §5）；回执撤回、开场带入（adr-027）
  mcp.onCall = (token, call) => chat.sessions?.recordCall(token, call);
  if (chat.sessions) {
    chat.sessions.receipts = (plugin, action, receipt) =>
      mcp.hub.receipt(plugin, action, receipt);
    // 开场带入（adr-027 §9.1）：开着、清单声明了 permissions.context 的插件
    chat.sessions.contextPlugins = () =>
      (plugins()?.activeAll() ?? [])
        .filter((p) => p.manifest.permissions.context)
        .map((p) => p.id);
    chat.sessions.askContext = (plugin, req, ms) =>
      mcp.hub.context(plugin, req, ms);
  }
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
      if (!done) return undefined;
      return Promise.resolve(done).then((r) => {
        // 成功的派遣动作画成人话活卡片（adr-026 2026-12-15 补记）；失败走默认视图显示错误文本
        const view = r.isError
          ? undefined
          : dispatchView(name, isRec(args) ? args : {}, safeJson(r.text));
        return {
          content: [{ type: "text", text: r.text }],
          isError: r.isError,
          ...(view ? { view } : {}),
        };
      });
    },
  };
}
