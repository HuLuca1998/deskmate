import { readApiKey, readCodexPatch } from "../../contract/codex.ts";
import { need } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import type { CodexService } from "./service.ts";

export const codexApi = (service: CodexService) => ({
  codexGet: (() => service.view()) satisfies Handler,
  codexUpdateConfig: (({ body }) =>
    service.updateConfig(
      need(readCodexPatch(body), "config"),
    )) satisfies Handler,
  codexUpdateApiKey: (({ body }) =>
    service.updateApiKey(need(readApiKey(body), "key").key)) satisfies Handler,
});
