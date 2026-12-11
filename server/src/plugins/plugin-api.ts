import { randomBytes } from "node:crypto";
import { fail, ok } from "../contract/api/envelope.ts";
import { ApiError, ERRORS, httpStatus } from "../contract/api/errors.ts";
import { readMediaAction } from "../contract/media.ts";
import { readPetActivityInput, readPetReactionInput } from "../contract/pet.ts";
import type { PluginManifest } from "../contract/plugins/manifest.ts";
import { PLUGIN_API_VERSION } from "../contract/plugins/version.ts";
import { type PluginToolHub, readPluginTools } from "../mcp/plugin-tools.ts";
import type { MediaService } from "../modules/media/service.ts";
import type { PetService } from "../modules/pet/service.ts";
import type { DesktopCards } from "../modules/plugins/desktop.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { dataQuotaBytes, type PluginState } from "../modules/plugins/state.ts";
import type { SystemMonitorService } from "../modules/system-monitor/service.ts";
import type { WorkspaceService } from "../modules/workspace/service.ts";
import { handleWorkspaceApi } from "./plugin-workspace.ts";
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

import {
  broadcast,
  eventStream,
  getPresence,
  setPresence,
  subscribeStream,
} from "./plugin-streams.ts";

export { closePluginStreams } from "./plugin-streams.ts";

export const API_PREFIX = "/__api/v1/";
/** 代发的请求最多等多久、回来的东西最多多大 */
const FETCH_TIMEOUT_MS = 15_000;
const FETCH_MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const BODY_MAX_BYTES = 1024 * 1024;

export interface PluginApiDeps {
  service: PluginService;
  workspace?: WorkspaceService;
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

/** 按键读一份数据：只认它自己的键（?key=constructor 不该回原型上的东西） */
const own = (all: Record<string, unknown>, key: string): unknown =>
  Object.hasOwn(all, key) ? all[key] : null;

/** 这些头由宿主自己定，插件不许设：能改它们就能让请求和声明的地址对不上、或者把连接弄乱 */
const FORBIDDEN_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "upgrade",
]);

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
      !FORBIDDEN_HEADERS.has(k.toLowerCase()) &&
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

/** 正在播放：插件没声明 media 就不给；本机用不了也报 mediaUnavailable，让 ctx.media.now() 抛错而不是误报「没在放」（adr-010 §3） */
function mediaOf(m: PluginManifest, deps: PluginApiDeps): MediaService {
  if (!m.permissions.media)
    throw new ApiError(ERRORS.pluginPermission, { name: "media" });
  if (!deps.media?.state().available)
    throw new ApiError(ERRORS.mediaUnavailable);
  return deps.media;
}

/** 一次调用里动作拿得到的东西；r 是请求体当对象看（GET 是空的），body 是请求体原样 */
interface Call {
  id: string;
  m: PluginManifest;
  deps: PluginApiDeps;
  req: Request;
  body: unknown;
  r: Record<string, unknown>;
}
/** 一个动作：get 是只读的（GET、不限频），别的一律 POST JSON；run 回的是数据，信封由入口统一包 */
interface Action {
  get?: true;
  run(c: Call): unknown;
}

const need = (c: Call, name: "pet" | "tools" | "systemMonitor") => {
  if (!c.m.permissions[name])
    throw new ApiError(ERRORS.pluginPermission, { name });
};
const text = (value: unknown, field: string): string => {
  if (typeof value !== "string") throw new ApiError(ERRORS.invalid, { field });
  return value;
};
/** 按键读一份（?key=，插件接口 1.1）；不带是整份 */
const keyed = (c: Call, all: Record<string, unknown>) => {
  const key = new URL(c.req.url).searchParams.get("key");
  return key === null ? all : own(all, key);
};

/**
 * 插件能调的全部动作（工作区那一组在 plugin-workspace.ts）。加一个动作 = 加一行：
 * 方法、限频、读请求体、包信封、出错的回法都在下面的入口里统一做。
 */
