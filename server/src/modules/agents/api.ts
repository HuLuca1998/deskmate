import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  readAgentRef,
  readSetAgentDefault,
} from "../../contract/chat/agents.ts";
import type { Handler } from "../../http/router.ts";
import type { AgentSettingsService } from "./service.ts";

/** 收的一端逐项检查（硬规矩 4）：坏了回 40001，field 指出是哪一项 */
function need<T>(got: T | undefined, field: string): T {
  if (got === undefined) throw new ApiError(ERRORS.invalid, { field });
  return got;
}

export const agentsApi = (service: AgentSettingsService) => ({
  agentsListSettings: (() => service.list()) satisfies Handler,
  agentsRefreshCatalog: (({ body }) =>
    service.refresh(need(readAgentRef(body), "agent").agent)) satisfies Handler,
  agentsUpdateDefault: (({ body }) =>
    service.setDefault(
      need(readSetAgentDefault(body), "default"),
    )) satisfies Handler,
});
