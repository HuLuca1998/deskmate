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
  location?: { search: string };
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

/** 「打开」的目标（插件接口 1.8，adr-022）：路径一律是项目内的相对路径 */
export type OpenTarget =
  | { kind: "file"; project: string; path: string; line?: number }
  | { kind: "gitDiff"; project: string; path: string; commit?: string }
  | { kind: "commit"; project: string; oid: string }
  | { kind: "branch"; project: string; name: string };

/** 宿主交给页面的一次「打开」。follow 是 agent 干活时顺带碰到的：要不要跟过去由页面自己定 */
export interface OpenEvent {
  target: OpenTarget;
  source: "user" | "agent" | "follow";
}

/** 工具被调时的来处：哪个对话、哪个项目的 agent 在调；不是从对话来的没有 */
export interface ToolCallInfo {
  origin?: ToolOrigin;
}

/**
 * 哪个对话、哪个项目的 agent 在调。audience 是谁在问（插件接口 1.11，adr-027 §9.3）：
 * 主人自己的对话是 owner；对等通信做好后，同事来问的只读会话是 peer。
 */
export interface ToolOrigin {
  session: string;
  project: string;
  /** 项目名（插件接口 1.11）：显示用，不给路径 */
  projectName?: string;
  audience?: "owner" | "peer";
}

/** 主人点了回执的撤回或恢复（插件接口 1.11，adr-027 §9.4）：receipt 是插件自己在回执里给的编号 */
export interface ReceiptRequest {
  action: "undo" | "redo";
  receipt: string;
}
/** 做成就正常返回，做不成就抛错（错误信息会显示给主人） */
export type ReceiptHandler = (req: ReceiptRequest) => unknown;

/** 对话第一轮发出前，内核来要的开场文字（插件接口 1.11，adr-027 §9.1） */
export interface ContextRequest {
  session: string;
  project: string;
  projectName?: string;
  agent: string;
  audience: "owner" | "peer";
}
export interface ContextOffer {
  /** 带给 agent 的文字，≤ 4000 字，超了内核截掉 */
  text: string;
  /** 带了哪几条：只给界面画小标记 */
  items?: { id: string; title: string }[];
}
/** 限时 800 毫秒；回 undefined 或空文字就是这次不带 */
export type ContextProvider = (
  req: ContextRequest,
) => ContextOffer | undefined | Promise<ContextOffer | undefined>;

/** 对话工作台里的视图页面：自己是哪个视图、属于哪个对话和项目（插件接口 1.9） */
export interface ViewContext {
  id: string;
  session: string;
  project: string;
}

