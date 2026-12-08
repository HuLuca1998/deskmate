/**
 * 插件拿到的 ctx（docs/adr-009-外来插件与热安装.md §1、§3）：这个文件编好后由协议原样发给插件页面，
 * 地址是 deskmate-plugin://<id>/__deskmate/sdk.js。它跑在插件的沙箱页面里，不是主进程：
 * 不许 import 任何东西，只用网页标准能力（fetch、EventSource、postMessage）。
 * 插件的宿主页面和自带页面都用它：`const ctx = await connect()`。
 */

import type * as SDK from "./sdk-types.ts";

export type * from "./sdk-types.ts";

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

async function call<T = unknown>(action: string, body?: unknown): Promise<T> {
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
  const env = (await res.json()) as SDK.SdkEnvelope;
  if (env.code !== 0)
    throw new PluginApiError(env.code, env.msg, env.params ?? {});
  return env.data as T;
}

const command = async (action: string, body: unknown): Promise<void> => {
  await call(action, body);
};

function readTheme(raw: unknown): SDK.Theme | undefined {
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
  const vars = Object.fromEntries(
    Object.entries(r.vars).filter(
      ([k, v]) =>
        /^--[a-z0-9-]{1,40}$/.test(k) &&
        typeof v === "string" &&
        v.length < 200,
    ),
  ) as Record<string, string>;
  return { scheme: r.scheme, locale: r.locale, vars };
}

/**
 * 主题：模块一加载就开始听，不等 connect() 连上宿主——客户端在 iframe 加载完就发主题，
 * 等连上再听会落空（界面一侧实测，2026-12-01）。听上以后告诉父页面一声，客户端收到 ready 再发一次。
 */
