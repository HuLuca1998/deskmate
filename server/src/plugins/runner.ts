import { pathToFileURL } from "node:url";
import { createPeer } from "./rpc.ts";

/**
 * 插件后台跑在这个 Node 进程里（插件 2.0，adr-030 §4）。宿主经看护器起它，stdin/stdout 一行一条 JSON-RPC。
 * 宿主先发 init（插件在哪、是谁），这里建 ctx、import 插件的 main、调 activate(ctx)。
 * stdout 只走协议：console.* 一律改到 stderr，宿主留最后几行当出错说明。
 * 只引 Node 自带的和 rpc.ts：编好后单独跑，不带宿主的别的代码。
 */

type Values = Record<string, boolean | number | string>;
type Fn<T> = (value: T) => void;

for (const name of ["log", "info", "warn", "error", "debug"] as const)
  console[name] = (...args: unknown[]) => {
    process.stderr.write(
      `${args.map((a) => (typeof a === "string" ? a : safeJson(a))).join(" ")}\n`,
    );
  };

function safeJson(value: unknown): string {
  try {
    return value instanceof Error
      ? (value.stack ?? value.message)
      : JSON.stringify(value);
  } catch {
    return String(value);
  }
}

const peer = createPeer(
  (line) => process.stdout.write(`${line}\n`),
  (why) => console.error(`[runner] bad message: ${why}`),
);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => peer.feed(chunk));
// 宿主没了（stdin 关了）：插件跟着退
process.stdin.on("end", () => process.exit(0));

const request = <T>(method: string, params?: unknown) =>
  peer.request(method, params ?? null) as Promise<T>;

/** 一组监听：on 回退订 */
/** 正在播放：在 atMs 那一刻播到 positionMs，按 rate 往后走（形状同 contract/media.ts，这里不能 import） */
interface NowPlayingLike {
  positionMs: number;
  atMs: number;
  rate: number;
  durationMs?: number;
}

/** 现在播到哪：不用每秒问宿主，自己按时间推 */
function positionAt(np: NowPlayingLike, at = Date.now()): number {
  const p = np.positionMs + Math.max(0, at - np.atMs) * np.rate;
  return np.durationMs !== undefined ? Math.min(p, np.durationMs) : p;
}

interface MediaState {
  available: boolean;
  nowPlaying: unknown;
}

type MediaAction =
  | { action: "play" | "pause" | "toggle" | "next" | "previous" }
  | { action: "seek"; positionMs: number };

function listeners<T>() {
  const set = new Set<Fn<T>>();
  return {
    on(fn: Fn<T>) {
      set.add(fn);
      return () => set.delete(fn);
    },
    emit(value: T) {
      for (const fn of [...set]) {
        try {
          fn(value);
        } catch (err) {
          report(err);
        }
      }
    },
  };
}

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

let lastReport = -Infinity;
/** activate 之后的异常只记一笔（5 秒最多一次），不停插件 */
function report(err: unknown): void {
  console.error(err);
  if (Date.now() - lastReport < 5000) return;
  lastReport = Date.now();
  void request("reportError", {
    message: message(err).slice(0, 300),
    phase: "runtime",
  }).catch(() => {});
}