export interface PluginContext {
  /** 只有会话插件的视图页面有；后台、设置页里是 undefined */
  view: ViewContext | undefined;
  /**
   * 请宿主把一个目标开给主人看（插件接口 1.8）：宿主挑声明了 opens 的插件、把面板开在对话右边。
   * 目标的项目要已经授权；file、gitDiff 的 path 可以给项目根里面的绝对路径，回来的是转好的目标。
   * session 填工具调用的来处，面板就开在那个对话旁边；source 填 follow 时不新开、不切页签。
   */
  open(
    target: OpenTarget,
    opts?: { session?: string; source?: "agent" | "follow" },
  ): Promise<OpenTarget>;
  /** 只在页面里有：宿主交来要打开的目标。页面加载好之前到的那一个，登记时补发。 */
  onOpen(fn: (event: OpenEvent) => void): () => void;
  /** 项目文件只读能力。 */
  workspace: WorkspaceApi;
  /** Git 只读能力。 */
  git: WorkspaceGitApi;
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
      workspace: { files: boolean; git: boolean; gitWrite?: boolean };
      /** 插件接口 1.11 起有 */
      context?: boolean;
      freeTools?: string[];
      /** ctx.data 的上限，单位 MB */
      dataQuota?: number;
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
  /**
   * 接住主人在对话里点的撤回、恢复（插件接口 1.11）：工具结果里带 view.kind = "receipt" 且 undo 为真的回执才有按钮。
   * 在后台登记；再登记一次替换前一个，回的函数取消登记。
   */
  receipts: {
    handle(fn: ReceiptHandler): () => void;
  };
  /** 开场带入（插件接口 1.11，清单需声明 permissions.context）：在后台登记，一个插件一个 */
  context: {
    provide(fn: ContextProvider): () => void;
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
  run(args: Record<string, unknown>, call: ToolCallInfo): unknown;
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

/** 工作区一层目录的条目。 */
export interface WorkspaceEntry {
  name: string;
  kind: "file" | "dir" | "symlink" | "other";
  size?: number;
  mtimeMs?: number;
}
/** 单层目录，条目受 limit 限制。 */
export interface WorkspaceListing {
  entries: WorkspaceEntry[];
  truncated: boolean;
}
/** 路径不存在与普通元数据分开表示。 */
export type WorkspaceStat = { path: string } & (
  | { missing: true }
  | { kind: WorkspaceEntry["kind"]; size: number; mtimeMs: number }
);
/** 二进制只返回大小，不把内容塞进 JSON。 */
export type WorkspaceText =
  | { binary: true; size: number }
  | { binary: false; size: number; text: string; truncated: boolean };
/** 失效通知表示需要重取的范围，不是变更日志。 */
export interface WorkspaceInvalidation {
  project: string;
  epoch: number;
  seq: number;
  invalidatedDirs: string[];
  invalidatedFiles: string[];
  dirsOnly: boolean;
  git: { worktree: boolean; shared: boolean };
  resyncRequired: boolean;
}
/** 项目和仓库的关系。不带本机的绝对路径。 */
export interface WorkspaceRepo {
  /** 项目是仓库里的一个子目录：只有 status、numstat、diff 可用，路径都相对项目根 */
  subdir: boolean;
  /** 项目是一个链接出来的工作树（git worktree add） */
  linked: boolean;
}
/** porcelain v2 文件状态。 */
export interface WorkspaceStatusFile {
  path: string;
  origPath?: string;
  x: string;
  y: string;
  kind: "changed" | "renamed" | "unmerged" | "untracked" | "ignored";
}
/** 当前分支和目录内文件状态。 */
export interface WorkspaceStatus {
  branch: {
    oid?: string;
    head?: string;
    upstream?: string;
    ahead?: number;
    behind?: number;
  };
  files: WorkspaceStatusFile[];
}
/** 一条提交记录，时间为 Unix 秒。 */
export interface WorkspaceCommit {
  oid: string;
  parents: string[];
  author: string;
  email: string;
  time: number;
  subject: string;
}
/** 本地或远程分支及其跟踪状态。 */
export interface WorkspaceRef {
  name: string;
  remote: boolean;
  oid: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  gone?: boolean;
  current: boolean;
}
/** Git 工作树。 */
export interface WorkspaceWorktree {
  /** 工作树目录的名字（不是完整路径） */
  name: string;
  /** 是不是项目所在的这一个 */
  current: boolean;
  head?: string;
  branch?: string;
  detached: boolean;
  bare: boolean;
  locked: boolean;
  prunable: boolean;
}
/** stash 记录。 */
export interface WorkspaceStash {
  ref: string;
  oid: string;
  time: number;
  subject: string;
}
/** 文件增删行数，二进制计数为 null。 */
export interface WorkspaceNumstat {
  path: string;
  origPath?: string;
  added: number | null;
  deleted: number | null;
}
/** 插件的文件只读接口，每个项目另行授权。 */
export interface WorkspaceApi {
  /** 列出项目的 id 和名称，不暴露路径。 */
  projects(): Promise<{ id: string; name: string }[]>;
  /** 请求清单中声明的全部只读能力，等待主人答复。 */
  request(project: string): Promise<boolean>;
  /** 列出项目相对目录的一层。 */
  list(
    project: string,
    dir: string,
    opts?: { limit?: number },
  ): Promise<WorkspaceListing>;
  /** 批量读取项目相对路径的元数据。 */
  stat(project: string, paths: string[]): Promise<WorkspaceStat[]>;
  /** 限量读取文本，二进制不返回内容。 */
  read(
    project: string,
    path: string,
    opts?: { maxBytes?: number },
  ): Promise<WorkspaceText>;
  /** 同源内容地址，供图片和 PDF 使用。 */
  contentUrl(project: string, path: string): string;
  /** 订阅失效通知，重连后要求整片重取；主人撤销授权时也先收到一条 resyncRequired，之后重取得到 40303。 */
  watch(project: string, fn: (n: WorkspaceInvalidation) => void): () => void;
}
/** 仅暴露具体 Git 只读操作，不接受任意参数。 */
export interface WorkspaceGitApi {
  /** 读取仓库与工作树位置。 */
  repo(project: string): Promise<WorkspaceRepo>;
  /** 读取目录内工作区状态。 */
  status(project: string): Promise<WorkspaceStatus>;
  /** 分页读取提交历史；ref 给分支名或提交号就看它的（插件接口 1.10），不给是当前分支。 */
  log(
    project: string,
    opts?: { limit?: number; skip?: number; ref?: string },
  ): Promise<WorkspaceCommit[]>;
  /**
   * 一次提交的详情（插件接口 1.10）：说明全文（body，不含第一行；超过 64 KiB 截断，truncated 为真）、
   * 它在哪些分支里（最多 50 个，总数看 branchesTotal）。
   */
  commit(
    project: string,
    opts: { commit: string },
  ): Promise<
    WorkspaceCommit & {
      body: string;
      truncated: boolean;
      branches: string[];
      branchesTotal: number;
    }
  >;
  /** 某次提交改了哪些文件、各增删多少行（插件接口 1.10）；commit 是 7 到 40 位的提交号。 */
  commitFiles(
    project: string,
    opts: { commit: string },
  ): Promise<WorkspaceNumstat[]>;
  /** 读取本地和远程分支。 */
  refs(project: string): Promise<WorkspaceRef[]>;
  /** 读取工作树列表。 */
  worktrees(project: string): Promise<WorkspaceWorktree[]>;
  /** 读取 stash 列表。 */
  stashes(project: string): Promise<WorkspaceStash[]>;
  /** 读取工作区或暂存区增删行数。 */
  numstat(
    project: string,
    opts?: { staged?: boolean },
  ): Promise<WorkspaceNumstat[]>;
  /**
   * 更新一个本地分支（插件接口 1.10，要清单声明 gitWrite）：取远端的新提交，本地只做快进。
   * diverged 是两边都有新提交，没动；checkedOutElsewhere 是别的工作树签出着它，没动。
   */
  update(
    project: string,
    opts: { branch: string },
  ): Promise<
    | { status: "updated"; from: string; to: string }
    | { status: "upToDate" | "diverged" | "noUpstream" | "checkedOutElsewhere" }
  >;
  /**
   * 请宿主打开这个分支的推送确认框（插件接口 1.10，要清单声明 gitWrite）。推不推、强不强推是主人在框里点的；
   * 主人答了才回。stale 是确认之后本地分支又动了；rejected 是远端不收。
   */
  push(
    project: string,
    opts: { branch: string },
  ): Promise<
    | { status: "pushed" | "forced" | "cancelled" | "stale" | "upToDate" }
    | { status: "rejected"; detail: string }
  >;
  /** 读取一个项目相对路径的补丁；给了 commit 就是那次提交里这个文件的改动（插件接口 1.10）。 */
  diff(
    project: string,
    path: string,
    opts?: { staged?: boolean; commit?: string },
  ): Promise<{ patch: string; truncated: boolean }>;
}
/** SDK 内部的宿主回复信封。 */
export interface SdkEnvelope {
  code: number;
  msg: string;
  params?: Record<string, unknown>;
  data?: unknown;
}
/** SDK 初始化信息。 */
export interface SdkContextInfo {
  id: string;
  apiVersion: string;
  settings: Values;
  api: PluginContext["api"];
}
/** 正在播放推送的内容。 */
export interface SdkMediaState {
  nowPlaying: NowPlaying | null;
  available: boolean;
}
/** 工具调用推送的内容。 */
export interface SdkToolCall {
  callId: string;
  name: string;
  args: unknown;
  origin?: ToolOrigin;
}
export interface SdkReceiptCall {
  callId: string;
  action: "undo" | "redo";
  receipt: string;
}
export interface SdkContextCall {
  callId: string;
  request: ContextRequest;
}
