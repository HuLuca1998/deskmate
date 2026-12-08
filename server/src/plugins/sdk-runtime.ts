/**
 * 插件拿到的 ctx（docs/adr-009-外来插件与热安装.md §1、§3）：这个文件编好后由协议原样发给插件页面，
 * 地址是 deskmate-plugin://<id>/__deskmate/sdk.js。它跑在插件的沙箱页面里，不是主进程：
 * 不许 import 任何东西，只用网页标准能力（fetch、EventSource、postMessage）。
 * 插件的宿主页面和自带页面都用它：`const ctx = await connect()`。
 */

import type {
  Frame,
  HttpReply,
  NowPlaying,
  PageGlobals,
  PluginContext,
  PluginToolSpec,
  Presence,
  Theme,
  Values,
} from "./sdk-types.ts";

export type {
  Frame,
  HttpReply,
  NowPlaying,
  PluginContext,
  PluginToolSpec,
  Presence,
  Theme,
  Values,
} from "./sdk-types.ts";

/** 工具的返回值变成 MCP 的结果 */
function toolResult(out: unknown): Record<string, unknown> {
  if (typeof out === "string")
    return { content: [{ type: "text", text: out }] };
  const r = out as { content?: unknown } | null;
  if (r && typeof r === "object" && Array.isArray(r.content))
    return r as Record<string, unknown>;
  return {
    content: [{ type: "text", text: JSON.stringify(out ?? null) }],
    ...(out !== null && typeof out === "object"
      ? { structuredContent: out }
      : {}),
  };
}

export class PluginApiError extends Error {
  readonly code: number;
  readonly params: Record<string, unknown>;
  constructor(code: number, msg: string, params: Record<string, unknown>) {
    super(msg);
    this.code = code;
    this.params = params;
  }
}

async function call(action: string, body?: unknown): Promise<unknown> {
  const res = await fetch(
    `/__api/v1/${action}`,
    body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const env = (await res.json()) as {
    code: number;
    msg: string;
    params?: Record<string, unknown>;
    data?: unknown;
  };
  if (env.code !== 0)
    throw new PluginApiError(env.code, env.msg, env.params ?? {});
  return env.data;
}

function readTheme(raw: unknown): Theme | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  if (
    r.type !== "deskmate:theme" ||
    (r.scheme !== "light" && r.scheme !== "dark")
  )
    return undefined;
  if (
    typeof r.locale !== "string" ||
    typeof r.vars !== "object" ||
    r.vars === null
  )
    return undefined;
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(r.vars)) {
    if (
      /^--[a-z0-9-]{1,40}$/.test(k) &&
      typeof v === "string" &&
      v.length < 200
    )
      vars[k] = v;
  }
  return { scheme: r.scheme, locale: r.locale, vars };
}

/**
 * 主题：模块一加载就开始听，不等 connect() 连上宿主——客户端在 iframe 加载完就发主题，
 * 等连上再听会落空（界面一侧实测，2026-12-01）。听上以后告诉父页面一声，客户端收到 ready 再发一次。
 */
