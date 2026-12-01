import type { Endpoint } from "./checks.ts";

/**
 * Electron 跨进程消息只剩一条（docs/rules/15-api.md §1、adr-008）：preload 交出本机 HTTP 服务的地址和令牌。
 * 别的一律走接口（请求、回复）和推送流。不再加新的频道。
 */
export type Channel = "app:endpoint";

export interface DeskmateApi {
  /** 本机 HTTP 服务的地址和令牌；收到的当外来数据，用 readEndpoint 查 */
  getEndpoint(): Promise<unknown>;
}

export type { Endpoint };
