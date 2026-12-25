/**
 * 插件 2.0 的页面 sdk（adr-030 补记「插件 2.0 的细节」）：发在 /__deskmate/sdk.js，页面 `const ctx = await connect()`。
 * 页面在 sandbox 的 iframe 里（不透明来源、没有令牌），和外面只有 postMessage 一条线：
 * 调用交给父页面（client/src/plugins/plugin-frame.tsx），父页面用自己的令牌转给宿主；推给页面的也由父页面转进来。
 * 只用网页标准能力，不 import 任何东西：编好后原样发给浏览器。
 */

type Values = Record<string, boolean | number | string>;
type Fn<T> = (value: T) => void;

export interface Theme {
  scheme: "light" | "dark";
  locale: string;
  vars: Record<string, string>;
  /** 开在 macOS 客户端里（2.2.0）；网页端（含局域网连进来的）是 false。旧宿主不发，按 false */
  client: boolean;
}
export interface Frame {
  width: number;
  height: number;
  cells?: { w: number; h: number };
  mode?: "card" | "expanded";
}
export interface OpenEvent {
  target: Record<string, unknown>;
  source: "user" | "agent" | "follow";
}

/** 错误码表里的 pluginCallFailed；这个文件不许引别的文件，只能抄一份，测试对着码表查 */
const CALL_FAILED = 50214;

export class PluginApiError extends Error {
  readonly code: number;
  readonly params: Record<string, unknown>;
  constructor(code: number, msg: string, params: Record<string, unknown>) {
    super(msg);
    this.code = code;
    this.params = params;
  }
}

interface Parent {
  postMessage(m: unknown, origin: string): void;
}
/** 页面里的几样（服务端不带 DOM 的类型，这里只声明用到的） */
const page = globalThis as unknown as {
  parent?: Parent;
  addEventListener(
    type: "message",
    fn: (e: { source: unknown; data: unknown }) => void,
  ): void;
  location: { search: string };
  document: {
    documentElement: {
      style: { setProperty(k: string, v: string): void };
      dataset: Record<string, string>;
    };
  };
};
const parent = page.parent;
const inFrame = parent !== undefined && parent !== (globalThis as unknown);
const post = (m: unknown) => {
  if (inFrame) parent?.postMessage(m, "*");
};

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
      return () => {
        set.delete(fn);
      };
    },
    emit(value: T) {
      for (const fn of [...set]) fn(value);
    },
    get size() {
      return set.size;
    },
  };
}

let seq = 0;
const pending = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: Error) => void }
>();

/** 调宿主的转接表（bridge.ts 里标了页面能调的那些）；call 是找自己的后台 */
function request<T = unknown>(method: string, params?: unknown): Promise<T> {
  if (!inFrame)
    return Promise.reject(new Error("deskmate page must run in a frame"));
  const n = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(n, { resolve: resolve as (v: unknown) => void, reject });
    post({ type: "deskmate:call", seq: n, method, params: params ?? null });
  });
}

const nonnegative = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n >= 0;

function readTheme(r: Record<string, unknown>): Theme | undefined {
  if (r.scheme !== "light" && r.scheme !== "dark") return;
  if (typeof r.locale !== "string" || typeof r.vars !== "object" || !r.vars)
    return;
  const vars = Object.fromEntries(
    Object.entries(r.vars).filter(
      ([k, v]) =>
        /^--[a-z0-9-]{1,40}$/.test(k) &&
        typeof v === "string" &&
        v.length < 200,
    ),
  ) as Record<string, string>;
  return {
    scheme: r.scheme,
    locale: r.locale,
    vars,
    client: r.client === true,
  };
}

function readFrame(r: Record<string, unknown>): Frame | undefined {
  if (!nonnegative(r.width) || !nonnegative(r.height)) return;
  const cells = r.cells as Record<string, unknown> | undefined;
  if (
    r.cells !== undefined &&
    (!cells || !nonnegative(cells.w) || !nonnegative(cells.h))
  )
    return;
  if (r.mode !== undefined && r.mode !== "card" && r.mode !== "expanded")
    return;
  return {
    width: r.width,
    height: r.height,
    ...(cells ? { cells: { w: cells.w as number, h: cells.h as number } } : {}),
    ...(r.mode ? { mode: r.mode as "card" | "expanded" } : {}),
  };
}

