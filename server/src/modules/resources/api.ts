import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Handler } from "../../http/router.ts";
import type { ResourceService } from "./service.ts";

function field(value: unknown, name: string): string {
  if (typeof value !== "string" || !value || value.length > 128)
    throw new ApiError(ERRORS.invalid, { field: name });
  return value;
}

const body = (raw: unknown): Record<string, unknown> =>
  typeof raw === "object" && raw !== null && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};

/** 项目设置里的「资源」一节（adr-032 §4） */
export const resourcesApi = (service: ResourceService) => ({
  resourcesList: (({ query }) =>
    service.list(field(query.get("project"), "project"))) satisfies Handler,
  resourcesSave: (({ body: raw }) => {
    const b = body(raw);
    return service.save(
      field(b.project, "project"),
      field(b.plugin, "plugin"),
      b.ids,
    );
  }) satisfies Handler,
});
