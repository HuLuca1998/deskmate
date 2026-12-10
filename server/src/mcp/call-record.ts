import { randomBytes } from "node:crypto";
import {
  canonicalArgs,
  type McpCall,
  mcpResultOf,
  readToolViewData,
} from "../contract/chat/tool-views.ts";
import type { ToolResult } from "./downstream.ts";

/**
 * 网关的一次调用记进对话（adr-027 §5）：开始记一条 running，结束同一个 id 再记一条。
 * 插件交来的视图数据（view）在这里摘下来：记给界面，不交给 agent（agent 只看到正常的 content）。
 */

export type CallSink = (token: string, call: McpCall) => void;

export interface CallRecord {
  /** 主人拒了、没答、没处问：记 denied */
  denied(r: ToolResult): ToolResult;
  /** 拿到结果：记 done / failed，回摘掉 view 的结果 */
  done(r: ToolResult): ToolResult;
}

export function recordCall(
  sink: CallSink | undefined,
  token: string,
  info: { tool: string; title: string; plugin?: string; args: unknown },
): CallRecord {
  const start = Date.now();
  const args = canonicalArgs(info.args);
  const base: Omit<McpCall, "state"> = {
    id: `g_${randomBytes(6).toString("base64url")}`,
    tool: info.tool.slice(0, 200),
    title: info.title.slice(0, 200),
    ...(info.plugin ? { plugin: info.plugin.slice(0, 120) } : {}),
    ...(args === undefined ? {} : { args }),
  };
  const put = (call: McpCall) => {
    try {
      sink?.(token, call);
    } catch {
      // 记不下来不影响调用本身
    }
  };
  put({ ...base, state: "running" });
  const strip = (r: ToolResult): ToolResult => {
    const { view: _view, ...rest } = r;
    return rest;
  };
  return {
    denied(r) {
      put({ ...base, state: "denied", ms: Date.now() - start });
      return strip(r);
    },
    done(r) {
      const view = r.view === undefined ? undefined : readToolViewData(r.view);
      const result = mcpResultOf(r);
      put({
        ...base,
        state: r.isError ? "failed" : "done",
        ms: Date.now() - start,
        ...(view ? { view } : {}),
        ...(result ? { result } : {}),
      });
      return strip(r);
    },
  };
}
