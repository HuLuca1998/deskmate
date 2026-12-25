import {
  exposedName,
  fillPluginDir,
  type McpEntry,
  type ToolEffect,
} from "../../contract/mcp.ts";
import type { DownstreamTool } from "../../mcp/downstream.ts";
import type { ServerSetting } from "../../mcp/store.ts";
import {
  approvalOf,
  type Desc,
  type Exposure,
  type McpServiceDeps,
} from "./service-types.ts";

/**
 * 网关上现在有哪些服务、每个工具对外叫什么、开没开、要不要问主人：从「开着的插件 + 主人加的服务 + 各自的设置」算出来，
 * 不碰连接和存盘（那些在 service.ts）。
 */

type ActivePlugin = ReturnType<McpServiceDeps["activePlugins"]>[number];
export type ListedTool = DownstreamTool & { pluginEffect?: ToolEffect };

/** 服务清单：插件直接给的工具一条、插件清单里声明的 MCP 服务各一条、主人加的各一条 */
export function descsOf(
  active: readonly ActivePlugin[],
  hasTools: (plugin: string) => boolean,
  owners: readonly McpEntry[],
): Desc[] {
  const out: Desc[] = [];
  for (const p of active) {
    if (hasTools(p.id))
      out.push({
        id: `plugin.${p.id}`,
        name: p.name,
        description: "",
        source: { kind: "plugin", plugin: p.id },
        kind: "tools",
        prefix: p.id,
        ...(p.freeTools?.length ? { free: p.freeTools } : {}),
        ...(p.alwaysAsk?.length ? { locked: p.alwaysAsk } : {}),
      });
    for (const m of p.mcp)
      out.push({
        id: `plugin.${p.id}.${m.id}`,
        name: m.name,
        description: m.description,
        source: { kind: "plugin", plugin: p.id },
        kind: m.transport.kind,
        prefix: `${p.id}_${m.id}`,
        transport: p.dir
          ? fillPluginDir(m.transport, p.dir, p.env)
          : m.transport,
        ...(m.keepAlive ? { keepAlive: true } : {}),
      });
  }
  for (const o of owners)
    out.push({
      id: o.id,
      name: o.name,
      description: o.description,
      source: { kind: "owner" },
      kind: o.transport.kind,
      prefix: o.id.slice("owner.".length),
      transport: o.transport,
    });
  return out;
}

/** 每个工具对外的样子：名字（去重）、开没开、影响等级、调用前要不要问 */
export function exposuresOf(
  descs: readonly Desc[],
  setting: (id: string) => ServerSetting,
  toolsOf: (desc: Desc) => readonly ListedTool[],
): Exposure[] {
  const taken = new Set<string>();
  const out: Exposure[] = [];
  for (const desc of descs) {
    const s = setting(desc.id);
    for (const tool of toolsOf(desc)) {
      const ts = s.tools[tool.name] ?? {};
      const owner = ts.approval ?? s.approval;
      const effect =
        ts.effect ?? tool.pluginEffect ?? (tool.readOnly ? "read" : "outward");
      out.push({
        exposed: exposedName(desc.prefix, tool.name, taken),
        desc,
        tool,
        enabled: s.enabled && ts.enabled !== false,
        effect,
        ownerRead: ts.effect === "read",
        locked: desc.locked?.includes(tool.name) === true,
        approval: approvalOf(desc, tool.name, effect, owner),
      });
    }
  }
  return out;
}
