import { randomBytes } from "node:crypto";
import { fail, ok } from "../contract/api/envelope.ts";
import { ApiError, ERRORS, httpStatus } from "../contract/api/errors.ts";
import { type MediaState, readMediaAction } from "../contract/media.ts";
import { readPetActivityInput, readPetReactionInput } from "../contract/pet.ts";
import type { PluginManifest } from "../contract/plugins/manifest.ts";
import { PLUGIN_API_VERSION } from "../contract/plugins/version.ts";
import type { SystemSnapshot } from "../contract/system-monitor.ts";
import {
  type PluginToolHub,
  readPluginTools,
  type ToolCallEvent,
} from "../mcp/plugin-tools.ts";
import type { MediaService } from "../modules/media/service.ts";
import type { PetService } from "../modules/pet/service.ts";
import type { DesktopCards } from "../modules/plugins/desktop.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import type { PluginEvent, PluginState } from "../modules/plugins/state.ts";
import type { SystemMonitorService } from "../modules/system-monitor/service.ts";
import {
  BlockedAddressError,
  safeRequest,
  TooLargeError,
} from "./safe-http.ts";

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
  /** 灵动岛宠物联动；插件要在清单里声明 pet 才能调（adr-013） */
  pet?: PetService;
  /** 宿主只读系统资源采集；插件要在清单里声明 systemMonitor 才拿得到（adr-015） */
  systemMonitor?: SystemMonitorService;
  /** 插件给 agent 的工具（ctx.tools）；插件要在清单里声明 tools 才能登记（adr-016） */
  tools?: PluginToolHub;
  /** 插件开关自己的桌面卡片（比如歌词菜单页上的「桌面歌词」按钮） */
  desktop?: DesktopCards;
  /** 测试里换成假的 */
  request?: typeof safeRequest;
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
  return declaredHost(hosts, url) !== undefined;
}

/** 清单里和这个地址对上的那一项 */
function declaredHost(hosts: readonly string[], url: URL): string | undefined {
  const scheme = url.protocol.replace(/:$/, "");
  const port = url.port ? `:${url.port}` : "";
  return hosts.find((h) => {
    const m = /^([a-z]+):\/\/(\*\.)?([^:/]+)(:\d+)?$/.exec(h);
    if (!m || m[1] !== scheme || (m[4] ?? "") !== port) return false;
    const base = m[3] ?? "";
    return m[2] ? url.hostname.endsWith(`.${base}`) : url.hostname === base;
  });
}

/** 清单里写的就是字面的本机地址（主人装的时候能看见） */
export function isLiteralLocal(declared: string): boolean {
  const host = /^[a-z]+:\/\/([^:/]+)/.exec(declared)?.[1] ?? "";
  return host === "localhost" || host === "127.0.0.1";
}

/** 代插件发一个 http 请求：只发声明过的地址，自己跟跳转，每一跳都查（ctx.http，adr-009 §3） */
async function proxyFetch(
  m: PluginManifest,
  body: unknown,
  doRequest: typeof safeRequest,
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
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(record(r.headers) ?? {})) {
    // 头的值不许带换行：免得拼出第二个头
    if (
      typeof v === "string" &&
      /^[A-Za-z0-9-]{1,64}$/.test(k) &&
      !/[\r\n]/.test(v)
    )
      headers[k.toLowerCase()] = v;
  }
  if (r.body !== undefined && typeof r.body !== "string")
    throw new ApiError(ERRORS.invalid, { field: "body" });
  let url: URL;
  try {
    url = new URL(r.url);
  } catch {
    throw new ApiError(ERRORS.invalid, { field: "url" });
  }
  let verb = method;
  let payload = r.body as string | undefined;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const declared = /^https?:$/.test(url.protocol)
      ? declaredHost(m.permissions.hosts, url)
      : undefined;
    if (!declared) {
      throw new ApiError(ERRORS.pluginHostDenied, { host: url.origin });
    }
    let res: Awaited<ReturnType<typeof safeRequest>>;
    try {
      res = await doRequest(
        url,
        {
          method: verb,
          headers,
          ...(payload !== undefined && verb !== "GET" && verb !== "HEAD"
            ? { body: payload }
            : {}),
        },
        {
          // 只有清单里写的就是字面的本机地址才许连内网（safe-http.ts）
          allowPrivate: isLiteralLocal(declared),
          timeoutMs: FETCH_TIMEOUT_MS,
          maxBytes: FETCH_MAX_BYTES,
        },
      );
    } catch (err) {
      if (err instanceof BlockedAddressError)
        throw new ApiError(ERRORS.pluginHostDenied, { host: url.origin });
      if (err instanceof TooLargeError) throw new ApiError(ERRORS.tooLarge);
      throw new ApiError(ERRORS.pluginFetch, {
        detail: err instanceof Error ? err.message.slice(0, 120) : "",
      });
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      url = new URL(res.location, url);
      // 303，以及 301/302 收到 POST：照浏览器的做法改成 GET、丢掉 body
      if (
        res.status === 303 ||
        ((res.status === 301 || res.status === 302) && verb === "POST")
      ) {
        verb = "GET";
        payload = undefined;
      }
      continue;
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(res.headers)) {
      // 插件拿不到对方种的 cookie：cookie 要插件自己存、自己带
      if (k !== "set-cookie") out[k] = v;
    }
    return { status: res.status, headers: out, body: res.body, url: url.href };
  }
  throw new ApiError(ERRORS.pluginHostDenied, { host: url.origin });
}

