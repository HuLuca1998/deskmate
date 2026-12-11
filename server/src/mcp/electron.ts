import type http from "node:http";
import path from "node:path";
import { safeStorage } from "electron";
import type { EventHub } from "../http/events-hub.ts";
import type { MountEndpoints } from "../modules/mcp/api.ts";
import type { Vault } from "../modules/mcp/secrets.ts";
import { McpService } from "../modules/mcp/service.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { JsonFile } from "../store/json-file.ts";
import { handleMcpHttp } from "./gateway.ts";

/**
 * 把 MCP 登记表接进 app（adr-016）：密钥用系统钥匙串加密（Electron safeStorage），
 * stdio 挂法用 app 自己的可执行文件当 Node 跑 deskmate 命令行的 mcp-bridge。
 * service 本身不碰 Electron，能在 node:test 里跑。
 */

/** 系统钥匙串不可用时（自查、没登录钥匙串）退回明文并加前缀标明，app 照常能用 */
const vault: Vault = {
  async seal(text) {
    return (await safeStorage.isAsyncEncryptionAvailable())
      ? `enc:${(await safeStorage.encryptStringAsync(text)).toString("base64")}`
      : `plain:${text}`;
  },
  async open(sealed) {
    try {
      if (sealed.startsWith("plain:")) return sealed.slice(6);
      if (sealed.startsWith("enc:")) {
        const got = await safeStorage.decryptStringAsync(
          Buffer.from(sealed.slice(4), "base64"),
        );
        return got.result;
      }
    } catch {
      // 换了电脑或钥匙串：解不开就当没填
    }
    return undefined;
  },
};

export function createMcp(opts: {
  /** 专属数据目录：存盘放 configDir；桥靠 runtimeFile 找端口，写进挂载免得开发态连到正式版 */
  home: { configDir: string; runtimeFile: string } | undefined;
  events: EventHub;
  plugins: () => PluginService | undefined;
  /** 编好的主进程所在目录：命令行在它下面的 cli/index.js */
  here: string;
  version: string;
  log: (line: string) => void;
}): {
  service: McpService;
  endpoints: MountEndpoints;
  setPort(port: number): void;
  /** 交给本机 HTTP 服务：/mcp/ 下的请求 */
  handle(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): Promise<void>;
} {
  let port = 0;
  const service = new McpService({
    file: new JsonFile(opts.home?.configDir, "mcp-v1.json"),
    secretsFile: new JsonFile(opts.home?.configDir, "mcp-secrets-v1.json"),
    vault,
    events: opts.events,
    activePlugins: () =>
      (opts.plugins()?.activeAll() ?? []).map(({ id, manifest, dir }) => ({
        id,
        name: manifest.name,
        dir,
        mcp: manifest.mcp,
        ...(manifest.permissions.freeTools
          ? { freeTools: manifest.permissions.freeTools }
          : {}),
      })),
    log: opts.log,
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
      bridge: () => ({
        command: process.execPath,
        args: [path.join(opts.here, "cli/index.js"), "mcp-bridge"],
        env: {
          ELECTRON_RUN_AS_NODE: "1",
          ...(opts.home ? { DESKMATE_RUNTIME: opts.home.runtimeFile } : {}),
        },
      }),
    },
    setPort(p) {
      port = p;
    },
    handle: (req, res, pathname) =>
      handleMcpHttp(req, res, pathname, service, opts.version),
  };
}
