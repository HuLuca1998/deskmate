import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readApiKey, readCodexPatch } from "../../contract/codex.ts";
import type { Handler } from "../../http/router.ts";
import type { CodexService } from "./service.ts";

/** 收的一端逐项检查（硬规矩 4）：坏了回 40001，field 指出是哪一项 */
function need<T>(got: T | undefined, field: string): T {
  if (got === undefined) throw new ApiError(ERRORS.invalid, { field });
  return got;
}

export const codexApi = (service: CodexService) => ({
  codexGet: (() => service.view()) satisfies Handler,
  codexUpdateConfig: (({ body }) =>
    service.updateConfig(
      need(readCodexPatch(body), "config"),
    )) satisfies Handler,
  codexUpdateApiKey: (({ body }) =>
    service.updateApiKey(need(readApiKey(body), "key").key)) satisfies Handler,
});
