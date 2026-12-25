import { ERRORS, type ErrorDef } from "../../../server/src/contract/api/errors.ts";

/** 请求出错时界面拿到的东西（lib/http.ts 抛它；不碰浏览器的全局对象，测试直接用 Node 跑） */

export class ApiError extends Error {
  readonly code: number;
  readonly msg: string;
  readonly params: Record<string, string | number>;
  readonly traceId: string;

  constructor(code: number, msg: string, params: Record<string, string | number> = {}, traceId = "") {
    super(`${code} ${msg}`);
    this.code = code;
    this.msg = msg;
    this.params = params;
    this.traceId = traceId;
  }
}

export const local = (def: ErrorDef, params: Record<string, string | number> = {}) =>
  new ApiError(def.code, def.key, params);

/**
 * 回来的东西读不懂（形状对不上）：当成没取到，不当成「空的」。
 * 当成空的写进缓存的话，保存一次角色、答一次请求之后，角色、活单在界面上看着像全丢了
 */
export function understood<T>(value: T | undefined): T {
  if (value === undefined) throw local(ERRORS.offline);
  return value;
}
