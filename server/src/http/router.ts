import { ERRORS, type ErrorDef } from "../contract/api/errors.ts";
import type { RouteDef } from "../contract/api/routes.ts";
import { ROUTES, type RouteName } from "../contract/api/routes.ts";

/**
 * 一个请求交给处理函数的东西：已经解析好的请求体、查询串、traceId；
 * 标了 raw 的路由（adr-033 §4）请求体是原始字节，放在 bytes 里，body 为 null，content-type 也一起给
 */
export interface RequestContext {
  body: unknown;
  query: URLSearchParams;
  traceId: string;
  bytes?: Buffer;
  type?: string;
}

/** 回 Response 的（只有 raw 路由会这样）原样发出，别的包成信封 */
export type Handler = (ctx: RequestContext) => unknown | Promise<unknown>;

/**
 * 路由：按路由表（contract/api/routes.ts）挂处理函数，查表分发。
 * 挂两次同一条是写错了，直接抛错让它在启动时暴露。
 */
export class Router {
  private readonly handlers = new Map<string, Handler>();
  private readonly raws = new Set<string>();
  private readonly paths = new Set<string>();

  add(route: RouteDef, handler: Handler): void {
    const key = `${route.method} ${route.path}`;
    if (this.handlers.has(key)) throw new Error(`route mounted twice: ${key}`);
    this.handlers.set(key, handler);
    if (route.raw) this.raws.add(key);
    this.paths.add(route.path);
  }

  /** 一张「路由名 → 处理函数」的表整个挂上：每个模块的 api 对象就是这样一张表，键是路由表里的名字 */
  addAll(table: Record<string, Handler>): void {
    for (const [name, handler] of Object.entries(table)) {
      if (!Object.hasOwn(ROUTES, name))
        throw new Error(`not a route name: ${name}`);
      this.add(ROUTES[name as RouteName], handler);
    }
  }

  /** 找处理函数；路径有、方法不对回 405，路径都没有回 404 */
  match(
    method: string,
    path: string,
  ): { handler: Handler; raw: boolean } | { error: ErrorDef } {
    const key = `${method} ${path}`;
    const handler = this.handlers.get(key);
    if (handler) return { handler, raw: this.raws.has(key) };
    return {
      error: this.paths.has(path) ? ERRORS.methodNotAllowed : ERRORS.notFound,
    };
  }
}
