export type Values = Record<string, boolean | number | string>;

/** 页面里能用到的几样全局：主进程的类型里没有 DOM，这里只声明用到的 */
export interface PageGlobals {
  EventSource: new (
    url: string,
  ) => {
    addEventListener(type: string, fn: (e: { data: string }) => void): void;
    close(): void;
  };
  addEventListener?(
    type: "message" | "pagehide",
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
  /** 宿主能力与已授予权限（插件接口 1.6）。 */
  api: {
    version: string;
    granted: {
      hosts: string[];
      media: boolean;
      pet: boolean;
      systemMonitor: boolean;
      tools: boolean;
      workspace: boolean;
    };
  };
  /** 页面可见性与尺寸；后台永远不可见。 */
  ui: {
    visible(): boolean;
    frame(): Frame | undefined;
    onVisibility(fn: (visible: boolean) => void): () => void;
    onFrame(fn: (frame: Frame) => void): () => void;
  };
  /** 后台订阅本插件页面的在场统计。 */
  onPresence(fn: (p: Presence) => void): () => void;
  /** 广播到本插件其余订阅者。 */
  broadcast(topic: string, data: unknown): Promise<void>;
  /** 按主题接收插件内部消息。 */
  onMessage(topic: string, fn: (data: unknown) => void): () => void;
  /** 停用前收尾，后台最多等待三秒。 */
  onDispose(fn: () => void | Promise<void>): () => void;
  settings: {
    get(): Values;
    /** 校验后更新一个设置值。 */
    set(key: string, value: boolean | number | string): Promise<Values>;
    onChange(fn: (values: Values) => void): () => void;
  };
  data: {
    /** 数据写入后的键；null 表示整份替换。 */
    onChange(fn: (key: string | null) => void): () => void;
    get(): Promise<Record<string, unknown>>;
    save(value: Record<string, unknown>): Promise<void>;
    /** 只读一个键（插件接口 1.1）；没有是 null */
    read(key: string): Promise<unknown>;
    /** 只改一个键，别的键不动；几个页面和后台同时存也不会互相盖掉（插件接口 1.1）。null 是删掉 */
    write(key: string, value: unknown): Promise<void>;
  };
  /** 独立隔离的可清理缓存（插件接口 1.3，存 ~/.deskmate/cache/plugins/<id>/，如歌词缓存） */
  cache: {
    /** 数据写入后的键；null 表示整份替换。 */
    onChange(fn: (key: string | null) => void): () => void;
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

/** iframe 的 CSS 像素尺寸及可选格数和桌面档位。 */
export interface Frame {
  width: number;
  height: number;
  cells?: { w: number; h: number };
  mode?: "card" | "expanded";
}
/** 本插件开着及可见的页面数量。 */
export interface Presence {
  open: number;
  visible: number;
}
