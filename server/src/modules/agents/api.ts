import {
  readAgentRef,
  readSetAgentDefault,
} from "../../contract/chat/agents.ts";
import { need } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import type { AgentSettingsService } from "./service.ts";

export const agentsApi = (service: AgentSettingsService) => ({
  agentsListSettings: (() => service.list()) satisfies Handler,
  agentsRefreshCatalog: (({ body }) =>
    service.refresh(need(readAgentRef(body), "agent").agent)) satisfies Handler,
  agentsUpdateDefault: (({ body }) =>
    service.setDefault(
      need(readSetAgentDefault(body), "default"),
    )) satisfies Handler,
});