/** 父页面交来的「打开」：种类、来源、项目对不上的不收 */
function readOpen(r: Record<string, unknown>): OpenEvent | undefined {
  const t = r.target as Record<string, unknown> | null;
  if (!t || typeof t !== "object" || typeof t.project !== "string") return;
  if (r.source !== "user" && r.source !== "agent" && r.source !== "follow")
    return;
  const text = (v: unknown) => typeof v === "string" && v.length > 0;
  const ok =
    t.kind === "file"
      ? text(t.path) && (t.line === undefined || Number.isInteger(t.line))
      : t.kind === "folder" || t.kind === "gitDiff"
        ? text(t.path)
        : t.kind === "commit"
          ? text(t.oid)
          : t.kind === "branch" && text(t.name);
  return ok ? { target: t, source: r.source } : undefined;
}

// 模块一加载就开始听：父页面在 iframe 加载完就发主题，等 connect() 再听会落空
let theme: Theme | undefined;
let visible = true;
let frame: Frame | undefined;
let opening: OpenEvent | undefined;
const themeFns = listeners<Theme>();
const visibilityFns = listeners<boolean>();
const frameFns = listeners<Frame>();
const openFns = listeners<OpenEvent>();
/** 宿主推来的：设置、数据、缓存变了，broadcast */
const eventFns = listeners<Record<string, unknown>>();

page.addEventListener("message", (e) => {
  if (!inFrame || e.source !== (parent as unknown)) return;
  const r = e.data as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return;
  switch (r.type) {
    case "deskmate:result": {
      const p = pending.get(r.seq as number);
      if (!p) return;
      pending.delete(r.seq as number);
      if (r.ok === true) p.resolve(r.data ?? null);
      else {
        const err = (r.error ?? {}) as Record<string, unknown>;
        const params = (err.params as Record<string, unknown>) ?? {};
        const code = typeof err.code === "number" ? err.code : -1;
        // 自己的后台抛的错（50214）：message 就是后台抛出的那句话
        const msg =
          code === CALL_FAILED && typeof params.detail === "string"
            ? params.detail
            : typeof err.msg === "string"
              ? err.msg
              : "failed";
        p.reject(new PluginApiError(code, msg, params));
      }
      return;
    }
    case "deskmate:event":
      if (r.event && typeof r.event === "object")
        eventFns.emit(r.event as Record<string, unknown>);
      return;
    case "deskmate:theme": {
      const t = readTheme(r);
      if (!t) return;
      theme = t;
      const root = page.document.documentElement;
      for (const [k, v] of Object.entries(t.vars)) root.style.setProperty(k, v);
      root.dataset.scheme = t.scheme;
      // 样式也能按外壳分：只客户端有的入口（访达、默认应用）用 [data-shell="client"] 露出来
      root.dataset.shell = t.client ? "client" : "web";
      themeFns.emit(t);
      return;
    }
    case "deskmate:visibility":
      if (typeof r.visible === "boolean" && r.visible !== visible) {
        visible = r.visible;
        visibilityFns.emit(visible);
      }
      return;
    case "deskmate:frame": {
      const next = readFrame(r);
      if (next && JSON.stringify(next) !== JSON.stringify(frame)) {
        frame = next;
        frameFns.emit(next);
      }
      return;
    }
    case "deskmate:open": {
      const open = readOpen(r);
      if (!open) return;
      post({ type: "deskmate:opened" });
      opening = open;
      if (openFns.size) {
        openFns.emit(open);
        opening = undefined;
      }
      return;
    }
  }
});
post({ type: "deskmate:ready" });

function store(kind: "data" | "cache") {
  const changed = listeners<string | null>();
  eventFns.on((e) => {
    if (e.type === `${kind}.changed`)
      changed.emit(typeof e.key === "string" ? e.key : null);
  });
  return {
    get: () => request<Record<string, unknown>>(`${kind}.get`),
    save: (value: Record<string, unknown>) =>
      request<void>(`${kind}.save`, { [kind]: value }),
    read: (key: string) => request<unknown>(`${kind}.read`, { key }),
    write: (key: string, value: unknown) =>
      request<void>(`${kind}.write`, { key, value }),
    onChange: changed.on,
  };
}

