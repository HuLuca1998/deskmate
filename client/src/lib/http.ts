import { readEnvelope } from "../../../server/src/contract/api/envelope.ts";
import { ERRORS, type ErrorDef } from "../../../server/src/contract/api/errors.ts";
import type { RouteDef } from "../../../server/src/contract/api/routes.ts";
import { type Endpoint, readEndpoint } from "../../../server/src/contract/checks.ts";

/**
 * 发请求的唯一出口（docs/rules/15-api.md §8）：带令牌、超时、拆信封。
 * 出错一律成 ApiError(code, msg, params, traceId)；msg 是词条的键，界面按它翻译（messages 模块）。
 */

const TIMEOUT_MS = 15_000;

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

const local = (def: ErrorDef, params: Record<string, string | number> = {}) => new ApiError(def.code, def.key, params);

let endpoint: Promise<Endpoint> | undefined;

/** 本机服务的地址和令牌：preload 交来的，第一次用时取一次 */
export function getEndpoint(): Promise<Endpoint> {
  endpoint ??= window.deskmate.getEndpoint().then((raw) => {
    const e = readEndpoint(raw);
    if (!e) throw local(ERRORS.offline);
    return e;
  });
  return endpoint;
}

/** 拆信封：code 0 交出 data，别的抛 ApiError；外形都不对算连不上 */
export function unwrap(json: unknown): unknown {
  const envelope = readEnvelope(json);
  if (!envelope) throw local(ERRORS.offline);
  if (envelope.code !== 0) {
    throw new ApiError(envelope.code, envelope.msg, envelope.params ?? {}, envelope.traceId);
  }
  return envelope.data;
}

export interface RequestOptions {
  body?: unknown;
  query?: Record<string, string>;
  signal?: AbortSignal;
}

/** 按路由表发一个请求，回信封里的 data（unknown：各 api/<模块>.ts 自己再查） */
export async function request(route: RouteDef, opts: RequestOptions = {}): Promise<unknown> {
  const { base, token } = await getEndpoint();
  const query = opts.query ? `?${new URLSearchParams(opts.query)}` : "";
  const signals = [AbortSignal.timeout(TIMEOUT_MS), ...(opts.signal ? [opts.signal] : [])];
  let response: Response;
  try {
    response = await fetch(`${base}${route.path}${query}`, {
      method: route.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(opts.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.any(signals),
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "TimeoutError") throw local(ERRORS.timeout);
    throw local(ERRORS.offline);
  }
  let json: unknown;
  try {
    json = await response.json();
  } catch {
    throw local(ERRORS.offline);
  }
  return unwrap(json);
}
