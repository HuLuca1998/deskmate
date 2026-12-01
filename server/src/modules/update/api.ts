import type { Handler } from "../../http/router.ts";
import type { Updater } from "./updater.ts";

/** 更新模块的收发：都没有输入，回 service 的最新状态（状态变化另有 update.changed 推送） */
export const updateApi = (updater: Updater) => ({
  getState: (() => updater.state()) satisfies Handler,
  checkUpdate: (() => updater.check()) satisfies Handler,
  applyUpdate: (() => updater.apply()) satisfies Handler,
  pauseUpdate: (() => updater.pause()) satisfies Handler,
  discardUpdate: (() => updater.discard()) satisfies Handler,
});
