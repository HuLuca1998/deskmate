import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  readChoice,
  readJobRef,
  readJobRequests,
  readTerminal,
  readToolRef,
} from "../../contract/environment.ts";
import type { Handler } from "../../http/router.ts";
import type { EnvironmentService } from "./service.ts";

/** 收的一端逐项检查（硬规矩 4）：坏了回 40001，field 指出是哪一项 */
function need<T>(got: T | undefined, field: string): T {
  if (got === undefined) throw new ApiError(ERRORS.invalid, { field });
  return got;
}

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
