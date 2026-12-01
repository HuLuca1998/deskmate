import { randomBytes } from "node:crypto";
import { fail, ok } from "../contract/api/envelope.ts";
import { ApiError, ERRORS, httpStatus } from "../contract/api/errors.ts";
import { type MediaState, readMediaAction } from "../contract/media.ts";
import type { PluginManifest } from "../contract/plugins/manifest.ts";
import { PLUGIN_API_VERSION } from "../contract/plugins/version.ts";
import type { MediaService } from "../modules/media/service.ts";
import type { DesktopCards } from "../modules/plugins/desktop.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { PluginEvent, PluginState } from "../modules/plugins/state.ts";

/**
 * 插件自己调的接口（docs/adr-009-外来插件与热安装.md 补记）：插件的宿主页面和自带页面请求
 * deskmate-plugin://<id>/__api/v1/<动作>，协议处理函数交到这里。按 URL 的主机名认插件，不发令牌；
 * 跨插件的请求在页面那边就被 CSP 拦了。不依赖 Electron，用标准的 Request/Response。
 */

export const API_PREFIX = "/__api/v1/";
/** 代发的请求最多等多久、回来的东西最多多大 */
const FETCH_TIMEOUT_MS = 15_000;
const FETCH_MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const BODY_MAX_BYTES = 1024 * 1024;

export interface PluginApiDeps {
  service: PluginService;
  state: PluginState;
  /** 正在播放；插件要在清单里声明 media 才拿得到（adr-010 §3） */
  media?: MediaService;
  /** 插件开关自己的桌面卡片（比如歌词菜单页上的「桌面歌词」按钮） */
  desktop?: DesktopCards;
  /** 测试里换成假的 */
  fetch?: typeof fetch;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const reply = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/**
 * 地址在不在插件声明过的清单里：协议、主机、端口都要对上；
 * 清单里的 *.example.com 只匹配子域，不匹配 example.com 本身（和 CSP 的规则一样）。
 */
export function hostAllowed(hosts: readonly string[], url: URL): boolean {
  const scheme = url.protocol.replace(/:$/, "");
  const port = url.port ? `:${url.port}` : "";
  return hosts.some((h) => {
    const m = /^([a-z]+):\/\/(\*\.)?([^:/]+)(:\d+)?$/.exec(h);
    if (!m || m[1] !== scheme || (m[4] ?? "") !== port) return false;
    const base = m[3] ?? "";
    return m[2] ? url.hostname.endsWith(`.${base}`) : url.hostname === base;
  });
}

/** 代插件发一个 http 请求：只发声明过的地址，自己跟跳转，每一跳都查（ctx.http，adr-009 §3） */
async function proxyFetch(
  m: PluginManifest,
  body: unknown,
  doFetch: typeof fetch,
): Promise<unknown> {
  const r = record(body);
  if (!r || typeof r.url !== "string")
    throw new ApiError(ERRORS.invalid, { field: "url" });
  const method = r.method === undefined ? "GET" : r.method;
  if (
    typeof method !== "string" ||
    !["GET", "POST", "PUT", "DELETE", "HEAD"].includes(method)
  ) {
    throw new ApiError(ERRORS.invalid, { field: "method" });
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(record(r.headers) ?? {})) {
    if (typeof v === "string" && /^[A-Za-z0-9-]{1,64}$/.test(k))
      headers.set(k, v);
  }
  if (r.body !== undefined && typeof r.body !== "string")
    throw new ApiError(ERRORS.invalid, { field: "body" });
  let url: URL;
  try {
    url = new URL(r.url);
  } catch {
    throw new ApiError(ERRORS.invalid, { field: "url" });
  }
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (
      !/^https?:$/.test(url.protocol) ||
      !hostAllowed(m.permissions.hosts, url)
    ) {
      throw new ApiError(ERRORS.pluginHostDenied, { host: url.origin });
    }
    const res = await doFetch(url, {
      method,
      headers,
      ...(r.body !== undefined && method !== "GET" && method !== "HEAD"
        ? { body: r.body }
        : {}),
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength > FETCH_MAX_BYTES) throw new ApiError(ERRORS.tooLarge);
    const out: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      // 插件拿不到对方种的 cookie：cookie 要插件自己存、自己带
      if (k !== "set-cookie") out[k] = v;
    });
    return {
      status: res.status,
      headers: out,
      body: new TextDecoder().decode(buf),
      url: url.href,
    };
  }
  throw new ApiError(ERRORS.pluginHostDenied, { host: url.origin });
}

