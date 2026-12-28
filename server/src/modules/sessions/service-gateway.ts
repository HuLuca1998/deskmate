import { AGENTS } from "../../chat/agents/index.ts";
import { type Access, accessOf } from "../../chat/dispatch/access.ts";
import type { McpCall } from "../../contract/chat/tool-views.ts";
import type { ToolOrigin } from "../../mcp/plugin-tools.ts";
import { SessionCore } from "./service-core.ts";
import {
  type GatewayTool,
  type ToolAnswer,
  toolAnswer,
  toolAsk,
} from "./tool-ask.ts";

/**
 * 网关等主人答一张工具批准卡最多等多久：比 agent 自己的工具超时短（codex、agy 都在一分钟上下），
 * 到点先回一句「主人还没答」，不让 agent 那头超时成一条看不懂的错误
 */
const TOOL_ASK_MS = 45_000;

/**
 * 对话和 MCP 网关打交道的那一半（从 service.ts 拆出来，那边顶到了单文件 500 行）：
 * 挂载属于哪个对话、网关的调用记进对话、没设成「直接用」的工具在对话里就地问主人（product.md 第 107 条）。
 */
export class SessionGateway extends SessionCore {
  /** MCP 挂载属于哪个对话：插件的工具被调时宿主告诉它是谁在调（adr-022 §4） */
  originOfMount(token: string): ToolOrigin | undefined {
    const s = this.d.store.list().find((x) => x.mount === token);
    if (!s) return undefined;
    const name = this.projectName(s.projectId);
    // 对等通信还没做：对话都是主人自己的（adr-027 §9.3）
    return {
      session: s.id,
      project: s.projectId,
      ...(name ? { projectName: name } : {}),
      agent: s.agent, // 插件接口 3.0：插件没有常驻，不能再靠开场带入时记下来
      audience: "owner",
    };
  }

  /** 项目名给插件看（不给路径）；项目没了回 undefined */
  protected projectName(id: string): string | undefined {
    try {
      return this.d.projects().get(id).name;
    } catch {
      return undefined;
    }
  }

  /** 对话的 MCP 挂载令牌（还没连过进程的没有） */
  mountOf(id: string): string | undefined {
    return this.d.store.list().find((x) => x.id === id)?.mount;
  }

  /** 网关的一次调用记进挂载所属的对话（adr-028 §5）；不属于哪个对话的（命令行挂的）不记 */
  recordCall(token: string, call: McpCall): void {
    const session = this.originOfMount(token)?.session;
    if (session)
      this.entry(session).recorder.add(
        { t: Date.now(), type: "mcp", call },
        true,
      );
  }

  /**
   * MCP 网关要主人点头（工具没设成「直接用」）：在调用它的那个对话里开一张权限卡。
   * 挂载不属于哪个连着进程的对话（命令行挂的）回 undefined，网关照旧让主人去设置里放行。
   */
  async askTool(
    token: string,
    tool: GatewayTool,
    waitMs = TOOL_ASK_MS,
  ): Promise<ToolAnswer | undefined> {
    const session = this.originOfMount(token)?.session;
    const live = session ? this.entries.get(session)?.live : undefined;
    if (!live || !session) return undefined;
    // 这个对话的权限档是「完全放开」（product.md 第 107 条 2026-12-28 补记）：不再就地问，放行这一次，
    // 不改成「直接用」，换回别的档照旧问；插件要求永远每次问的工具不受影响
    if (!tool.noAlways && this.access(session) === "full") return "once";
    return toolAnswer(
      await live.askOwner(toolAsk(tool), AbortSignal.timeout(waitMs)),
      tool.noAlways === true,
    );
  }

  /** 这个对话现在的权限档（adr-026 §3.5） */
  access(id: string): Access {
    const s = this.d.store.get(id);
    return s ? accessOf(s.config, AGENTS[s.agent].access) : "ask";
  }
}
