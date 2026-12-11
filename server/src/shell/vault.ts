import { safeStorage } from "electron";
import type { Vault } from "../modules/mcp/secrets.ts";

/**
 * 外壳里 MCP 密钥用系统钥匙串加密（safeStorage）。钥匙串不可用时（自查、没登录钥匙串）
 * 退回明文并加前缀标明，app 照常能用；纯 Node 的 core 用的就是那份明文做法（core/create.ts）。
 */
export const keychainVault: Vault = {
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