/**
 * 每个插件开着的推送流：插件停用、卸载、更新时统一关掉（docs/rules/04-kernel.md §2「停用时内核统一收掉」）。
 * 不能只靠页面断开时的 abort：页面还开着（面板里），插件却已经停了。
 */
const streams = new Map<string, Set<() => void>>();

export function closePluginStreams(id: string): void {
  for (const close of [...(streams.get(id) ?? [])]) close();
  streams.delete(id);
}

/**
 * 按插件限频（令牌桶）：改东西的调用每秒补 20 次，最多攒 60 次。
 * 插件写错成死循环时，挤不光主人推送流的续传窗口，也不会让主进程一直忙着序列化。
 */
const RATE_PER_SEC = 20;
const RATE_BURST = 60;
const buckets = new Map<string, { tokens: number; at: number }>();

export function takeToken(id: string, now = Date.now()): boolean {
  const b = buckets.get(id) ?? { tokens: RATE_BURST, at: now };
  b.tokens = Math.min(
    RATE_BURST,
    b.tokens + ((now - b.at) / 1000) * RATE_PER_SEC,
  );
  b.at = now;
  buckets.set(id, b);
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

/** 插件自己的推送流：设置变了之类，SSE 的写法和主人那条一样 */
function eventStream(
  id: string,
  state: PluginState,
  media: MediaService | undefined,
  systemMonitor: SystemMonitorService | undefined,
  tools: PluginToolHub | undefined,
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
          | ({ type: "media.changed" } & MediaState)
          | { type: "system.changed"; snapshot: SystemSnapshot }
          | ToolCallEvent,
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
      // 只有声明了 systemMonitor 的插件才触发系统采集。注意：现在是每条流都订，插件后台常驻一条流时采集就一直开着；按主题订阅见 adr-021 §4
      const unsubscribeSystem = systemMonitor?.subscribe((snapshot) =>
        send({ type: "system.changed", snapshot }),
      );
      // 网关转来的工具调用（adr-016）：只推给声明了 tools 的插件
      const unsubscribeTools = tools?.subscribe(id, send);
      stop = () => {
        clearInterval(timer);
        unsubscribe();
        unsubscribeTools?.();
        unsubscribeMedia?.();
        unsubscribeSystem?.();
      };
      const close = (): void => {
        stop();
        try {
          c.close();
        } catch {
          // 已经关了
        }
      };
      let set = streams.get(id);
      if (!set) {
        set = new Set();
        streams.set(id, set);
      }
      set.add(close);
      const forget = stop;
      stop = () => {
        forget();
        streams.get(id)?.delete(close);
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

/** 正在播放：插件没声明 media 就不给；本机用不了也报 mediaUnavailable，让 ctx.media.now() 抛错而不是误报「没在放」（adr-010 §3） */
function mediaOf(m: PluginManifest, deps: PluginApiDeps): MediaService {
  if (!m.permissions.media)
    throw new ApiError(ERRORS.pluginPermission, { name: "media" });
  if (!deps.media?.state().available)
    throw new ApiError(ERRORS.mediaUnavailable);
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
        case "getData": {
          // 带 ?key= 只回那一个键（插件接口 1.1），省得每次拉回整份
          const key = new URL(req.url).searchParams.get("key");
          const all = deps.state.data(id);
          return reply(
            ok(key === null ? all : (all[key] ?? null), traceId),
            200,
          );
        }
        case "getCache": {
          // 插件隔离缓存（插件接口 1.3，adr-014 §2.4）：可随时清理，与 data 分离
          const key = new URL(req.url).searchParams.get("key");
          const all = deps.state.cache(id);
          return reply(
            ok(key === null ? all : (all[key] ?? null), traceId),
            200,
          );
        }
        case "events":
          return eventStream(
            id,
            deps.state,
            m.permissions.media ? deps.media : undefined,
            m.permissions.systemMonitor ? deps.systemMonitor : undefined,
            m.permissions.tools ? deps.tools : undefined,
            req.signal,
          );
        case "getMedia":
          return reply(ok(mediaOf(m, deps).state(), traceId), 200);
        case "getSystem": {
          if (!m.permissions.systemMonitor)
            throw new ApiError(ERRORS.pluginPermission, {
              name: "systemMonitor",
            });
          if (!deps.systemMonitor) throw new ApiError(ERRORS.notFound);
          return reply(ok(await deps.systemMonitor.snapshot(), traceId), 200);
        }
      }
      throw new ApiError(ERRORS.notFound);
    }
    if (req.method !== "POST") throw new ApiError(ERRORS.methodNotAllowed);
    if (!takeToken(id)) throw new ApiError(ERRORS.pluginRateLimited);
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
      case "patchData":
        if (typeof r.key !== "string")
          throw new ApiError(ERRORS.invalid, { field: "key" });
        deps.state.patchData(id, r.key, r.value ?? null);
        return reply(ok(null, traceId), 200);
      case "saveCache":
        deps.state.saveCache(id, r.cache);
        return reply(ok(null, traceId), 200);
      case "patchCache":
        if (typeof r.key !== "string")
          throw new ApiError(ERRORS.invalid, { field: "key" });
        deps.state.patchCache(id, r.key, r.value ?? null);
        return reply(ok(null, traceId), 200);
      case "clearCache":
        deps.state.clearCache(id);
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
            ? deps.desktop.show(id, r.card, m, true)
            : deps.desktop.hide(id, r.card);
        return reply(ok(cards, traceId), 200);
      }
      case "controlMedia": {
        const action = readMediaAction(body);
        if (!action) throw new ApiError(ERRORS.invalid, { field: "action" });
        return reply(ok(await mediaOf(m, deps).control(action), traceId), 200);
      }
      case "petSetActivity": {
        if (!m.permissions.pet)
          throw new ApiError(ERRORS.pluginPermission, { name: "pet" });
        if (!deps.pet) return reply(ok(null, traceId), 200);
        if (r.activity === null) {
          deps.pet.setActivity(id, m, null);
          return reply(ok(null, traceId), 200);
        }
        const input = readPetActivityInput(r.activity);
        if (!input) throw new ApiError(ERRORS.invalid, { field: "activity" });
        deps.pet.setActivity(id, m, input);
        return reply(ok(null, traceId), 200);
      }
      case "petReact": {
        if (!m.permissions.pet)
          throw new ApiError(ERRORS.pluginPermission, { name: "pet" });
        if (!deps.pet) return reply(ok(null, traceId), 200);
        const input = readPetReactionInput(body);
        if (!input) throw new ApiError(ERRORS.invalid, { field: "reaction" });
        deps.pet.react(id, m, input);
        return reply(ok(null, traceId), 200);
      }
      case "registerTools": {
        if (!m.permissions.tools)
          throw new ApiError(ERRORS.pluginPermission, { name: "tools" });
        const tools = readPluginTools(r.tools);
        if (!tools) throw new ApiError(ERRORS.invalid, { field: "tools" });
        deps.tools?.set(id, tools);
        return reply(ok(null, traceId), 200);
      }
      case "toolResult":
        if (!deps.tools?.answer(id, body))
          throw new ApiError(ERRORS.invalid, { field: "callId" });
        return reply(ok(null, traceId), 200);
      case "fetch":
        return reply(
          ok(await proxyFetch(m, body, deps.request ?? safeRequest), traceId),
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
