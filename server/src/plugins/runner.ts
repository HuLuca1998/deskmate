import { pathToFileURL } from "node:url";
import { createPeer } from "./rpc.ts";

/**
 * 插件命令跑在这个 Node 进程里（插件接口 3.0，adr-034）。宿主有调用时才起它，stdin/stdout 一行一条 JSON-RPC。
 * 宿主先发 init（插件在哪、是谁），这里 import 插件的 main，拿它导出的 commands；
 * 之后每个 run 跑一条命令，各自拿一份 ctx。宿主 30 秒没再调就关 stdin，进程跟着退。
 * 内存里的东西只当缓存：宿主随时可能换一个新进程来跑下一条命令。
 * stdout 只走协议：console.* 一律改到 stderr。只引 Node 自带的和 rpc.ts。
 */

type Values = Record<string, boolean | number | string>;
type Command = (params: unknown, ctx: unknown) => unknown;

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
/**
 * 宿主不要这个进程了：先发 bye（管道还通，正在跑的命令、还没回的写盘照常落地），等它们完了再退；
 * 最多等 1.5 秒（宿主 2 秒后杀整组）。stdin 关了也走这条，只是那时宿主已经回不了话了
 */
let leaving = false;
function leave(): void {
  if (leaving) return;
  leaving = true;
  const until = Date.now() + 1500;
  const tick = () => {
    if ((running.size > 0 || peer.waiting() > 0) && Date.now() < until) {
      setTimeout(tick, 20);
      return;
    }
    // 管道上的输出在 macOS 是异步写的：写完再退，最后一条请求不丢
    process.stdout.write("", () => process.exit(0));
  };
  tick();
}
process.stdin.on("end", leave);
process.on("uncaughtException", (err) => console.error(err));
process.on("unhandledRejection", (err) => console.error(err));

const request = <T>(method: string, params?: unknown) =>
  peer.request(method, params ?? null, 0) as Promise<T>;

/** 正在播放：在 atMs 那一刻播到 positionMs，按 rate 往后走（形状同 contract/media.ts，这里不能 import） */
interface NowPlayingLike {
  positionMs: number;
  atMs: number;
  rate: number;
  durationMs?: number;
}

function positionAt(np: NowPlayingLike, at = Date.now()): number {
  const p = np.positionMs + Math.max(0, at - np.atMs) * np.rate;
  return np.durationMs !== undefined ? Math.min(p, np.durationMs) : p;
}

interface MediaState {
  available: boolean;
  nowPlaying: unknown;
}

/** 工具的返回值整理成 MCP 的结果 */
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
}

interface Run {
  call: number;
  command: string;
  params?: unknown;
  settings?: Values;
  /** tool：agent 调工具；context：对话开场带入；receipt：撤回、恢复；其余是页面调、触发器 */
  kind?: "call" | "tool" | "context" | "receipt" | "trigger";
  origin?: unknown;
}

function store(kind: "data" | "cache") {
  return {
    get: () => request<Record<string, unknown>>(`${kind}.get`),
    save: (value: Record<string, unknown>) =>
      request<void>(`${kind}.save`, { [kind]: value }),
    read: (key: string) => request<unknown>(`${kind}.read`, { key }),
    write: (key: string, value: unknown) =>
      request<void>(`${kind}.write`, { key, value }),
  };
}

let init: Init | undefined;
let commands: Record<string, Command> = {};
const running = new Map<number, AbortController>();

