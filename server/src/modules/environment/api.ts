import {
  readChoice,
  readJobRef,
  readJobRequests,
  readTerminal,
  readToolRef,
} from "../../contract/environment.ts";
import { need } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import type { EnvironmentService } from "./service.ts";

export const environmentApi = (service: EnvironmentService) => ({
  environmentGet: (() => service.view()) satisfies Handler,
  environmentCheck: (() => service.refresh(true)) satisfies Handler,
  environmentUpdateChoice: (({ body }) => {
    const c = need(readChoice(body), "tool");
    return service.updateChoice(c.tool, c.path);
  }) satisfies Handler,
  environmentPlanJobs: (({ body }) =>
    service.planJobs(need(readJobRequests(body), "jobs"))) satisfies Handler,
  environmentRunJobs: (({ body }) =>
    service.runJobs(need(readJobRequests(body), "jobs"))) satisfies Handler,
  environmentCancelJob: (({ body }) =>
    service.cancelJob(need(readJobRef(body), "id").id)) satisfies Handler,
  environmentOpenTerminal: (({ body }) => {
    const t = need(readTerminal(body), "tool");
    return service.openTerminal(t.tool, t.action);
  }) satisfies Handler,
  environmentDeleteTool: (({ body }) =>
    service.deleteTool(need(readToolRef(body), "tool").tool)) satisfies Handler,
});
