import type { DeskmateApi } from "../../../server/src/contract/ipc.ts";

declare global {
  interface Window {
    /** preload 交给页面的唯一接口 */
    deskmate: DeskmateApi;
  }
}