/** 一条命令拿到的 ctx：宿主的能力都经 request 走 bridge 的转接表 */
function buildContext(i: Init, run: Run, signal: AbortSignal) {
  let settings: Values = run.settings ?? {};
  return {
    id: i.id,
    dir: i.dir,
    dataDir: i.dataDir,
    cacheDir: i.cacheDir,
    mode: i.mode,
    apiVersion: i.apiVersion,
    /** 谁在调：tool 带 agent 调用的来处（对话、项目、资源） */
    kind: run.kind ?? "call",
    origin: run.origin ?? null,
    /** 页面关了、组件藏了、超时了：长命令看它停下 */
    signal,
    log: (...args: unknown[]) => console.log(...args),
    settings: {
      get: () => settings,
      set: async (key: string, value: boolean | number | string) => {
        settings = await request<Values>("settings.set", { key, value });
        return settings;
      },
    },
    data: store("data"),
    cache: { ...store("cache"), clear: () => request<void>("cache.clear") },
    secrets: {
      get: (key: string) => request<string | null>("secrets.get", { key }),
      set: (key: string, value: string | null) =>
        request<void>("secrets.set", { key, value }).then(() => undefined),
      keys: () => request<string[]>("secrets.keys"),
    },
    /** 推给这个插件开着的页面（页面 ctx.onMessage 收） */
    emit: (topic: string, value?: unknown) =>
      request<void>("broadcast", { topic, data: value ?? null }),
    widgets: {
      update: (widget: string, view: Record<string, unknown> | null) =>
        request<void>("widgets.update", { widget, view }),
    },
    desktop: {
      open: (card: string) => request<void>("desktop.open", { card }),
      close: (card: string) => request<void>("desktop.close", { card }),
    },
    media: {
      /** 现在在放什么，带封面；这台电脑读不到时抛错 */
      async now() {
        const s = await request<MediaState>("media.get");
        if (!s.available) throw new Error("media unavailable");
        return s.nowPlaying;
      },
      control: (action: "play" | "pause" | "toggle" | "next" | "previous") =>
        request<void>("media.control", { action }).then(() => undefined),
      seek: (positionMs: number) =>
        request<void>("media.control", { action: "seek", positionMs }).then(
          () => undefined,
        ),
      positionAt,
    },
    projects: {
      list: () =>
        request<{ id: string; name: string; path: string }[]>("projects.list"),
    },
    resources: {
      provide: (
        items: { id: string; kind: string; name: string; note?: string }[],
      ) => request<void>("resources.provide", { items }).then(() => undefined),
    },
    /** 对话里页面报上来的状态（页面 ctx.session.set）；没有对话的调用回 null */
    session: {
      get: (key: string, session?: string) => {
        const s =
          session ?? (run.origin as { session?: unknown } | null)?.session;
        return typeof s === "string"
          ? request<unknown>("session.get", { key, session: s })
          : Promise.resolve(null);
      },
    },
    open: (target: unknown, opts?: { session?: string; source?: string }) =>
      request<{ target: unknown }>("open", { target, ...opts }).then(
        (r) => r.target,
      ),
    http: {
      /** 直接用 Node 的 fetch，形状同 1.x */
      async fetch(
        url: string,
        opts?: {
          method?: string;
          headers?: Record<string, string>;
          body?: string;
        },
      ) {
        const res = await fetch(url, { ...opts, signal });
        return {
          status: res.status,
          headers: Object.fromEntries(res.headers),
          body: await res.text(),
          url: res.url,
        };
      },
    },
  };
}

peer.handle("init", async (p) => {
  init = p as Init;
  const mod = (await import(pathToFileURL(init.main).href)) as {
    commands?: unknown;
    default?: { commands?: unknown };
  };
  const found = mod.commands ?? mod.default?.commands;
  if (typeof found !== "object" || found === null)
    throw new Error("plugin main exports no commands");
  commands = Object.fromEntries(
    Object.entries(found).filter(
      (e): e is [string, Command] => typeof e[1] === "function",
    ),
  );
  return { commands: Object.keys(commands) };
});

peer.handle("run", async (p) => {
  const run = p as Run;
  if (!init) throw new Error("not initialised");
  const fn = Object.hasOwn(commands, run.command)
    ? commands[run.command]
    : undefined;
  if (!fn) throw new Error(`no command: ${run.command}`);
  const ac = new AbortController();
  running.set(run.call, ac);
  try {
    const out = await fn(
      run.params ?? null,
      buildContext(init, run, ac.signal),
    );
    if (run.kind === "tool") return toolResult(out);
    if (run.kind === "receipt") return toolResult(out ?? "ok");
    if (run.kind === "context") {
      const c = out as { text?: string; items?: unknown[] } | null;
      return {
        content: [{ type: "text", text: c?.text ?? "" }],
        structuredContent: { items: c?.items ?? [] },
      };
    }
    return out ?? null;
  } finally {
    running.delete(run.call);
  }
});

// 宿主不等了（页面关了、超时）：让命令自己看 ctx.signal 停下
peer.handle("bye", () => leave());

peer.handle("cancel", (p) => {
  const call = (p as { call?: unknown } | null)?.call;
  if (typeof call === "number") running.get(call)?.abort();
});
