import type { Handler } from "../../http/router.ts";
import type { SystemMonitorService } from "./service.ts";

export const systemMonitorApi = (service: SystemMonitorService) => ({
  getSnapshot: (() => service.snapshot()) satisfies Handler,
});
