import { ApiError, ERRORS } from "../contract/api/errors.ts";
import { isRec } from "../contract/chat/shape.ts";

/** 各模块 api.ts 收请求体共用的两步（硬规矩 4）：先当对象取字段，再逐项查。 */

/** 请求体当对象用：不是对象（没带、数组、标量）就当空的，字段取出来都是 undefined */
export const rec = (raw: unknown): Record<string, unknown> =>
  isRec(raw) ? raw : {};

/** 查过的值：坏了回 40001，field 指出是哪一项 */
export function need<T>(got: T | undefined, field: string): T {
  if (got === undefined) throw new ApiError(ERRORS.invalid, { field });
  return got;
}
