import { dispatchOf } from "../contract/chat/dispatch-view.ts";
import { isRec } from "../contract/chat/shape.ts";
import type { McpService } from "../modules/mcp/service.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { Chat } from "./create.ts";

/** 派遣工具的结果是 JSON 字符串，还原成对象给 dispatchOf 取下级 id、交回的汇报等字段 */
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
      // 外部管理者的挂载只拿派活的那一组（adr-036 §5）
      if (chat.jobs.isManagerToken(token))
        return chat.jobs.managerTools().map((t) => ({ ...t }));
      const session = chat.sessions.originOfMount(token)?.session;
      if (!session) return [];
      // 管理者派来的活单：往上说话的四样 + 记计划（派遣工具照给，规矩里说尽量不用，§4.1）
      const tools = chat.jobs.isJob(session)
        ? [...chat.jobs.taskTools(), ...chat.dispatch.tools(session)]
        : [...chat.dispatch.tools(session), ...chat.goals.tools(session)];
      return tools.map((t) => ({ ...t }));
    },
    call(token, name, args) {
      const asManager = chat.jobs.callManager(token, name, args);
      if (asManager)
        return asManager.then((r) => ({
          content: [{ type: "text", text: r.text }],
          isError: r.isError,
        }));
      const session = chat.sessions.originOfMount(token)?.session;
      if (!session) return undefined;
      const done =
        chat.jobs.callTask(session, name, args) ??
        chat.dispatch.call(session, name, args) ??
        chat.goals.call(session, name, args);
      if (!done) return undefined;
      return Promise.resolve(done).then((r) => {
        // 成功的派遣动作附上卡片数据（adr-026 2026-12-15 补记）：这里拿的是完整结果，比界面从截过的结果里现推准；
        // 失败的不附，界面走默认视图把错误文字露出来
        const d = r.isError
          ? undefined
          : dispatchOf(name, isRec(args) ? args : {}, safeJson(r.text));
        const view = d ? { kind: "dispatch" as const, dispatch: d } : undefined;
        return {
          content: [{ type: "text", text: r.text }],
          isError: r.isError,
          ...(view ? { view } : {}),
        };
      });
    },
  };
}