/** 工具的返回值整理成 MCP 的结果（同 1.x 的 sdk-agent.ts） */
export function toolResult(out: unknown): Record<string, unknown> {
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

interface Init {
  id: string;
  dir: string;
  main: string;
  dataDir: string;
  cacheDir: string;
  mode: "normal" | "test";
  apiVersion: string;
  settings: Values;
}

function store(kind: "data" | "cache") {
  const changed = listeners<string | null>();
  return {
    changed,
    api: {
      get: () => request<Record<string, unknown>>(`${kind}.get`),
      save: (value: Record<string, unknown>) =>
        request<void>(`${kind}.save`, { [kind]: value }),
      read: (key: string) => request<unknown>(`${kind}.read`, { key }),
      write: (key: string, value: unknown) =>
        request<void>(`${kind}.write`, { key, value }),
      onChange: changed.on,
    },
  };
}

function buildContext(init: Init) {
  let settings = init.settings;
  const settingsChanged = listeners<Values>();
  const data = store("data");
  const cache = store("cache");
  const cleared = listeners<void>();
  const presence = listeners<{ open: number; visible: number }>();
  const media = listeners<MediaState>();
  let watchingMedia = false;
  const messages = new Map<string, ReturnType<typeof listeners<unknown>>>();
  const disposers = new Set<() => void | Promise<void>>();
  const pageMethods = new Map<string, (params: unknown) => unknown>();
  const tools = new Map<
    string,
    (args: Record<string, unknown>, call: unknown) => unknown
  >();
  let receiptFn: ((req: unknown) => unknown) | undefined;
  let contextFn: ((req: unknown) => unknown) | undefined;

  peer.handle("settings.changed", (p) => {
    settings = ((p as { values?: Values }).values ?? settings) as Values;
    settingsChanged.emit(settings);
  });
  peer.handle("data.changed", (p) =>
    data.changed.emit((p as { key?: string | null }).key ?? null),
  );
  peer.handle("cache.changed", (p) =>
    cache.changed.emit((p as { key?: string | null }).key ?? null),
  );
  peer.handle("cache.cleared", () => cleared.emit());
  peer.handle("presence", (p) =>
    presence.emit(p as { open: number; visible: number }),
  );
  peer.handle("media", (p) => media.emit(p as MediaState));
  peer.handle("message", (p) => {
    const { topic, data: value } = p as { topic: string; data: unknown };
    messages.get(topic)?.emit(value);
  });
  peer.handle("call", async (p) => {
    const { method, params } = p as { method: string; params: unknown };
    const fn = pageMethods.get(method);
    if (!fn) throw new Error(`no handler: ${method}`);
    return fn(params);
  });
  peer.handle("tool.call", async (p) => {
    const ev = p as { name: string; args?: unknown; origin?: unknown };
    const run = tools.get(ev.name);
    if (!run) throw new Error(`Unknown tool: ${ev.name}`);
    const args =
      typeof ev.args === "object" && ev.args !== null
        ? (ev.args as Record<string, unknown>)
        : {};
    return toolResult(await run(args, ev.origin ? { origin: ev.origin } : {}));
  });
  peer.handle("receipt.call", async (p) => {
    if (!receiptFn) throw new Error("This plugin cannot undo changes.");
    const ev = p as { action: string; receipt: string };
    await receiptFn({ action: ev.action, receipt: ev.receipt });
    return toolResult("ok");
  });
  peer.handle("context.call", async (p) => {
    if (!contextFn) throw new Error("No context.");
    const out = (await contextFn((p as { request: unknown }).request)) as {
      text?: string;
      items?: unknown[];
    } | null;
    return {
      content: [{ type: "text", text: out?.text ?? "" }],
      structuredContent: { items: out?.items ?? [] },
    };
  });
  peer.handle("dispose", async () => {
    await Promise.allSettled([...disposers].map((fn) => fn()));
    return null;
  });

  return {
    id: init.id,
    dir: init.dir,
    dataDir: init.dataDir,
    cacheDir: init.cacheDir,
    mode: init.mode,
    apiVersion: init.apiVersion,
    log: (...args: unknown[]) => console.log(...args),
    settings: {
      get: () => settings,
      set: async (key: string, value: boolean | number | string) => {
        settings = await request<Values>("settings.set", { key, value });
        return settings;
      },
      onChange: settingsChanged.on,
    },
    data: data.api,
    cache: {
      ...cache.api,
      clear: () => request<void>("cache.clear"),
      onCleared: cleared.on,
    },
    http: {
      /** 同 1.x 的形状；直接用 Node 的 fetch，不经宿主代发 */
      async fetch(
        url: string,
        init?: {
          method?: string;
          headers?: Record<string, string>;
          body?: string;
        },
      ) {
        const res = await fetch(url, init);
        return {
          status: res.status,
          headers: Object.fromEntries(res.headers),
          body: await res.text(),
          url: res.url,
        };
      },
    },
    widgets: {
      update: (widget: string, view: Record<string, unknown> | null) =>
        request<void>("widgets.update", { widget, view }),
    },
    desktop: {
      open: (card: string) => request<void>("desktop.open", { card }),
      close: (card: string) => request<void>("desktop.close", { card }),
    },
    /** 正在播放（宿主和自带组件共用一份，形状同 1.x）；onChange 第一次登记时才开始收推送 */
    media: {
      /** 现在在放什么，带封面；这台电脑读不到时抛错 */
      async now() {
        const s = await request<MediaState>("media.get");
        if (!s.available) throw new Error("media unavailable");
        return s.nowPlaying;
      },
      control: (action: Exclude<MediaAction["action"], "seek">) =>
        request<void>("media.control", { action }).then(() => undefined),
      seek: (positionMs: number) =>
        request<void>("media.control", { action: "seek", positionMs }).then(
          () => undefined,
        ),
      positionAt,
      /** 换歌、暂停、拖进度时来一次，不带封面；available 为 false 是这台电脑读不到 */
      onChange(fn: (np: unknown, available: boolean) => void) {
        const off = media.on((s) => fn(s.nowPlaying ?? null, s.available));
        if (!watchingMedia) {
          watchingMedia = true;
          request("media.watch").catch(() => {
            watchingMedia = false;
          });
        }
        return off;
      },
    },
    projects: {
      list: () =>
        request<{ id: string; name: string; path: string }[]>("projects.list"),
    },
    /** 加密存的密钥（插件接口 2.3）：get 没填过回 null，set 传 null 是删 */
    secrets: {
      get: (key: string) => request<string | null>("secrets.get", { key }),
      set: (key: string, value: string | null) =>
        request<void>("secrets.set", { key, value }).then(() => undefined),
      keys: () => request<string[]>("secrets.keys"),
    },
    /** 项目资源（插件接口 2.3）：报一整张清单，主人在项目设置里给每个项目勾；工具调用的 origin.resources 是本项目勾了的 id */
    resources: {
      provide: (
        items: { id: string; kind: string; name: string; note?: string }[],
      ) => request<void>("resources.provide", { items }).then(() => undefined),
    },
    open: (target: unknown, opts?: { session?: string; source?: string }) =>
      request<{ target: unknown }>("open", { target, ...opts }).then(
        (r) => r.target,
      ),
    tools: {
      async register(
        specs: {
          name: string;
          run(args: Record<string, unknown>, call: unknown): unknown;
        }[],
      ) {
        tools.clear();
        for (const t of specs) tools.set(t.name, t.run);
        await request("tools.register", {
          tools: specs.map(({ run: _run, ...spec }) => spec),
        });
      },
    },
    receipts: {
      handle(fn: (req: unknown) => unknown) {
        receiptFn = fn;
        return () => {
          if (receiptFn === fn) receiptFn = undefined;
        };
      },
    },
    context: {
      provide(fn: (req: unknown) => unknown) {
        contextFn = fn;
        return () => {
          if (contextFn === fn) contextFn = undefined;
        };
      },
    },
    /** 接页面的 ctx.call(method, params) */
    handle(method: string, fn: (params: unknown) => unknown) {
      pageMethods.set(method, fn);
      return () => pageMethods.delete(method);
    },
    broadcast: (topic: string, value: unknown) =>
      request<void>("broadcast", { topic, data: value }),
    onMessage(topic: string, fn: (value: unknown) => void) {
      let set = messages.get(topic);
      if (!set) {
        set = listeners<unknown>();
        messages.set(topic, set);
      }
      return set.on(fn);
    },
    onPresence: presence.on,
    onDispose(fn: () => void | Promise<void>) {
      disposers.add(fn);
      return () => disposers.delete(fn);
    },
  };
}

peer.handle("init", async (p) => {
  const init = p as Init;
  const ctx = buildContext(init);
  const mod = (await import(pathToFileURL(init.main).href)) as {
    activate?: (ctx: unknown) => unknown;
  };
  if (typeof mod.activate !== "function")
    throw new Error("plugin main has no activate(ctx)");
  await mod.activate(ctx);
  process.on("uncaughtException", report);
  process.on("unhandledRejection", report);
  return null;
});