const page = globalThis as unknown as PageGlobals;
let theme: Theme | undefined;
let visible = true;
let frame: Frame | undefined;
const visibilityFns = new Set<(visible: boolean) => void>();
const frameFns = new Set<(frame: Frame) => void>();
function nonnegative(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
function readFrame(r: Record<string, unknown>): Frame | undefined {
  if (!nonnegative(r.width) || !nonnegative(r.height)) return;
  const cells = r.cells as Record<string, unknown> | undefined;
  if (
    r.cells !== undefined &&
    (!cells ||
      typeof cells !== "object" ||
      !nonnegative(cells.w) ||
      !nonnegative(cells.h))
  )
    return;
  if (r.mode !== undefined && r.mode !== "card" && r.mode !== "expanded")
    return;
  return {
    width: r.width,
    height: r.height,
    ...(cells ? { cells: { w: cells.w as number, h: cells.h as number } } : {}),
    ...(r.mode ? { mode: r.mode } : {}),
  };
}
const themeFns = new Set<(t: Theme) => void>();
// 只认父页面（客户端）发来的：别的来源发的同样形状的消息不理
page.addEventListener?.("message", (e) => {
  if (e.source !== page.parent) return;
  if (e.data && typeof e.data === "object") {
    const r = e.data as Record<string, unknown>;
    if (
      r.type === "deskmate:visibility" &&
      typeof r.visible === "boolean" &&
      r.visible !== visible
    ) {
      visible = r.visible;
      for (const fn of visibilityFns) fn(visible);
    }
    if (r.type === "deskmate:frame") {
      const next = readFrame(r);
      if (next && JSON.stringify(next) !== JSON.stringify(frame)) {
        frame = next;
        for (const fn of frameFns) fn(next);
      }
    }
  }
  const t = readTheme(e.data);
  if (!t) return;
  theme = t;
  const root = page.document?.documentElement;
  if (root) {
    for (const [k, v] of Object.entries(t.vars)) root.style.setProperty(k, v);
    root.dataset.scheme = t.scheme;
  }
  for (const fn of themeFns) fn(t);
});
if (page.parent && page.parent !== globalThis) {
  (
    page.parent as { postMessage(m: unknown, origin: string): void }
  ).postMessage({ type: "deskmate:ready" }, "*");
}

export async function connect(opts?: {
  role?: "main" | "page";
}): Promise<PluginContext> {
  const g = globalThis as unknown as PageGlobals;
  const info = (await call("getContext")) as {
    id: string;
    apiVersion: string;
    settings: Values;
    api: PluginContext["api"];
  };
  let values = info.settings;
  const settingsFns = new Set<(v: Values) => void>();
  const role = opts?.role === "main" ? "main" : "page";
  const es = new g.EventSource(`/__api/v1/events?role=${role}&topics=`);
  es.addEventListener("settings.changed", (e) => {
    values = (JSON.parse(e.data) as { values: Values }).values;
    for (const fn of settingsFns) fn(values);
  });

  const cacheClearFns = new Set<() => void>();
  es.addEventListener("cache.cleared", () => {
    for (const fn of cacheClearFns) fn();
  });

  const mediaFns = new Set<
    (np: NowPlaying | null, available: boolean) => void
  >();
  es.addEventListener("media.changed", (e) => {
    const s = JSON.parse(e.data) as {
      available: boolean;
      nowPlaying: NowPlaying | null;
    };
    for (const fn of mediaFns) fn(s.nowPlaying, s.available);
  });

  const systemFns = new Set<(snapshot: Record<string, unknown>) => void>();
  es.addEventListener("system.changed", (e) => {
    const s = (JSON.parse(e.data) as { snapshot?: Record<string, unknown> })
      .snapshot;
    if (s) for (const fn of systemFns) fn(s);
  });

  es.addEventListener("resync", () => {
    void (async () => {
      values = ((await call("getContext")) as { settings: Values }).settings;
      for (const fn of settingsFns) fn(values);
      if (mediaFns.size) {
        const s = (await call("getMedia")) as {
          nowPlaying: NowPlaying | null;
          available: boolean;
        };
        for (const fn of mediaFns) fn(s.nowPlaying, s.available);
      }
      if (presenceFns.size)
        receivePresence((await call("getPresence")) as Presence);
      if (systemFns.size) {
        const s = (await call("getSystem")) as Record<string, unknown>;
        for (const fn of systemFns) fn(s);
      }
    })().catch(() => {
      /* 宿主已停用时忽略这次重取，连接由浏览器处理。 */
    });
  });

  let stream: string | undefined;
  const presenceFns = new Set<(p: Presence) => void>();
  const messageFns = new Map<string, Set<(data: unknown) => void>>();
  const dataFns = new Set<(key: string | null) => void>();
  const cacheFns = new Set<(key: string | null) => void>();
  const disposeFns = new Set<() => void | Promise<void>>();
  let knownPresence: Presence | undefined;
  const topics = () => [
    ...(mediaFns.size ? ["media"] : []),
    ...(systemFns.size ? ["system"] : []),
    ...(toolRuns.size && role === "main" ? ["tools"] : []),
    ...(presenceFns.size ? ["presence"] : []),
    ...(messageFns.size ? ["message"] : []),
    ...(dataFns.size ? ["data"] : []),
    ...(cacheFns.size ? ["cache"] : []),
  ];
  const ignore = () => {
    /* 宿主停用后的请求失败由连接重试处理。 */
  };
  let pending = false;
  let previous = "";
  function updateTopics() {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      const next = topics();
      const key = next.join(",");
      if (key === previous) return;
      previous = key;
      if (stream)
        void call("subscribe", { stream, topics: next }).catch(ignore);
    });
  }
  function listen<T>(set: Set<T>, fn: T): () => void {
    set.add(fn);
    updateTopics();
    return () => {
      set.delete(fn);
      updateTopics();
    };
  }
  const reportPresence = () => {
    if (stream && role === "page")
      void call("presence", { stream, visible }).catch(ignore);
  };
  es.addEventListener("hello", (e) => {
    const raw = JSON.parse(e.data) as { stream?: unknown };
    if (typeof raw.stream !== "string") return;
    stream = raw.stream;
    previous = topics().join(",");
    if (previous)
      void call("subscribe", { stream, topics: topics() }).catch(ignore);
    reportPresence();
  });
  const receivePresence = (p: Presence) => {
    knownPresence = p;
    for (const fn of presenceFns) fn(p);
  };
  es.addEventListener("presence.changed", (e) =>
    receivePresence(JSON.parse(e.data) as Presence),
  );
  es.addEventListener("message", (e) => {
    const r = JSON.parse(e.data) as { topic: string; data: unknown };
    for (const fn of messageFns.get(r.topic) ?? []) fn(r.data);
  });
  for (const [type, fns] of [
    ["data.changed", dataFns],
    ["cache.changed", cacheFns],
  ] as const)
    es.addEventListener(type, (e) => {
      for (const fn of fns)
        fn((JSON.parse(e.data) as { key: string | null }).key);
    });
  if (role === "page") visibilityFns.add(reportPresence);
  const dispose = async () => {
    for (const fn of disposeFns) {
      try {
        await fn();
      } catch {
        /* 一个收尾失败不影响其余回调。 */
      }
    }
  };
  if (role === "main")
    Object.assign(globalThis, { __deskmateDispose: dispose });
  else
    page.addEventListener?.("pagehide", () => {
      for (const fn of disposeFns) {
        try {
          void Promise.resolve(fn()).catch(ignore);
        } catch {
          /* 页面正在退出。 */
        }
      }
      visibilityFns.delete(reportPresence);
    });

  // 网关转来的工具调用：只有登记过这个工具的页面回答（一般是后台）
  const toolRuns = new Map<string, PluginToolSpec["run"]>();
  es.addEventListener("tool.call", (e) => {
    const ev = JSON.parse(e.data) as {
      callId: string;
      name: string;
      args: unknown;
    };
    const run = toolRuns.get(ev.name);
    if (!run) return;
    const args =
      typeof ev.args === "object" && ev.args !== null
        ? (ev.args as Record<string, unknown>)
        : {};
    Promise.resolve()
      .then(() => run(args))
      .then(
        (out) =>
          call("toolResult", { callId: ev.callId, result: toolResult(out) }),
        (err: unknown) =>
          call("toolResult", {
            callId: ev.callId,
            error: err instanceof Error ? err.message : String(err),
          }),
      )
      .catch(() => {});
  });

  return {
    id: info.id,
    apiVersion: info.apiVersion,
    api: info.api,
    ui: {
      visible: () => role === "page" && visible,
      frame: () => (role === "page" ? frame : undefined),
      onVisibility(fn) {
        return role === "page" ? listen(visibilityFns, fn) : () => {};
      },
      onFrame(fn) {
        return role === "page" ? listen(frameFns, fn) : () => {};
      },
    },
    onPresence(fn) {
      const off = listen(presenceFns, fn);
      if (knownPresence) fn(knownPresence);
      return off;
    },
    broadcast: async (topic, data) => {
      await call("broadcast", { stream, topic, data });
    },
    onMessage(topic, fn) {
      let fns = messageFns.get(topic);
      if (!fns) {
        fns = new Set();
        messageFns.set(topic, fns);
      }
      const set = fns;
      set.add(fn);
      updateTopics();
      return () => {
        set.delete(fn);
        if (!set.size) messageFns.delete(topic);
        updateTopics();
      };
    },
    onDispose(fn) {
      disposeFns.add(fn);
      return () => {
        disposeFns.delete(fn);
      };
    },
    settings: {
      get: () => values,
      set: async (key, value) => {
        values = (await call("setSettings", {
          values: { [key]: value },
        })) as Values;
        return values;
      },
      onChange(fn) {
        settingsFns.add(fn);
        return () => settingsFns.delete(fn);
      },
    },
    data: {
      onChange: (fn) => listen(dataFns, fn),
      get: async () => (await call("getData")) as Record<string, unknown>,
      save: async (value) => {
        await call("saveData", { data: value });
      },
      read: async (key) => call(`getData?key=${encodeURIComponent(key)}`),
      write: async (key, value) => {
        await call("patchData", { key, value });
      },
    },
    cache: {
      onChange: (fn) => listen(cacheFns, fn),
      get: async () => (await call("getCache")) as Record<string, unknown>,
      save: async (value) => {
        await call("saveCache", { cache: value });
      },
      read: async (key) => call(`getCache?key=${encodeURIComponent(key)}`),
      write: async (key, value) => {
        await call("patchCache", { key, value });
      },
      clear: async () => {
        await call("clearCache", {});
      },
      onCleared(fn) {
        cacheClearFns.add(fn);
        return () => cacheClearFns.delete(fn);
      },
    },
    http: {
      fetch: async (url, init = {}) =>
        (await call("fetch", { url, ...init })) as HttpReply,
    },
    widgets: {
      update: async (widget, view) => {
        await call("updateWidget", { widget, view });
      },
    },
    media: {
      now: async () =>
        ((await call("getMedia")) as { nowPlaying: NowPlaying | null })
          .nowPlaying,
      onChange(fn) {
        return listen(mediaFns, fn);
      },
      control: async (action) => {
        await call("controlMedia", { action });
      },
      seek: async (positionMs) => {
        await call("controlMedia", { action: "seek", positionMs });
      },
      positionAt(np, nowMs = Date.now()) {
        const p = np.positionMs + Math.max(0, nowMs - np.atMs) * np.rate;
        return np.durationMs !== undefined ? Math.min(p, np.durationMs) : p;
      },
    },
    desktop: {
      open: async (card) => {
        await call("openDesktop", { card });
      },
      close: async (card) => {
        await call("closeDesktop", { card });
      },
    },
    pet: {
      setActivity: async (activity) => {
        await call("petSetActivity", { activity });
      },
      react: async (reaction) => {
        await call("petReact", reaction);
      },
    },
    system: {
      snapshot: async () =>
        (await call("getSystem")) as Record<string, unknown>,
      onSnapshot(fn) {
        return listen(systemFns, fn);
      },
    },
    tools: {
      register: async (tools) => {
        toolRuns.clear();
        for (const t of tools) toolRuns.set(t.name, t.run);
        updateTopics();
        await call("registerTools", {
          tools: tools.map(({ run: _run, ...spec }) => spec),
        });
      },
    },
    theme: () => theme,
    onTheme(fn) {
      themeFns.add(fn);
      return () => themeFns.delete(fn);
    },
  };
}
