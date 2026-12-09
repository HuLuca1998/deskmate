import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  readApproval,
  readEffect,
  readOwnerServer,
  readPastedConfig,
} from "../../contract/mcp.ts";
import type { Handler } from "../../http/router.ts";
import { SERVER_ID } from "../../mcp/store.ts";
import type { McpService } from "./service.ts";

/** 挂载在会话里长什么样：ACP 的 mcpServers 一项，http 和 stdio 两种都给，由开会话的一方按 agent 的能力挑（adr-016 §4） */
export interface MountEndpoints {
  /** 网关的网址前缀，比如 http://127.0.0.1:<端口>/mcp/ */
  base(): string;
  /** stdio 挂法：经 deskmate 命令行转到网关 */
  bridge(): { command: string; args: string[]; env: Record<string, string> };
}

function body(raw: unknown): Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function idOf(raw: unknown): string {
  if (typeof raw !== "string" || !SERVER_ID.test(raw))
    throw new ApiError(ERRORS.invalid, { field: "id" });
  return raw;
}

const bool = (v: unknown, field: string): boolean | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw new ApiError(ERRORS.invalid, { field });
  return v;
};

function optional<T>(
  v: unknown,
  read: (v: unknown) => T | undefined,
  field: string,
): T | undefined {
  if (v === undefined) return undefined;
  const got = read(v);
  if (got === undefined) throw new ApiError(ERRORS.invalid, { field });
  return got;
}

export const mcpApi = (service: McpService, endpoints: MountEndpoints) => ({
  mcpList: (() => {
    service.warmUp();
    return service.view();
  }) satisfies Handler,
  /** 两种加法：贴一段 {"mcpServers":{...}}（config），或填一张表（server） */
  mcpAdd: (({ body: raw }) => {
    const b = body(raw);
    if (typeof b.config === "string") {
      if (b.config.length > 100_000) throw new ApiError(ERRORS.tooLarge);
      const got = readPastedConfig(b.config);
      if (!got.ok)
        throw new ApiError(ERRORS.mcpBadConfig, { bad: got.bad.join(", ") });
      return service.addOwners(got.servers);
    }
    const one = readOwnerServer(b.server);
    if (!one) throw new ApiError(ERRORS.mcpBadConfig, { bad: "server" });
    return service.addOwners([one]);
  }) satisfies Handler,
  mcpUpdateServer: (({ body: raw }) => {
    const b = body(raw);
    return service.updateServer(idOf(b.id), {
      ...optionalField("enabled", bool(b.enabled, "enabled")),
      ...optionalField(
        "approval",
        optional(b.approval, readApproval, "approval"),
      ),
    });
  }) satisfies Handler,
  mcpUpdateTool: (({ body: raw }) => {
    const b = body(raw);
    if (typeof b.tool !== "string" || b.tool.length > 128)
      throw new ApiError(ERRORS.invalid, { field: "tool" });
    return service.updateTool(idOf(b.id), b.tool, {
      ...optionalField("enabled", bool(b.enabled, "enabled")),
      ...optionalField(
        "approval",
        optional(b.approval, readApproval, "approval"),
      ),
      ...optionalField("effect", optional(b.effect, readEffect, "effect")),
    });
  }) satisfies Handler,
  mcpUpdateSecret: (({ body: raw }) => {
    const b = body(raw);
    if (typeof b.name !== "string")
      throw new ApiError(ERRORS.invalid, { field: "name" });
    if (
      typeof b.value !== "string" ||
      b.value.length > 4000 ||
      /[\r\n]/.test(b.value)
    )
      throw new ApiError(ERRORS.invalid, { field: "value" });
    return service.updateSecret(idOf(b.id), b.name, b.value);
  }) satisfies Handler,
  mcpRestart: (({ body: raw }) =>
    service.restartServer(idOf(body(raw).id))) satisfies Handler,
  mcpDelete: (({ body: raw }) =>
    service.deleteServer(idOf(body(raw).id))) satisfies Handler,
  mcpCreateMount: (({ body: raw }) => {
    const b = body(raw);
    const label = typeof b.label === "string" ? b.label.slice(0, 80) : "";
    const readonly = bool(b.readonly, "readonly") ?? false;
    const mount = service.createMount(label, readonly);
    return {
      token: mount.token,
      readonly,
      ...mountServers(endpoints, mount.token),
    };
  }) satisfies Handler,
  mcpDeleteMount: (({ body: raw }) => {
    const token = body(raw).token;
    if (typeof token !== "string")
      throw new ApiError(ERRORS.invalid, { field: "token" });
    return service.deleteMount(token);
  }) satisfies Handler,
});

/** 一个挂载在 ACP 会话里的两种写法：http 直连网关，stdio 经 deskmate 命令行桥过去 */
export function mountServers(endpoints: MountEndpoints, token: string) {
  const bridge = endpoints.bridge();
  return {
    http: {
      type: "http",
      name: "deskmate",
      url: `${endpoints.base()}${token}`,
      headers: [],
    },
    stdio: {
      name: "deskmate",
      command: bridge.command,
      args: bridge.args,
      env: Object.entries({ ...bridge.env, DESKMATE_MCP_TOKEN: token }).map(
        ([name, value]) => ({ name, value }),
      ),
    },
  };
}

function optionalField<K extends string, V>(
  key: K,
  v: V | undefined,
): { [P in K]?: V } {
  return (v === undefined ? {} : { [key]: v }) as { [P in K]?: V };
}
