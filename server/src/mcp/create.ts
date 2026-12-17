import type http from "node:http";
import type { EventHub } from "../http/events-hub.ts";
import type { MountEndpoints } from "../modules/mcp/api.ts";
import type { Vault } from "../modules/mcp/secrets.ts";
import { McpService } from "../modules/mcp/service.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { JsonFile } from "../store/json-file.ts";
import type { Supervisor } from "../supervisor/supervisor.ts";
import { handleMcpHttp } from "./gateway.ts";

/**
 * 把 MCP 登记表装起来（adr-016）。不碰 Electron：密钥怎么加密（vault）、stdio 挂法用哪个可执行文件当桥（bridge）
 * 由装的一方给。core/create.ts 装它，密钥怎么加密由外壳给（shell/vault.ts）。
 */

export interface McpBundle {
  service: McpService;
  endpoints: MountEndpoints;
  setPort(port: number): void;
  /** 交给本机 HTTP 服务：/mcp/ 下的请求 */
  handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): Promise<void>;
}

export function createMcpWith(opts: {
  /** 专属数据目录：存盘放 configDir；桥靠 runtimeFile 找端口，写进挂载免得开发态连到正式版 */
  home: { configDir: string; runtimeFile: string } | undefined;
  events: EventHub;
  plugins: () => PluginService | undefined;
  version: string;
  log: (line: string) => void;
  /** 密钥怎么加密存盘 */
  vault: Vault;
  /** stdio 挂法：用哪个命令跑 deskmate 命令行的 mcp-bridge */
  bridge: MountEndpoints["bridge"];
  supervisor?: Supervisor;
  /** 交给插件 stdio 命令的环境（插件自己的目录、运行模式） */
  pluginEnv?: (id: string) => Record<string, string>;
}): McpBundle {
  let port = 0;
  const service = new McpService({
    file: new JsonFile(opts.home?.configDir, "mcp-v1.json"),
    secretsFile: new JsonFile(opts.home?.configDir, "mcp-secrets-v1.json"),
    vault: opts.vault,
    events: opts.events,
    activePlugins: () =>
      (opts.plugins()?.activeAll() ?? []).map(({ id, manifest, dir }) => ({
        id,
        name: manifest.name,
        dir,
        ...(opts.pluginEnv ? { env: opts.pluginEnv(id) } : {}),
        mcp: manifest.mcp,
        ...(manifest.permissions.freeTools
          ? { freeTools: manifest.permissions.freeTools }
          : {}),
        ...(manifest.permissions.alwaysAsk
          ? { alwaysAsk: manifest.permissions.alwaysAsk }
          : {}),
      })),
    log: opts.log,
    ...(opts.supervisor ? { supervisor: opts.supervisor } : {}),
  });
  opts.events.subscribe((e) => {
    if (e.type === "plugins.changed") service.syncPlugins();
  });
  // 插件可能在这之前就装载完了：起来后补一次，常驻的服务好跟着起（adr-029 §3.1）
  setImmediate(() => service.syncPlugins());
  return {
    service,
    endpoints: {
      base: () => `http://127.0.0.1:${port}/mcp/`,
      bridge: opts.bridge,
    },
    setPort(p) {
      port = p;
    },
    handle: (req, res, pathname) =>
      handleMcpHttp(req, res, pathname, service, opts.version),
  };
}
