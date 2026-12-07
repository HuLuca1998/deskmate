/**
 * 插件拿到的 ctx（docs/adr-009-外来插件与热安装.md §1、§3）：这个文件编好后由协议原样发给插件页面，
 * 地址是 deskmate-plugin://<id>/__deskmate/sdk.js。它跑在插件的沙箱页面里，不是主进程：
 * 不许 import 任何东西，只用网页标准能力（fetch、EventSource、postMessage）。
 * 插件的宿主页面和自带页面都用它：`const ctx = await connect()`。
 */

type Values = Record<string, boolean | number | string>;

/** 页面里能用到的几样全局：主进程的类型里没有 DOM，这里只声明用到的 */
interface PageGlobals {
  EventSource: new (
    url: string,
  ) => {
    addEventListener(type: string, fn: (e: { data: string }) => void): void;
    close(): void;
  };
  addEventListener?(
    type: "message",
    fn: (e: { source: unknown; data: unknown }) => void,
  ): void;
  parent?: unknown;
  document?: {
    documentElement: {
      style: { setProperty(k: string, v: string): void };
      dataset: Record<string, string>;
    };
  };
}

export interface HttpReply {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** 跟完跳转后的地址 */
  url: string;
}

export interface Theme {
  scheme: "light" | "dark";
  locale: string;
  /** 主题变量：--background、--foreground…… 页面应当只用这些来配色 */
  vars: Record<string, string>;
}

/** 正在播放：形状同 server/src/contract/media.ts 的 NowPlaying（这里不能 import，抄一份） */
export interface NowPlaying {
  trackKey: string;
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  /** 在 atMs（Unix 毫秒）那一刻播到 positionMs，按 rate 往后走；用 ctx.media.positionAt 算现在的位置 */
  positionMs: number;
  atMs: number;
  rate: number;
  playing: boolean;
  player: string;
  /** 封面 data URL：只有 now() 回的带，推送来的不带 */
  artwork?: string;
}

