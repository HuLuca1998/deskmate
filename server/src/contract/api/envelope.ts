import type { ErrorDef } from "./errors.ts";

/**
 * 回复信封：不管成功失败都是这一个形状（docs/rules/15-api.md §4）。
 * msg 是词条的键，server 不翻译；params 是插值参数。
 */
export interface Envelope<T = unknown> {
  code: number;
  msg: string;
  params?: Record<string, string | number>;
  data?: T;
  traceId: string;
}

export function ok<T>(data: T, traceId: string): Envelope<T> {
  return { code: 0, msg: "ok", data, traceId };
}

export function fail(
  error: ErrorDef,
  params: Record<string, string | number>,
  traceId: string,
): Envelope<never> {
  return { code: error.code, msg: error.key, params, traceId };
}

/** 收到的信封（界面、命令行用）：外形对才收，data 留给各接口自己的检查 */
export function readEnvelope(raw: unknown): Envelope | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.code !== "number" || !Number.isInteger(r.code)) return undefined;
  if (typeof r.msg !== "string" || typeof r.traceId !== "string")
    return undefined;
  const params: Record<string, string | number> = {};
  if (typeof r.params === "object" && r.params !== null) {
    for (const [k, v] of Object.entries(r.params)) {
      if (typeof v === "string" || typeof v === "number") params[k] = v;
    }
  }
  return { code: r.code, msg: r.msg, params, data: r.data, traceId: r.traceId };
}