/** 插件自己的推送流：设置变了之类，SSE 的写法和主人那条一样 */
function eventStream(
  id: string,
  state: PluginState,
  media: MediaService | undefined,
  signal: AbortSignal,
): Response {
  const enc = new TextEncoder();
  let stop = (): void => {};
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const send = (
        e:
          | PluginEvent
          | { type: "ping" }
          | ({ type: "media.changed" } & MediaState),
      ): void => {
        c.enqueue(
          enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`),
        );
      };
      send({ type: "ping" });
      const timer = setInterval(() => send({ type: "ping" }), 15_000);
      const unsubscribe = state.subscribe(id, send);
      // 只有声明了 media 的插件才收得到正在播放（调用方已查过，没声明时 media 是 undefined）
      const unsubscribeMedia = media?.subscribe((s) =>
        send({ type: "media.changed", ...s }),
      );
      stop = () => {
        clearInterval(timer);
        unsubscribe();
        unsubscribeMedia?.();
      };
      signal.addEventListener("abort", () => {
        stop();
        try {
          c.close();
        } catch {
          // 已经关了：页面先断的
        }
      });
    },
    cancel() {
      stop();
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
    },
  });
}

/** 正在播放：插件没声明 media 就不给（adr-010 §3） */
function mediaOf(m: PluginManifest, deps: PluginApiDeps): MediaService {
  if (!m.permissions.media)
    throw new ApiError(ERRORS.pluginPermission, { name: "media" });
  if (!deps.media) throw new ApiError(ERRORS.mediaUnavailable);
  return deps.media;
}

/** 处理一个插件请求；id 是 URL 的主机名，调用方已经确认它装着并且开着 */
export async function handlePluginApi(
  req: Request,
  id: string,
  deps: PluginApiDeps,
): Promise<Response> {
  const traceId = randomBytes(6).toString("base64url");
  const action = new URL(req.url).pathname.slice(API_PREFIX.length);
  try {
    const active = deps.service.active(id);
    if (!active) throw new ApiError(ERRORS.pluginNotFound, { id });
    const m = active.manifest;
    if (req.method === "GET") {
      switch (action) {
        case "getContext":
          return reply(
            ok(
              {
                id,
                apiVersion: PLUGIN_API_VERSION,
                settings: deps.state.settings(id, m.settings.fields),
              },
              traceId,
            ),
            200,
          );
        case "getData":
          return reply(ok(deps.state.data(id), traceId), 200);
        case "events":
          return eventStream(
            id,
            deps.state,
            m.permissions.media ? deps.media : undefined,
            req.signal,
          );
        case "getMedia":
          return reply(ok(mediaOf(m, deps).state(), traceId), 200);
      }
      throw new ApiError(ERRORS.notFound);
    }
    if (req.method !== "POST") throw new ApiError(ERRORS.methodNotAllowed);
    // 改东西的一律要 JSON：跨来源的 JSON 请求先要预检，我们不回预检，多一道门（adr-009 补记）
    if (req.headers.get("content-type") !== "application/json")
      throw new ApiError(ERRORS.badJson);
    const text = await req.text();
    if (text.length > BODY_MAX_BYTES) throw new ApiError(ERRORS.tooLarge);
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      throw new ApiError(ERRORS.badJson);
    }
    const r = record(body) ?? {};
    switch (action) {
      case "saveData":
        deps.state.saveData(id, r.data);
        return reply(ok(null, traceId), 200);
      case "updateWidget": {
        if (typeof r.widget !== "string")
          throw new ApiError(ERRORS.invalid, { field: "widget" });
        deps.service.setWidgetView(id, r.widget, r.view ?? null);
        return reply(ok(null, traceId), 200);
      }
      case "reportError":
        // 宿主页面里 activate 抛错时报上来（files.ts 的 hostPage）
        deps.service.fail(
          id,
          typeof r.message === "string" ? r.message : "activate failed",
        );
        return reply(ok(null, traceId), 200);
      case "openDesktop":
      case "closeDesktop": {
        if (typeof r.card !== "string")
          throw new ApiError(ERRORS.invalid, { field: "card" });
        if (!deps.desktop) throw new ApiError(ERRORS.notFound);
        const cards =
          action === "openDesktop"
            ? deps.desktop.show(id, r.card, m)
            : deps.desktop.hide(id, r.card);
        return reply(ok(cards, traceId), 200);
      }
      case "controlMedia": {
        const action = readMediaAction(body);
        if (!action) throw new ApiError(ERRORS.invalid, { field: "action" });
        return reply(ok(await mediaOf(m, deps).control(action), traceId), 200);
      }
      case "fetch":
        return reply(
          ok(await proxyFetch(m, body, deps.fetch ?? fetch), traceId),
          200,
        );
    }
    throw new ApiError(ERRORS.notFound);
  } catch (err) {
    if (err instanceof ApiError)
      return reply(
        fail(err.def, err.params, traceId),
        httpStatus(err.def.code),
      );
    return reply(fail(ERRORS.internal, {}, traceId), 500);
  }
}
