import type { Handler } from "../../http/router.ts";
import type { AppService } from "./service.ts";

/** app 模块的收发：没有输入，原样交出 service 的结果 */
export const appApi = (service: AppService) => ({
  appGetInfo: (() => service.info()) satisfies Handler,
  appListProcesses: (() => service.processes()) satisfies Handler,
});