/** 视图页面的上下文（会话工作台里的插件视图）：地址上带的 view、session、project */
function readView() {
  const q = new URLSearchParams(page.location.search);
  const id = q.get("view");
  const session = q.get("session");
  const project = q.get("project");
  return id && session && project ? { id, session, project } : undefined;
}

/** 形状见 contract/chat/facts.ts（这份文件什么都不许引，页面用到的只抄这几样） */
interface ChatFacts {
  epoch: string;
  lanes: Record<string, unknown>[];
  facts: Record<string, unknown>[];
  cursor: Record<string, number>;
  full: boolean;
}

/** 对话里发生的事：留着已经拿到的，有新事时只取新增的接上 */
function factsFeed(session: string | undefined) {
  const fns = listeners<ChatFacts>();
  let have: ChatFacts | undefined;
  let busy: Promise<ChatFacts> | undefined;
  let again = false;
  const fetchOnce = async () => {
    if (!session) throw new Error("no session");
    const got = await request<ChatFacts>("chat.facts", {
      session,
      ...(have ? { epoch: have.epoch, cursor: have.cursor } : {}),
    });
    have =
      got.full || !have
        ? got
        : { ...got, facts: [...have.facts, ...got.facts] };
    return have;
  };
  const load = (): Promise<ChatFacts> => {
    if (busy) {
      again = true;
      return busy;
    }
    busy = (async () => {
      let all = await fetchOnce();
      while (again) {
        again = false;
        all = await fetchOnce();
      }
      return all;
    })().finally(() => {
      busy = undefined;
    });
    return busy;
  };
  const pull = () =>
    void load().then(
      (all) => fns.emit(all),
      () => {},
    );
  return {
    load,
    pull,
    on: fns.on,
    watch() {
      // 先订再取：中间发生的不会漏
      void request("chat.watch", { session }).then(pull, () => {});
    },
  };
}

