import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readSessionId } from "../../contract/workbench.ts";
import type { Handler } from "../../http/router.ts";
import type { DockService } from "./service.ts";

export const dockApi = (service: DockService) => ({
  dockGet: (() => service.get()) satisfies Handler,
  dockSave: (({ body }) => {
    if (!service.save(body))
      throw new ApiError(ERRORS.invalid, { field: "layout" });
    return null;
  }) satisfies Handler,
  dockGetWorkbench: (({ query }) => {
    const session = readSessionId(query.get("session"));
    if (!session) throw new ApiError(ERRORS.invalid, { field: "session" });
    return service.getWorkbench(session);
  }) satisfies Handler,
  dockSaveWorkbench: (({ body }) => {
    const r = (body ?? {}) as { session?: unknown; state?: unknown };
    if (typeof r !== "object" || !service.saveWorkbench(r.session, r.state))
      throw new ApiError(ERRORS.invalid, { field: "session" });
    return null;
  }) satisfies Handler,
});
