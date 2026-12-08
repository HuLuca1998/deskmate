import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Handler } from "../../http/router.ts";
import type { IslandService } from "./service.ts";

export const islandApi = (service: IslandService) => ({
  islandGetLayout: (() => service.getLayout()) satisfies Handler,
  /** { inside: boolean }：鼠标是不是在岛上 */
  islandReportHover: (({ body }) => {
    const inside =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>).inside
        : undefined;
    if (typeof inside !== "boolean")
      throw new ApiError(ERRORS.invalid, { field: "inside" });
    service.reportHover(inside);
    return null;
  }) satisfies Handler,
  islandOpenClient: (() => {
    service.openClient();
    return null;
  }) satisfies Handler,
  islandToggleClient: (() => {
    service.toggleClient();
    return null;
  }) satisfies Handler,
  islandCloseClient: (() => {
    service.closeClient();
    return null;
  }) satisfies Handler,
});
