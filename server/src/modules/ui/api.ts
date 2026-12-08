import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readOpenRequest } from "../../contract/open.ts";
import type { Handler } from "../../http/router.ts";
import type { UiService } from "./service.ts";

/** 打开设置：可以交 { tab } 指定停在哪个分类（不太长的字母串） */
export const uiApi = (service: UiService) => ({
  uiOpenSettings: (({ body }) => {
    const tab =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>).tab
        : undefined;
    if (
      tab !== undefined &&
      (typeof tab !== "string" || !/^[a-z][a-zA-Z]{0,31}$/.test(tab))
    ) {
      throw new ApiError(ERRORS.invalid, { field: "tab" });
    }
    service.openSettings(tab);
    return null;
  }) satisfies Handler,
  /** 一个「打开」请求（contract/open.ts 的 OpenRequest）：转给所有窗口 */
  uiOpenTarget: (({ body }) => {
    const request = readOpenRequest(body);
    if (!request) throw new ApiError(ERRORS.invalid, { field: "target" });
    service.openTarget(request);
    return null;
  }) satisfies Handler,
  uiGetEditing: (() => service.getEditing()) satisfies Handler,
  /** { editing: boolean } */
  uiSetEditing: (({ body }) => {
    const editing =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>).editing
        : undefined;
    if (typeof editing !== "boolean")
      throw new ApiError(ERRORS.invalid, { field: "editing" });
    return service.setEditing(editing);
  }) satisfies Handler,
});
