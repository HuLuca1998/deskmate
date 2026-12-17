import type {
  McpEntry,
  McpKind,
  McpServerView,
  McpTransport,
  ToolApproval,
  ToolEffect,
} from "../../contract/mcp.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { DownstreamTool } from "../../mcp/downstream.ts";
import type { Conn } from "../../mcp/downstreams.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { Supervisor } from "../../supervisor/supervisor.ts";
import type { Vault } from "./secrets.ts";

/** MCP 登记表（service.ts）用的几样形状和常量：拆出来只是因为那个文件到了 500 行上限 */

/** 下游连接：测试里换成假的 */
export interface McpServiceDeps {
  file: JsonFile;
  secretsFile: JsonFile;
  vault: Vault;
  events: EventHub;
  /** 正在用的插件：id、名字、清单里的 contributes.mcp */
  activePlugins(): {
    id: string;
    name: string;
    /** 插件的安装目录：清单 stdio 命令里的 `${plugin}` 换成它（adr-029 §3.1） */
    dir?: string;
    /** 宿主交给插件命令的环境：和插件后台的 ctx.dataDir / cacheDir 同一处，测试态、开发态各用各的 */
    env?: Record<string, string>;
    mcp: McpEntry[];
    /** 清单里装时免问的工具（adr-027 §9.5） */
    freeTools?: string[];
    /** 清单里要求永远每次问的工具（adr-032 §3.1） */
    alwaysAsk?: string[];
  }[];
  connect?: (
    t: McpTransport,
    onExit: (reason: string) => void,
    id: string,
  ) => Conn;
  /** stdio 下游经它起（独立进程组，退出时整组收掉，adr-030 §9） */
  supervisor?: Supervisor;
  log?: (line: string) => void;
}

export interface Desc {
  id: string;
  name: string;
  description: string;
  source: McpServerView["source"];
  kind: McpKind;
  prefix: string;
  transport?: McpTransport;
  free?: string[];
  /** 永远每次问的工具：主人也设不成「直接用」，权限卡不给「总是允许」（adr-032 §3.1） */
  locked?: string[];
  /** 插件开着就起，不等会话用到（adr-029 §3.1） */
  keepAlive?: boolean;
}

/** 一个交出去的工具：网关按 exposed 名找回服务和原名 */

export interface Exposure {
  exposed: string;
  desc: Desc;
  tool: DownstreamTool & { pluginEffect?: ToolEffect };
  enabled: boolean;
  effect: ToolEffect;
  /** 主人亲手标过「只看」：只有这种进只读会话 */
  ownerRead: boolean;
  approval: ToolApproval;
  /** 插件要求永远每次问 */
  locked: boolean;
}

/**
 * 一个工具的「调用前」：插件要求永远问的（adr-032 §3.1）谁也改不了；其余主人设过的为准；
 * 没设过的，装时免问的直接用，自标「别人会看到」的不算（adr-027 §9.5）。
 */
export function approvalOf(
  desc: Desc,
  tool: string,
  effect: ToolEffect,
  owner: ToolApproval | undefined,
): ToolApproval {
  if (desc.locked?.includes(tool)) return "ask";
  if (owner) return owner;
  return desc.free?.includes(tool) && effect !== "outward" ? "auto" : "ask";
}

/** 影响等级 → 发给 agent 的 MCP 标注（等级是主人改标过的或工具自报的，adr-016 §5） */
export const HINTS = {
  read: { readOnlyHint: true, openWorldHint: false },
  local: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  outward: { readOnlyHint: false, openWorldHint: true },
} as const;
