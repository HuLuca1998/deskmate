import type { DeskmateApi } from "../ipc/contract.ts";

declare global {
  interface Window {
    /** preload 交给页面的唯一接口 */
    deskmate: DeskmateApi;
  }
}