export interface PluginContext {
  id: string;
  apiVersion: string;
  settings: {
    get(): Values;
    onChange(fn: (values: Values) => void): () => void;
  };
  data: {
    get(): Promise<Record<string, unknown>>;
    save(value: Record<string, unknown>): Promise<void>;
    /** 只读一个键（插件接口 1.1）；没有是 null */
    read(key: string): Promise<unknown>;
    /** 只改一个键，别的键不动；几个页面和后台同时存也不会互相盖掉（插件接口 1.1）。null 是删掉 */
    write(key: string, value: unknown): Promise<void>;
  };
  /** 独立隔离的可清理缓存（插件接口 1.3，存 ~/.deskmate/cache/plugins/<id>/，如歌词缓存） */
  cache: {
    get(): Promise<Record<string, unknown>>;
    save(value: Record<string, unknown>): Promise<void>;
    read(key: string): Promise<unknown>;
    write(key: string, value: unknown): Promise<void>;
    clear(): Promise<void>;
    /** 主人在设置里清空本插件缓存时触发，插件应同步失效内存缓存 */
    onCleared(fn: () => void): () => void;
  };
  /** 代发 http：只能发清单里声明过的地址，不受跨域限制（adr-009 §3） */
  http: {
    fetch(
      url: string,
      init?: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
      },
    ): Promise<HttpReply>;
  };
  /** 交一个组件现在的样子；null 撤回。样子的种类见界面层的组件样式 */
  widgets: {
    update(widget: string, view: Record<string, unknown> | null): Promise<void>;
  };
  /** 正在播放：清单里要声明 permissions.media（adr-010 §3） */
  media: {
    /** 现在在放什么，带封面；读不到（没声明权限、这台电脑用不了）时抛 PluginApiError */
    now(): Promise<NowPlaying | null>;
    /** 换歌、暂停、拖进度时来一次，不带封面；available 为 false 表示这台电脑读不到 */
    onChange(
      fn: (np: NowPlaying | null, available: boolean) => void,
    ): () => void;
    control(
      action: "play" | "pause" | "toggle" | "next" | "previous",
    ): Promise<void>;
    seek(positionMs: number): Promise<void>;
    /** 现在大概播到哪（毫秒） */
    positionAt(np: NowPlaying, nowMs?: number): number;
  };
  /** 开关自己的桌面卡片（清单 contributes.desktop 里声明的） */
  desktop: {
    open(card: string): Promise<void>;
    close(card: string): Promise<void>;
  };
  /** 灵动岛宠物联动（插件接口 1.2，清单需声明 permissions.pet，adr-013） */
  pet: {
    setActivity(
      activity: {
        event?: string;
        state: "vibing" | "working" | "waiting" | "sleeping" | "error";
        posture?: "roam" | "perch";
        tempo?: "slow" | "normal" | "fast";
        bubble?: string;
        action?: { type: "openPanel" | "openDesktop"; target: string };
      } | null,
    ): Promise<void>;
    react(reaction: {
      event?: string;
      kind: "notify" | "celebrate" | "hop" | "wave" | "curious" | "error";
      mood?: "info" | "ok" | "warn" | "danger";
      bubble?: string;
      durationMs?: number;
      action?: { type: "openPanel" | "openDesktop"; target: string };
    }): Promise<void>;
  };
  /** 宿主只读系统资源监控（插件接口 1.4，清单需声明 permissions.systemMonitor，adr-015） */
  system: {
    snapshot(): Promise<Record<string, unknown>>;
    onSnapshot(fn: (snapshot: Record<string, unknown>) => void): () => void;
  };
  /**
   * 给 agent 的工具（插件接口 1.5，清单需声明 permissions.tools，adr-016）：经 Deskmate 的 MCP 网关交给 agent。
   * 每次调用整组换掉；run 回字符串就当文字，回对象就连文字带结构一起交回。在后台（宿主页面）里登记。
   */
  tools: {
    register(tools: PluginToolSpec[]): Promise<void>;
  };
  /** 只在页面里有：客户端交来的主题和语言（宿主页面里一直是 undefined） */
  theme(): Theme | undefined;
  onTheme(fn: (theme: Theme) => void): () => void;
}

export interface PluginToolSpec {
  /** 小写字母开头，小写字母、数字、下划线 */
  name: string;
  title?: string;
  /** 写给模型看的：做什么、什么时候该调 */
  description: string;
  /** 参数的 JSON Schema，不填是无参数 */
  inputSchema?: Record<string, unknown>;
  /** 只看 / 改本机 / 别人会看到；外来插件的只用来显示，主人说了算 */
  effect?: "read" | "local" | "outward";
  run(args: Record<string, unknown>): unknown;
}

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
const themeFns = new Set<(t: Theme) => void>();
// 只认父页面（客户端）发来的：别的来源发的同样形状的消息不理
page.addEventListener?.("message", (e) => {
  if (e.source !== page.parent) return;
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
  };
  let values = info.settings;
  const settingsFns = new Set<(v: Values) => void>();
  const es = new g.EventSource(
    `/__api/v1/events?role=${opts?.role === "main" ? "main" : "page"}`,
  );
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
      if (systemFns.size) {
        const s = (await call("getSystem")) as Record<string, unknown>;
        for (const fn of systemFns) fn(s);
      }
    })().catch(() => {
      /* 宿主已停用时忽略这次重取，连接由浏览器处理。 */
    });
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
    settings: {
      get: () => values,
      onChange(fn) {
        settingsFns.add(fn);
        return () => settingsFns.delete(fn);
      },
    },
    data: {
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
        mediaFns.add(fn);
        return () => mediaFns.delete(fn);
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
        systemFns.add(fn);
        return () => systemFns.delete(fn);
      },
    },
    tools: {
      register: async (tools) => {
        toolRuns.clear();
        for (const t of tools) toolRuns.set(t.name, t.run);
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
