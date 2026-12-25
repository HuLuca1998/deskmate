import {
  fillSecrets,
  type McpTransport,
  secretNames,
} from "../../contract/mcp.ts";

/**
 * MCP 登记表的密钥（adr-016）：主人填的环境变量、请求头的值存盘前加密，表里只留 ${secret:名字} 占位，
 * 启动下游前再解开填回去。加解密交给注入的 Vault（app 里是 safeStorage，测试里是假的）。
 */

/** 密钥加解密：Electron 的 safeStorage 异步接口，测试里换成假的 */
export interface Vault {
  seal(text: string): Promise<string>;
  open(sealed: string): Promise<string | undefined>;
  /** 没有钥匙串、其实是明文存（纯 Node 起的服务）：界面要写明 */
  plain?: boolean;
}

/** 没有钥匙串时（纯 Node 起）：明文加前缀存，标明没加密（app 照常能用） */
export const PLAIN_VAULT: Vault = {
  seal: async (text) => `plain:${text}`,
  open: async (sealed) =>
    sealed.startsWith("plain:") ? sealed.slice(6) : undefined,
  plain: true,
};

/** 存盘前：环境变量、请求头里的明文值加密挪走，换成占位；空值和本来就是占位的不动 */
export async function sealTransport(
  vault: Vault,
  t: McpTransport,
): Promise<{ transport: McpTransport; sealed: Record<string, string> }> {
  const sealed: Record<string, string> = {};
  const move = async (prefix: string, o: Record<string, string>) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(o)) {
      if (v === "" || v.includes("${secret:")) {
        out[k] = v;
        continue;
      }
      const name = `${prefix}${k.replace(/[^A-Za-z0-9_]/g, "_")}`.slice(0, 64);
      sealed[name] = await vault.seal(v);
      out[k] = `\${secret:${name}}`;
    }
    return out;
  };
  const transport: McpTransport =
    t.kind === "stdio"
      ? { ...t, env: await move("ENV_", t.env) }
      : { ...t, headers: await move("HDR_", t.headers) };
  return { transport, sealed };
}

/** 启动前：解开要用的密钥填回占位；有没填的或解不开的回 undefined */
export async function openTransport(
  vault: Vault,
  t: McpTransport,
  sealed: Record<string, string>,
): Promise<McpTransport | undefined> {
  const opened = new Map<string, string | undefined>();
  for (const name of secretNames(t)) {
    const s = sealed[name];
    opened.set(name, s === undefined ? undefined : await vault.open(s));
  }
  return fillSecrets(t, (name) => opened.get(name));
}

/** 下游出错时给界面的是词条键，给 agent 的换成一句英文 */
const AGENT_TEXT: Record<string, string> = {
  "err.mcp.unreachable": "cannot reach the server (not running, or wrong URL)",
  "err.mcp.sessionExpired":
    "the server restarted and dropped the session; reconnecting",
  "err.mcp.timeout": "the server took too long to answer",
  "err.mcp.unauthorized": "the server refused the request (bad or expired key)",
};
export const forAgent = (msg: string) => AGENT_TEXT[msg] ?? msg;