const page = globalThis as unknown as SDK.PageGlobals;
let theme: SDK.Theme | undefined;
let visible = true;
let frame: SDK.Frame | undefined;
const visibilityFns = new Set<(visible: boolean) => void>();
const frameFns = new Set<(frame: SDK.Frame) => void>();
function nonnegative(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0;
}
function readFrame(r: Record<string, unknown>): SDK.Frame | undefined {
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
const themeFns = new Set<(t: SDK.Theme) => void>();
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

/** 工作区 SDK 独立工厂；监听按项目合并，在每个 hello 后恢复。 */
function createWorkspace(es: InstanceType<SDK.PageGlobals["EventSource"]>) {
  let stream: string | undefined;
  const watches = new Map<
    string,
    Set<(n: SDK.WorkspaceInvalidation) => void>
  >();
  const query = (action: string, project: string, opts: object = {}) =>
    `${action}?${new URLSearchParams(
      Object.entries({ project, ...opts })
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)]),
    )}`;
  const reset = (project: string) => {
    for (const fn of watches.get(project) ?? [])
      fn({
        project,
        epoch: 0,
        seq: 0,
        invalidatedDirs: [],
        invalidatedFiles: [],
        dirsOnly: false,
        git: { worktree: false, shared: false },
        resyncRequired: true,
      });
  };
  const subscribe = (project: string) => {
    if (!stream) return;
    const current = stream;
    void call("workspace.watch", { stream, project })
      .then(() => {
        if (current === stream) reset(project);
      })
      .catch(() => {});
  };
  es.addEventListener("hello", (e) => {
    const next = JSON.parse(e.data) as { stream?: unknown };
    if (typeof next.stream !== "string") return;
    stream = next.stream;
    for (const project of watches.keys()) subscribe(project);
  });
  es.addEventListener("workspace.invalidated", (e) => {
    const n = JSON.parse(e.data) as SDK.WorkspaceInvalidation;
    for (const fn of watches.get(n.project) ?? []) fn(n);
  });
  es.addEventListener("resync", () => {
    for (const project of watches.keys()) reset(project);
  });
  const workspace: SDK.PluginContext["workspace"] = {
    projects: () => call("workspace.projects"),
    request: async (project) =>
      (await call<{ granted: boolean }>("workspace.request", { project }))
        .granted,
    list: (project, dir, opts) =>
      call(query("workspace.list", project, { dir, ...opts })),
    stat: (project, paths) => call("workspace.stat", { project, paths }),
    read: (project, path, opts) =>
      call(query("workspace.read", project, { path, ...opts })),
    contentUrl: (project, path) =>
      `/__api/v1/${query("workspace.content", project, { path })}`,
    watch(project, fn) {
      let fns = watches.get(project);
      if (!fns) {
        fns = new Set();
        watches.set(project, fns);
        subscribe(project);
      }
      const set = fns;
      const listener = (n: SDK.WorkspaceInvalidation) => fn(n);
      set.add(listener);
      return () => {
        if (!set.delete(listener) || set.size) return;
        watches.delete(project);
        if (stream)
          void call("workspace.unwatch", { stream, project }).catch(() => {});
      };
    },
  };
  const git = Object.fromEntries(
    "repo status log refs worktrees stashes numstat diff"
      .split(" ")
      .map((method) => [
        method,
        (project: string, arg?: string | object, opts?: object) =>
          call(
            query(
              `git.${method}`,
              project,
              typeof arg === "string" ? { path: arg, ...opts } : arg,
            ),
          ),
      ]),
  ) as unknown as SDK.PluginContext["git"];
  return { workspace, git };
}

export async function connect(opts?: {
  role?: "main" | "page";
}): Promise<SDK.PluginContext> {
  const info = await call<SDK.SdkContextInfo>("getContext");
  let values = info.settings;
  const settingsFns = new Set<(v: SDK.Values) => void>();
  const role = opts?.role === "main" ? "main" : "page";
  const es = new page.EventSource(`/__api/v1/events?role=${role}&topics=`);
  es.addEventListener("settings.changed", (e) => {
    values = (JSON.parse(e.data) as { values: SDK.Values }).values;
    for (const fn of settingsFns) fn(values);
  });

  const cacheClearFns = new Set<() => void>();
  es.addEventListener("cache.cleared", () => {
    for (const fn of cacheClearFns) fn();
  });

  const mediaFns = new Set<
    (np: SDK.NowPlaying | null, available: boolean) => void
  >();
  es.addEventListener("media.changed", (e) => {
    const s = JSON.parse(e.data) as SDK.SdkMediaState;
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
      values = ((await call("getContext")) as { settings: SDK.Values })
        .settings;
      for (const fn of settingsFns) fn(values);
      if (mediaFns.size) {
        const s = await call<SDK.SdkMediaState>("getMedia");
        for (const fn of mediaFns) fn(s.nowPlaying, s.available);
      }
      if (presenceFns.size)
        receivePresence((await call("getPresence")) as SDK.Presence);
      if (systemFns.size) {
        const s = (await call("getSystem")) as Record<string, unknown>;
        for (const fn of systemFns) fn(s);
      }
    })().catch(() => {
      /* 宿主已停用时忽略这次重取，连接由浏览器处理。 */
    });
  });

  let stream: string | undefined;
  const presenceFns = new Set<(p: SDK.Presence) => void>();
  const messageFns = new Map<string, Set<(data: unknown) => void>>();
  const dataFns = new Set<(key: string | null) => void>();
  const cacheFns = new Set<(key: string | null) => void>();
  const disposeFns = new Set<() => void | Promise<void>>();
  let knownPresence: SDK.Presence | undefined;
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
  const receivePresence = (p: SDK.Presence) => {
    knownPresence = p;
    for (const fn of presenceFns) fn(p);
  };
  es.addEventListener("presence.changed", (e) =>
    receivePresence(JSON.parse(e.data) as SDK.Presence),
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
  const toolRuns = new Map<string, SDK.PluginToolSpec["run"]>();
  es.addEventListener("tool.call", (e) => {
    const ev = JSON.parse(e.data) as SDK.SdkToolCall;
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

  function store(
    kind: "Data" | "Cache",
    fns: Set<(key: string | null) => void>,
  ): SDK.PluginContext["data"] {
    return {
      onChange: (fn) => listen(fns, fn),
      get: () => call(`get${kind}`),
      save: async (value) => {
        await call(`save${kind}`, { [kind.toLowerCase()]: value });
      },
      read: (key) => call(`get${kind}?key=${encodeURIComponent(key)}`),
      write: async (key, value) => {
        await call(`patch${kind}`, { key, value });
      },
    };
  }
  return {
    ...createWorkspace(es),
    id: info.id,
    apiVersion: info.apiVersion,
    api: info.api,
    ui: {
      visible: () => role === "page" && visible,
      frame: () => (role === "page" ? frame : undefined),
      onVisibility: (fn) =>
        role === "page" ? listen(visibilityFns, fn) : () => {},
      onFrame: (fn) => (role === "page" ? listen(frameFns, fn) : () => {}),
    },
    onPresence(fn) {
      const off = listen(presenceFns, fn);
      if (knownPresence) fn(knownPresence);
      return off;
    },
    broadcast: (topic, data) => command("broadcast", { stream, topic, data }),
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
    onDispose: (fn) => listen(disposeFns, fn),
    settings: {
      get: () => values,
      set: async (key, value) => {
        values = (await call("setSettings", {
          values: { [key]: value },
        })) as SDK.Values;
        return values;
      },
      onChange: (fn) => listen(settingsFns, fn),
    },
    data: store("Data", dataFns),
    cache: {
      ...store("Cache", cacheFns),
      clear: () => command("clearCache", {}),
      onCleared: (fn) => listen(cacheClearFns, fn),
    },
    http: {
      fetch: (url, init = {}) => call("fetch", { url, ...init }),
    },
    widgets: {
      update: (widget, view) => command("updateWidget", { widget, view }),
    },
    media: {
      now: async () => (await call<SDK.SdkMediaState>("getMedia")).nowPlaying,
      onChange: (fn) => listen(mediaFns, fn),
      control: (action) => command("controlMedia", { action }),
      seek: (positionMs) =>
        command("controlMedia", { action: "seek", positionMs }),
      positionAt(np, nowMs = Date.now()) {
        const p = np.positionMs + Math.max(0, nowMs - np.atMs) * np.rate;
        return np.durationMs !== undefined ? Math.min(p, np.durationMs) : p;
      },
    },
    desktop: {
      open: (card) => command("openDesktop", { card }),
      close: (card) => command("closeDesktop", { card }),
    },
    pet: {
      setActivity: (activity) => command("petSetActivity", { activity }),
      react: (reaction) => command("petReact", reaction),
    },
    system: {
      snapshot: () => call("getSystem"),
      onSnapshot: (fn) => listen(systemFns, fn),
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
    onTheme: (fn) => listen(themeFns, fn),
  };
}
