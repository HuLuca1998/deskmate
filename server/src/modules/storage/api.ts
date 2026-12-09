import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readClearCache, readOpenStorage } from "../../contract/storage.ts";
import type { Handler } from "../../http/router.ts";
import type { StorageService } from "./service.ts";

/** storage 模块的收发：输入逐项检查（硬规矩 4），不写业务逻辑 */
export const storageApi = (service: StorageService) => ({
  storageGetSummary: (() => service.summary()) satisfies Handler,
  storageClearCache: ((req) => {
    const input = readClearCache(req.body);
    if (!input) throw new ApiError(ERRORS.invalid, { field: "scope" });
    return service.clearCache(input);
  }) satisfies Handler,
  storageOpenPath: ((req) => {
    const input = readOpenStorage(req.body);
    if (!input) throw new ApiError(ERRORS.invalid, { field: "target" });
    return service.openPath(input);
  }) satisfies Handler,
});
