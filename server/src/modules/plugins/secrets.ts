import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { JsonFile } from "../../store/json-file.ts";
import type { Vault } from "../mcp/secrets.ts";

/**
 * 插件的密钥（插件接口 2.3，adr-032 §3.1）：库、Redis 的密码这类。
 * 值经宿主的 Vault 加密（客户端里是系统钥匙串，纯 Node 起是带 plain: 前缀的明文），
 * 存在插件自己的状态目录 `plugins/state/<id>/secrets.json`；卸载时不留数据就跟着整个目录删掉。
 * 只有后台能读写，页面要存密码就经 ctx.call 交给后台。
 */

const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const SECRET_LIMITS = { keys: 200, value: 8192 };

export class PluginSecrets {
  private readonly stateDir: string | undefined;
  private readonly vault: Vault;
  private readonly cache = new Map<
    string,
    { file: JsonFile; values: Record<string, string> }
  >();

  constructor(stateDir: string | undefined, vault: Vault) {
    this.stateDir = stateDir;
    this.vault = vault;
  }

  /** 解开一个；没填过、解不开（换了电脑、钥匙串不认）都回 null */
  async get(id: string, key: string): Promise<string | null> {
    const sealed = this.entry(id).values[checkKey(key)];
    if (sealed === undefined) return null;
    return (await this.vault.open(sealed)) ?? null;
  }

  /** 填或改；value 为 null 是删掉 */
  async set(id: string, key: string, value: unknown): Promise<null> {
    checkKey(key);
    const e = this.entry(id);
    if (value === null) {
      if (!Object.hasOwn(e.values, key)) return null;
      delete e.values[key];
    } else {
      if (
        typeof value !== "string" ||
        value.length > SECRET_LIMITS.value ||
        (!Object.hasOwn(e.values, key) &&
          Object.keys(e.values).length >= SECRET_LIMITS.keys)
      )
        throw new ApiError(ERRORS.invalid, { field: "value" });
      e.values[key] = await this.vault.seal(value);
    }
    e.file.write(e.values);
    return null;
  }

  /** 填过哪些键（不回值） */
  keys(id: string): string[] {
    return Object.keys(this.entry(id).values);
  }

  /** 卸载且不留数据：没写完的那次不再落盘，内存里那份也丢掉（目录由调用方删） */
  drop(id: string): void {
    this.cache.get(id)?.file.discard();
    this.cache.delete(id);
  }

  private entry(id: string) {
    let e = this.cache.get(id);
    if (!e) {
      const file = new JsonFile(
        this.stateDir ? path.join(this.stateDir, id) : undefined,
        "secrets.json",
      );
      const raw = file.read();
      const values: Record<string, string> = {};
      if (typeof raw === "object" && raw !== null && !Array.isArray(raw))
        for (const [k, v] of Object.entries(raw))
          if (KEY.test(k) && typeof v === "string") values[k] = v;
      e = { file, values };
      this.cache.set(id, e);
    }
    return e;
  }
}

function checkKey(key: unknown): string {
  if (typeof key !== "string" || !KEY.test(key))
    throw new ApiError(ERRORS.invalid, { field: "key" });
  return key;
}
