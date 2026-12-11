import path from "node:path";
import { safeStorage } from "electron";
import type { Vault } from "../modules/mcp/secrets.ts";
import { createMcpWith, type McpBundle } from "./create.ts";

/**
 * 客户端里的 MCP 登记表：装配在 mcp/create.ts，这里只给 Electron 才有的两样——
 * 密钥用系统钥匙串加密（safeStorage），stdio 挂法用 app 自己的可执行文件当 Node 跑 deskmate 命令行的 mcp-bridge。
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

export function createMcp(
  opts: Omit<Parameters<typeof createMcpWith>[0], "vault" | "bridge"> & {
    /** 专属数据目录：桥靠 runtimeFile 找端口，写进挂载免得开发态连到正式版 */
    home: { configDir: string; runtimeFile: string } | undefined;
    /** 编好的主进程所在目录：命令行在它下面的 cli/index.js */
    here: string;
  },
): McpBundle {
  return createMcpWith({
    ...opts,
    vault,
    bridge: () => ({
      command: process.execPath,
      args: [path.join(opts.here, "cli/index.js"), "mcp-bridge"],
      env: {
        ELECTRON_RUN_AS_NODE: "1",
        ...(opts.home ? { DESKMATE_RUNTIME: opts.home.runtimeFile } : {}),
      },
    }),
  });
}
