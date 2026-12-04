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
  getEnvironment: (() => service.view()) satisfies Handler,
  checkEnvironment: (() => service.refresh(true)) satisfies Handler,
  updateChoice: (({ body }) => {
    const c = need(readChoice(body), "tool");
    return service.updateChoice(c.tool, c.path);
  }) satisfies Handler,
  planJobs: (({ body }) =>
    service.planJobs(need(readJobRequests(body), "jobs"))) satisfies Handler,
  runJobs: (({ body }) =>
    service.runJobs(need(readJobRequests(body), "jobs"))) satisfies Handler,
  cancelJob: (({ body }) =>
    service.cancelJob(need(readJobRef(body), "id").id)) satisfies Handler,
  openTerminal: (({ body }) => {
    const t = need(readTerminal(body), "tool");
    return service.openTerminal(t.tool, t.action);
  }) satisfies Handler,
  deleteTool: (({ body }) =>
    service.deleteTool(need(readToolRef(body), "tool").tool)) satisfies Handler,
});
