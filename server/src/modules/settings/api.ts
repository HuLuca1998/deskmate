import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Handler } from "../../http/router.ts";
import type { SettingsService } from "./service.ts";

/** 设置模块的收发：改设置要交一个对象，里面认不出的字段由 service 丢掉 */
export const settingsApi = (service: SettingsService) => ({
  settingsGet: (() => service.get()) satisfies Handler,
  settingsUpdate: (({ body }) => {
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      throw new ApiError(ERRORS.invalid, { field: "body" });
    }
    return service.patch(body);
  }) satisfies Handler,
});
