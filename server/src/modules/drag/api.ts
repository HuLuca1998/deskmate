import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readDragUpdate } from "../../contract/drag.ts";
import type { Handler } from "../../http/router.ts";
import type { DragService } from "./service.ts";

export const dragApi = (service: DragService) => ({
  /** 组件库报一次位置：{ phase, widget, w, h, x, y } */
  dragReport: (({ body }) => {
    const update = readDragUpdate(body);
    if (!update) throw new ApiError(ERRORS.invalid, { field: "drag" });
    return service.update(update);
  }) satisfies Handler,
  /** 首页报它现在缩放的倍数：{ scale } */
  dragReportScale: (({ body }) => {
    const scale =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>).scale
        : undefined;
    if (typeof scale !== "number" || !Number.isFinite(scale))
      throw new ApiError(ERRORS.invalid, { field: "scale" });
    service.reportScale(scale);
    return null;
  }) satisfies Handler,
});