const ACTIONS: Record<string, Action> = {
  getContext: {
    get: true,
    run: ({ id, m, deps }) => ({
      id,
      apiVersion: PLUGIN_API_VERSION,
      api: {
        version: PLUGIN_API_VERSION,
        // 逐项列出：清单以后加的字段不会顺手漏给插件当成能力
        granted: {
          hosts: m.permissions.hosts,
          media: m.permissions.media,
          pet: m.permissions.pet,
          systemMonitor: m.permissions.systemMonitor,
          tools: m.permissions.tools,
          workspace: {
            files: m.permissions.workspace?.files === "read",
            git: m.permissions.workspace?.git === "read",
            gitWrite: m.permissions.workspace?.gitWrite === true,
          },
          context: m.permissions.context === true,
          freeTools: m.permissions.freeTools ?? [],
          dataQuota: m.permissions.dataQuota ?? 1,
        },
      },
      settings: deps.state.settings(id, m.settings.fields),
    }),
  },
  getData: { get: true, run: (c) => keyed(c, c.deps.state.data(c.id)) },
  // 插件隔离缓存（插件接口 1.3，adr-014 §2.4）：可随时清理，与 data 分离
  getCache: { get: true, run: (c) => keyed(c, c.deps.state.cache(c.id)) },
  events: { get: true, run: (c) => eventStream(c.id, c.m, c.deps, c.req) },
  getPresence: { get: true, run: (c) => getPresence(c.id) },
  getMedia: { get: true, run: (c) => mediaOf(c.m, c.deps).state() },
  getSystem: {
    get: true,
    run: (c) => {
      need(c, "systemMonitor");
      if (!c.deps.systemMonitor) throw new ApiError(ERRORS.notFound);
      return c.deps.systemMonitor.snapshot();
    },
  },
  subscribe: { run: (c) => subscribeStream(c.id, c.r.stream, c.r.topics) },
  presence: { run: (c) => setPresence(c.id, c.r.stream, c.r.visible) },
  broadcast: { run: (c) => broadcast(c.id, c.r.stream, c.r.topic, c.r.data) },
  setSettings: {
    run: (c) =>
      (c.deps.service.updateSettings(c.id, c.r.values) as { values: unknown })
        .values,
  },
  saveData: {
    run: (c) =>
      c.deps.state.saveData(
        c.id,
        c.r.data,
        dataQuotaBytes(c.m.permissions.dataQuota),
      ),
  },
  patchData: {
    run: (c) =>
      c.deps.state.patchData(
        c.id,
        text(c.r.key, "key"),
        c.r.value ?? null,
        dataQuotaBytes(c.m.permissions.dataQuota),
      ),
  },
  saveCache: { run: (c) => c.deps.state.saveCache(c.id, c.r.cache) },
  patchCache: {
    run: (c) =>
      c.deps.state.patchCache(c.id, text(c.r.key, "key"), c.r.value ?? null),
  },
  clearCache: { run: (c) => c.deps.state.clearCache(c.id) },
  updateWidget: {
    run: (c) =>
      c.deps.service.setWidgetView(
        c.id,
        text(c.r.widget, "widget"),
        c.r.view ?? null,
      ),
  },
  // 宿主页面里 activate 抛错时报上来（files.ts 的 hostPage）
  reportError: {
    run: (c) =>
      c.deps.service.reportError(
        c.id,
        typeof c.r.message === "string" ? c.r.message : "activate failed",
        c.r.phase,
      ),
  },
  openDesktop: {
    run: (c) => desktopOf(c).show(c.id, text(c.r.card, "card"), c.m, true),
  },
  closeDesktop: {
    run: (c) => desktopOf(c).hide(c.id, text(c.r.card, "card")),
  },
  controlMedia: {
    run: (c) => {
      const action = readMediaAction(c.body);
      if (!action) throw new ApiError(ERRORS.invalid, { field: "action" });
      return mediaOf(c.m, c.deps).control(action);
    },
  },
  petSetActivity: {
    run: (c) => {
      need(c, "pet");
      const input =
        c.r.activity === null ? null : readPetActivityInput(c.r.activity);
      if (input === undefined)
        throw new ApiError(ERRORS.invalid, { field: "activity" });
      c.deps.pet?.setActivity(c.id, c.m, input);
    },
  },
  petReact: {
    run: (c) => {
      need(c, "pet");
      const input = readPetReactionInput(c.body);
      if (!input) throw new ApiError(ERRORS.invalid, { field: "reaction" });
      c.deps.pet?.react(c.id, c.m, input);
    },
  },
  registerTools: {
    run: (c) => {
      need(c, "tools");
      const tools = readPluginTools(c.r.tools);
      if (!tools) throw new ApiError(ERRORS.invalid, { field: "tools" });
      c.deps.tools?.set(c.id, tools);
    },
  },
  toolResult: {
    run: (c) => {
      if (!c.deps.tools?.answer(c.id, c.body))
        throw new ApiError(ERRORS.invalid, { field: "callId" });
    },
  },
  fetch: { run: (c) => proxyFetch(c.m, c.body, c.deps.request ?? safeRequest) },
};

function desktopOf(c: Call): DesktopCards {
  // 先查参数再查接没接上：和原来的顺序一样
  text(c.r.card, "card");
  if (!c.deps.desktop) throw new ApiError(ERRORS.notFound);
  return c.deps.desktop;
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
    if (action.startsWith("workspace.") || action.startsWith("git.")) {
      // 改东西的和别的 POST 一样限频（请求授权、订监听也算）
      if (req.method === "POST" && !takeToken(id))
        throw new ApiError(ERRORS.pluginRateLimited);
      return await handleWorkspaceApi(req, id, action, m, deps);
    }
    const found = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
    let body: unknown = null;
    if (req.method === "GET") {
      if (!found?.get) throw new ApiError(ERRORS.notFound);
    } else {
      if (req.method !== "POST") throw new ApiError(ERRORS.methodNotAllowed);
      if (!takeToken(id)) throw new ApiError(ERRORS.pluginRateLimited);
      // 改东西的一律要 JSON：跨来源的 JSON 请求先要预检，我们不回预检，多一道门（adr-009 补记）
      if (req.headers.get("content-type") !== "application/json")
        throw new ApiError(ERRORS.badJson);
      const raw = await req.text();
      if (raw.length > BODY_MAX_BYTES) throw new ApiError(ERRORS.tooLarge);
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        throw new ApiError(ERRORS.badJson);
      }
      if (!found || found.get) throw new ApiError(ERRORS.notFound);
    }
    const out = await found.run({
      id,
      m,
      deps,
      req,
      body,
      r: record(body) ?? {},
    });
    // 推送流自己就是回复；别的都是数据，包进信封
    return out instanceof Response ? out : reply(ok(out ?? null, traceId), 200);
  } catch (err) {
    if (err instanceof ApiError)
      return reply(
        fail(err.def, err.params, traceId),
        httpStatus(err.def.code),
      );
    // 调用方自己走了（页面关了、切走了）：不是宿主的毛病，不记
    if (req.signal.aborted)
      return reply(fail(ERRORS.internal, {}, traceId), 500);
    // 宿主自己的毛病：记下来，带着回给插件的那个 traceId，两头才对得上
    console.error(`plugin api ${id}/${action} failed [${traceId}]`, err);
    return reply(fail(ERRORS.internal, {}, traceId), 500);
  }
}
