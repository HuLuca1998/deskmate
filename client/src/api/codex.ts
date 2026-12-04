import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type CodexPatch, type CodexView, readCodex } from "../../../server/src/contract/codex.ts";
import { request } from "../lib/http.ts";

/** Codex 设置（product.md 第 92 条）：主人电脑上 codex 自己的 config.toml 和 auth.json */

function view(raw: unknown): CodexView {
  const got = readCodex(raw);
  if (!got) throw new Error("server returned malformed codex settings");
  return got;
}

export const getCodex = async () => view(await request(ROUTES.codexGet));
/** 给了的字段才改；null 是从文件里删掉这一项 */
export const updateCodexConfig = async (patch: CodexPatch) =>
  view(await request(ROUTES.codexUpdateConfig, { body: patch }));
/** null 是删掉 auth.json 里的 OPENAI_API_KEY */
export const updateCodexApiKey = async (key: string | null) =>
  view(await request(ROUTES.codexUpdateApiKey, { body: { key } }));
