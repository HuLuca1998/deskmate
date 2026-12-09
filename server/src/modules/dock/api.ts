import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Handler } from "../../http/router.ts";
import type { DockService } from "./service.ts";

export const dockApi = (service: DockService) => ({
  dockGet: (() => service.get()) satisfies Handler,
  dockSave: (({ body }) => {
    if (!service.save(body))
      throw new ApiError(ERRORS.invalid, { field: "layout" });
    return null;
  }) satisfies Handler,
});
