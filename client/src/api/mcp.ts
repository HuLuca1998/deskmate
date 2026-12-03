import { ERRORS } from "../../../server/src/contract/api/errors.ts";
import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type McpView, readMcpView, type ToolApproval, type ToolEffect } from "../../../server/src/contract/mcp.ts";
import { ApiError, request } from "../lib/http.ts";

/**
 * MCP 集中管理器的接口（docs/adr-016-MCP集中管理.md）：回的都过一遍 contract 的 readMcpView（硬规矩 4）。
 * 每个写操作都回整张表，直接写进缓存。
 */

const view = (raw: unknown): McpView => {
  const got = readMcpView(raw);
  if (!got) throw new ApiError(ERRORS.internal.code, ERRORS.internal.key);
  return got;
};

export async function listMcp(): Promise<McpView> {
  return view(await request(ROUTES.mcpList));
}

/** 主人贴一段 {"mcpServers": {...}}，一次加多个 */
export async function addMcpConfig(config: string): Promise<McpView> {
  return view(await request(ROUTES.mcpAdd, { body: { config } }));
}

/** 主人按表单加一个：command 和 url 二选一 */
export async function addMcpServer(server: {
  name: string;
  description?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}): Promise<McpView> {
  return view(await request(ROUTES.mcpAdd, { body: { server } }));
}

/** 服务的总开关；approval 一次设整个服务的「调用前」 */
export async function updateMcpServer(
  id: string,
  patch: { enabled?: boolean; approval?: ToolApproval },
): Promise<McpView> {
  return view(await request(ROUTES.mcpUpdateServer, { body: { id, ...patch } }));
}

/** 单个工具：开关、调用前（问我 / 直接用）、影响（只看 / 改本机 / 别人会看到） */
export async function updateMcpTool(
  id: string,
  tool: string,
  patch: { enabled?: boolean; approval?: ToolApproval; effect?: ToolEffect },
): Promise<McpView> {
  return view(await request(ROUTES.mcpUpdateTool, { body: { id, tool, ...patch } }));
}

export async function updateMcpSecret(id: string, name: string, value: string): Promise<McpView> {
  return view(await request(ROUTES.mcpUpdateSecret, { body: { id, name, value } }));
}

export async function restartMcpServer(id: string): Promise<McpView> {
  return view(await request(ROUTES.mcpRestart, { body: { id } }));
}

/** 只有主人加的能删；插件的跟着插件走 */
export async function deleteMcpServer(id: string): Promise<McpView> {
  return view(await request(ROUTES.mcpDelete, { body: { id } }));
}