export async function connect() {
  const info = await request<{
    id: string;
    apiVersion: string;
    settings: Values;
  }>("context.get");
  let values = info.settings;
  const settingsFns = listeners<Values>();
  const cleared = listeners<void>();
  const media = listeners<MediaState>();
  let watchingMedia = false;
  let watchFn:
    | ((changes: { paths: string[]; overflow: boolean }) => void)
    | undefined;
  let onChat: (() => void) | undefined;
  const messages = new Map<string, ReturnType<typeof listeners<unknown>>>();
  eventFns.on((e) => {
    if (
      e.type === "settings.changed" &&
      e.values &&
      typeof e.values === "object"
    ) {
      values = e.values as Values;
      settingsFns.emit(values);
    } else if (e.type === "cache.cleared") cleared.emit();
    else if (e.type === "media" && e.state && typeof e.state === "object")
      media.emit(e.state as MediaState);
    else if (e.type === "message" && e.topic === "deskmate.fs") {
      const d = e.data as { paths?: unknown; overflow?: unknown } | null;
      if (d && Array.isArray(d.paths))
        watchFn?.({
          paths: d.paths.filter((x): x is string => typeof x === "string"),
          overflow: d.overflow === true,
        });
    } else if (e.type === "message" && e.topic === "deskmate.chat") onChat?.();
    else if (e.type === "message" && typeof e.topic === "string")
      messages.get(e.topic)?.emit(e.data ?? null);
  });
  const view = readView();
  const chatFacts = factsFeed(view?.session);
  onChat = () => chatFacts.pull();
  return {
    id: info.id,
    apiVersion: info.apiVersion,
    view,
    /** 跑插件的一条命令（插件接口 3.0：main 导出的 commands 里的一个），回它的返回值 */
    call: <T = unknown>(method: string, params?: unknown) =>
      request<T>("call", { method, params: params ?? null }),
    /** 推给这个插件开着的别的页面（命令用 ctx.emit 推，页面都用 onMessage 收） */
    broadcast: (topic: string, data: unknown) =>
      request<void>("broadcast", { topic, data }),
    /**
     * 按对话报「我现在看着什么」（插件接口 3.0，adr-034 §2.6）：agent 调工具时命令按对话读。
     * session 不写用视图所在的对话；值 null 是删
     */
    session: {
      set(key: string, value: unknown, opts?: { session?: string }) {
        const session = opts?.session ?? view?.session;
        if (!session) return Promise.reject(new Error("no session"));
        return request<void>("session.set", { session, key, value });
      },
      get<T = unknown>(key: string, opts?: { session?: string }) {
        const session = opts?.session ?? view?.session;
        if (!session) return Promise.reject(new Error("no session"));
        return request<T>("session.get", { session, key });
      },
    },
    /**
     * 听这几处文件的变化（插件接口 3.1）：宿主替页面 fs.watch（递归），变了合一批只推给这个页面，
     * fn 收 { paths: 变了的绝对路径, overflow: 多到没列全 }。再调一次换一组；回的函数停听。页面关了宿主自己停
     */
    async watchPaths(
      paths: string[],
      fn: (changes: { paths: string[]; overflow: boolean }) => void,
    ) {
      watchFn = fn;
      const r = await request<{ watching: number }>("fs.watch", { paths });
      return {
        watching: r.watching,
        stop: () => {
          if (watchFn === fn) watchFn = undefined;
          return request<{ watching: number }>("fs.watch", { paths: [] });
        },
      };
    },
    onMessage(topic: string, fn: (data: unknown) => void) {
      let set = messages.get(topic);
      if (!set) {
        set = listeners<unknown>();
        messages.set(topic, set);
      }
      return set.on(fn);
    },
    settings: {
      get: () => values,
      set: async (key: string, value: boolean | number | string) => {
        values = await request<Values>("settings.set", { key, value });
        return values;
      },
      onChange: settingsFns.on,
    },
    data: store("data"),
    cache: {
      ...store("cache"),
      clear: () => request<void>("cache.clear"),
      onCleared: cleared.on,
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
    open: (target: Record<string, unknown>, opts?: { session?: string }) =>
      request<{ target: unknown }>("open", { target, ...opts }).then(
        (r) => r.target,
      ),
    onOpen(fn: (e: OpenEvent) => void) {
      const off = openFns.on(fn);
      const first = opening;
      opening = undefined;
      if (first) fn(first);
      return off;
    },
    /**
     * 对话（插件接口 2.4.0，adr-033 §8）：addRef 往对话的输入框里插一个 @ 引用，插在主人点的这个窗口里。
     * session 不写用视图所在的对话；路径相对项目、或项目里的绝对路径，认不得时抛错
     */
    chat: {
      addRef(path: string, opts?: { session?: string }) {
        const session = opts?.session ?? view?.session;
        if (!session) return Promise.reject(new Error("no session"));
        return request<{ session: string; path: string; dir?: true }>(
          "chat.addRef",
          { session, path },
        );
      },
      /** 这个对话和它派出去的每一路里发生的事（插件接口 3.2，adr-037 §7）：整份 */
      facts: () => chatFacts.load(),
      /** 有新事时给整份（约半秒合一批），登记时先给一次；回的函数停听 */
      onFacts(fn: (all: ChatFacts) => void) {
        const off = chatFacts.on(fn);
        chatFacts.watch();
        return off;
      },
      /** 在对话里滚到那一处：id 是工具或提问的，认不得就找 t 那时候的 */
      reveal: (at: { t: number; id?: string }) =>
        request<void>("chat.reveal", { session: view?.session, ...at }),
      /** 往对话的输入框里放一段话，不发送 */
      draft: (text: string) =>
        request<void>("chat.draft", { session: view?.session, text }),
    },
    theme: () => theme,
    onTheme: themeFns.on,
    /**
     * 开在 macOS 客户端里（插件接口 2.2.0）：访达、默认应用这些动的是跑服务那台电脑的桌面，
     * 只在客户端里给（product.md 第 117 条「只客户端有」）；网页端、还没收到主题时都是 false
     */
    inClient: () => theme?.client === true,
    ui: {
      visible: () => visible,
      frame: () => frame,
      onVisibility: visibilityFns.on,
      onFrame: frameFns.on,
    },
  };
}
