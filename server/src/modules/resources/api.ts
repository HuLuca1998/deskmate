import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { rec } from "../../http/input.ts";
import type { Handler } from "../../http/router.ts";
import type { ResourceService } from "./service.ts";

function field(value: unknown, name: string): string {
  if (typeof value !== "string" || !value || value.length > 128)
    throw new ApiError(ERRORS.invalid, { field: name });
  return value;
}

/** 项目设置里的「资源」一节（adr-032 §4） */
export const resourcesApi = (service: ResourceService) => ({
  resourcesList: (({ query }) =>
    service.list(field(query.get("project"), "project"))) satisfies Handler,
  resourcesSave: (({ body: raw }) => {
    const b = rec(raw);
    return service.save(
      field(b.project, "project"),
      field(b.plugin, "plugin"),
      b.ids,
    );
  }) satisfies Handler,
});
