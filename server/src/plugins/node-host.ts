import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import {
  DEFAULT_TIMEOUT_S,
  TOOL_TIMEOUT_S,
} from "../contract/plugins/commands.ts";
import { PLUGIN_API_VERSION } from "../contract/plugins/version.ts";
import { childEnv } from "../env/child-env.ts";
import type { EventHub } from "../http/events-hub.ts";
import type { PluginToolHub } from "../mcp/plugin-tools.ts";
import type { PluginHosts } from "../modules/plugins/service.ts";
import type { SupervisedChild, Supervisor } from "../supervisor/supervisor.ts";
import { type BridgeDeps, type Caller, runBridge } from "./bridge.ts";
import { ChatWatch } from "./chat-watch.ts";
import { PathWatch } from "./path-watch.ts";
import { Presence } from "./presence.ts";
import { createPeer, type Peer, RemoteError } from "./rpc.ts";
import { SessionState } from "./session-state.ts";
import { type TriggerDeps, Triggers } from "./triggers.ts";

/**
 * 插件接口 3.0 的宿主（adr-034）：插件是一组命令，没有常驻进程。
 * 有调用（页面 call、agent 调工具、开场带入、回执、触发器）时才起这个插件的进程，跑完的进程再留 30 秒
 * 给紧跟着的调用用（保温），没人调就关 stdin 让它退。插件「开着」只是登记它的工具、挂上它的触发器。
 * 页面那一头（父页面转来的调用、露没露着）也在这里汇总，转接表见 bridge.ts。
 */

export interface NodeHostDeps
  extends Omit<
    BridgeDeps,
    | "broadcast"
    | "callBackend"
    | "tools"
    | "session"
    | "watchMedia"
    | "watchPaths"
    | "watchChat"
  > {
  supervisor: Supervisor;
  /** 这个对话和它派出去的整棵（视图页面订对话的推送时认哪些有关） */
  chatTree?(session: string): string[];
  events: EventHub;
  tools?: () => PluginToolHub | undefined;
  /** 插件自己的文件放哪：data 跟着插件留、cache 可随时清 */
  dirs: (id: string) => { dataDir: string; cacheDir: string };
  mode: "normal" | "test";
  /** 交给插件进程的环境（插件自己的目录、运行模式）；插件的 MCP 命令拿到同一份 */
  env?: (id: string) => Record<string, string>;
  log: (line: string) => void;
  /** 测试：换掉 runner 的位置 */
  runner?: string;
  /** 跑完多久没人调就让进程退；测试里给 0 */
  warmMs?: number;
  /** 定时触发器上次跑的时间存哪（triggers.ts 的 lastRunStore） */
  lastRun?: TriggerDeps["lastRun"];
}

interface Proc {
  child: SupervisedChild;
  peer: Peer;
  ready: Promise<void>;
  inflight: number;
  idle?: ReturnType<typeof setTimeout>;
  /** 保温到什么时候：页面、agent 调过之后 30 秒；只有后台定时调的不保温 */
  warmUntil: number;
  gone: boolean;
  /** 该让它退了（缓存清了），但手上还有命令在跑：等跑完再退 */
  retireWhenIdle?: true;
}

export interface RunOptions {
  kind?: "call" | "tool" | "context" | "receipt" | "trigger";
  origin?: unknown;
  /** 没人看着时的定时任务（清单 on 里没写 visible 的）：跑完不保温，马上让进程退（adr-035 常驻预算） */
  background?: boolean;
}

/** 起进程、import 插件最多等多久 */
const INIT_TIMEOUT_MS = 30_000;
const WARM_MS = 30_000;

const runnerFile = path.join(
  import.meta.dirname,
  import.meta.filename.endsWith(".ts") ? "runner.ts" : "runner.js",
);

export class NodePluginHosts implements PluginHosts {
  private readonly d: NodeHostDeps;
  private readonly procs = new Map<string, Proc>();
  /** 开着的插件：撤掉它的工具订阅 */
  private readonly armed = new Map<string, () => void>();
  private readonly bridge: BridgeDeps;
  readonly presence = new Presence();
  private readonly triggers: Triggers;
  private readonly sessions = new SessionState();
  /** 页面订的文件变化：只推给订的那个页面 */
  private readonly paths = new PathWatch((id, frame, batch) =>
    this.d.events.publish("plugins.event", {
      id,
      type: "message",
      topic: "deskmate.fs",
      data: batch,
      to: frame,
    }),
  );
  /** 视图页面订的「对话有新事」：只推给订的那个页面 */
  private readonly chats: ChatWatch;
  /** 页面订的正在播放：插件 → 订着的页面 */
  private readonly mediaWatchers = new Map<string, Set<string>>();
  private mediaOff: (() => void) | undefined;
  private nextCall = 1;
  /** 正在停的插件：等旧进程退的这一段不接新调用 */
  private readonly stopping = new Set<string>();
  /**
   * 正在收尾的旧进程（说了 bye，等它把手上的命令、写盘做完）。新调用要等它退了再起新的：
   * 看护器对同一个 key 是「顶替」，这时就起新进程会把还在收尾的旧进程当场强杀，在途的命令回「进程退了」、可能丢一次写盘
   */
  private readonly retiring = new Map<string, Promise<void>>();

  constructor(deps: NodeHostDeps) {
    this.d = deps;
    this.chats = new ChatWatch({
      events: deps.events,
      tree: (session) => deps.chatTree?.(session) ?? [],
      notify: (id, frame) =>
        deps.events.publish("plugins.event", {
          id,
          type: "message",
          topic: "deskmate.chat",
          data: null,
          to: frame,
        }),
    });
    this.bridge = {
      ...deps,
      session: this.sessions,
      broadcast: (id, topic, data, from, frame) =>
        this.broadcast(id, topic, data, from, frame),
      watchMedia: (id, frame) => this.watchMedia(id, frame),
      watchPaths: (id, frame, paths) => this.paths.set(id, frame, paths),
      watchChat: (id, frame, session) => this.chats.set(id, frame, session),
      callBackend: (id, method, params) =>
        this.run(id, method, params).catch(callFailed),
    };
    this.triggers = new Triggers({
      presence: this.presence,
      run: (id, command, background, params) =>
        this.run(id, command, params ?? null, { kind: "trigger", background }),
      media: () => deps.media?.(),
      ...(deps.lastRun ? { lastRun: deps.lastRun } : {}),
      log: deps.log,
    });
    this.presence.onClosed((id, frame) => {
      this.unwatchMedia(id, frame);
      this.sessions.closed(id, frame);
      this.paths.stop(id, frame);
      this.chats.stop(id, frame);
    });
    // 设置、数据变了：页面收推送；设置变了还要跑写了 settings 的触发器
    deps.state.subscribeAll((id, e) => {
      deps.events.publish("plugins.event", { id, ...e });
      if (e.type === "settings.changed") this.triggers.settingsChanged(id);
      // 缓存清了：保温中的进程里的内存缓存跟着作废。手上还有命令在跑的（常见写法是命令自己先清缓存再重建，
      // 或者主人点清理缓存时它正在推送）不能现在就让它退——2 秒后会被整组杀掉——记下来，等跑完再退
      if (e.type === "cache.cleared") {
        const p = this.procs.get(id);
        if (p && p.inflight > 0) p.retireWhenIdle = true;
        else void this.retire(id);
      }
    });
  }

  /** 插件开了：登记它的工具，挂上它的触发器。不起进程 */
  start(id: string, onGone: (reason: string) => void): void {
    const active = this.d.service.active(id);
    if (!active?.manifest.main || this.armed.has(id)) return;
    const main = path.resolve(active.dir, active.manifest.main);
    if (!main.startsWith(active.dir + path.sep)) {
      onGone("bad main");
      return;
    }
    const m = active.manifest;
    const hub = this.d.tools?.();
    let unsub = () => {};
    if (hub) {
      // 宿主这头等得比命令自己的超时久一点：超时由跑命令那里报，错误说得清
      const waits = new Map(
        m.tools.map((t) => [
          t.name,
          ((m.timeouts[t.command] ?? TOOL_TIMEOUT_S) + 5) * 1000,
        ]),
      );
      hub.set(
        id,
        m.tools.map(({ command: _command, ...spec }) => spec),
        waits,
      );
      unsub = hub.subscribe(id, (ev) => {
        const run =
          ev.type === "tool.call"
            ? this.run(
                id,
                m.tools.find((t) => t.name === ev.name)?.command ?? ev.name,
                ev.args ?? {},
                { kind: "tool", ...(ev.origin ? { origin: ev.origin } : {}) },
              )
            : ev.type === "receipt.call"
              ? this.run(
                  id,
                  "receipt",
                  { action: ev.action, receipt: ev.receipt },
                  { kind: "receipt" },
                )
              : // 开场带入：请求就是来处（对话、项目、agent、勾了的资源），和工具命令一样放进 ctx.origin
                this.run(id, "context", ev.request, {
                  kind: "context",
                  origin: ev.request,
                });
        run.then(
          (result) => hub.answer(id, { callId: ev.callId, result }),
          (err: unknown) =>
            hub.answer(id, {
              callId: ev.callId,
              error: err instanceof Error ? err.message : String(err),
            }),
        );
      });
    }
    this.armed.set(id, unsub);
    this.triggers.arm(id, m.triggers);
  }

  /** 插件关了、卸了、要更新：撤工具和触发器，关掉进程 */
  async stop(id: string, _opts?: { graceful?: boolean }): Promise<void> {
    this.stopping.add(id);
    this.armed.get(id)?.();
    this.armed.delete(id);
    this.triggers.disarm(id);
    this.d.tools?.()?.clear(id);
    this.presence.forget(id);
    this.sessions.forget(id);
    this.paths.forget(id);
    this.mediaWatchers.delete(id);
    this.syncMedia();
    try {
      await this.retire(id);
    } finally {
      this.stopping.delete(id);
    }
  }

  /**
   * 跑一条命令：进程没起就起，起好了直接用。超时先请命令自己停（ctx.signal），再回错误。
   * 进程退了（崩了、被杀）没答完的都回错误；下一次调用起新进程。
   */
  async run(
    id: string,
    command: string,
    params: unknown,
    opts: RunOptions = {},
  ): Promise<unknown> {
    let active = this.d.service.active(id);
    // 正在停（停用、升级、卸载等旧进程退的那一小段）：这时再起进程，起的是旧代码，还会被一直保温用下去
    if (!active?.manifest.main || this.stopping.has(id))
      throw new ApiError(ERRORS.pluginNotFound, { id });
    if (this.retiring.has(id)) {
      await this.retiring.get(id);
      // 等旧进程退的这一小段里，插件可能被停了、换了版本：重新看一遍，不拿等之前读到的那份去起进程
      active = this.d.service.active(id);
      if (!active?.manifest.main || this.stopping.has(id))
        throw new ApiError(ERRORS.pluginNotFound, { id });
    }
    const m = active.manifest;
    const p = this.ensure(id, path.resolve(active.dir, m.main ?? ""));
    p.inflight += 1;
    clearTimeout(p.idle);
    const call = this.nextCall++;
    const timeoutMs =
      (m.timeouts[command] ??
        (opts.kind === "tool" ? TOOL_TIMEOUT_S : DEFAULT_TIMEOUT_S)) * 1000;
    try {
      await p.ready;
      return await p.peer
        .request(
          "run",
          {
            call,
            command,
            params: params ?? null,
            settings: this.d.state.settings(id, m.settings.fields),
            kind: opts.kind ?? "call",
            ...(opts.origin ? { origin: opts.origin } : {}),
          },
          timeoutMs,
        )
        .catch((err: unknown) => {
          if (!(err instanceof RemoteError)) p.peer.notify("cancel", { call });
          throw err;
        });
    } finally {
      p.inflight -= 1;
      if (p.retireWhenIdle && p.inflight === 0 && this.procs.get(id) === p)
        void this.retire(id);
      else {
        if (!opts.background)
          p.warmUntil = Date.now() + (this.d.warmMs ?? WARM_MS);
        this.scheduleIdle(id, p);
      }
    }
  }

  /** 主人删了对话：跑写了 chatDeleted 的触发器 */
  chatDeleted(session: string): void {
    this.triggers.chatDeleted(session);
  }

  /** 父页面转来的调用（插件的页面没有令牌，见 adr-030 补记） */
  page(id: string, method: string, params: unknown, frame?: string) {
    return runBridge(this.bridge, id, method, params, "page", frame);
  }

  /** 页面或组件格子报露没露着；visible 是 null = 关了 */
  presenceFrom(
    id: string,
    frame: string,
    visible: boolean | null,
    widget?: string,
  ): void {
    this.presence.report(id, frame, visible, widget);
  }

  /** 这个插件现在有没有进程在（「服务」页、测试看） */
  isRunning(id: string): boolean {
    const p = this.procs.get(id);
    return Boolean(p && !p.gone);
  }

  async stopAll(): Promise<void> {
    this.triggers.stop();
    this.presence.stop();
    this.paths.stopAll();
    this.chats.stopAll();
    await Promise.all([...this.procs.keys()].map((id) => this.retire(id)));
  }

  private ensure(id: string, main: string): Proc {
    const have = this.procs.get(id);
    if (have && !have.gone) return have;
    const active = this.d.service.active(id);
    if (!active) throw new ApiError(ERRORS.pluginNotFound, { id });
    const { dataDir, cacheDir } = this.d.dirs(id);
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(cacheDir, { recursive: true });
    // 和 agent、MCP 下游一样用主人 shell 的那份环境（adr-018 §1）。以前用的是 app 自己的：从程序坞打开时
    // PATH 只有系统那几个目录，插件按名字起命令行工具（brew 装的 git、node、数据库客户端）找不到
    const env = { ...childEnv(), ...this.d.env?.(id) };
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
    const child = this.d.supervisor.spawn({
      key: `plugin:${id}`,
      kind: "plugin",
      command: process.execPath,
      // 小进程：新生代给小一点，空闲时占得少（adr-035）
      // 末尾带上插件 id：活动监视器、ps 里认得出是哪个插件（runner 不读它）
      args: ["--max-semi-space-size=1", this.d.runner ?? runnerFile, id],
      env,
      cwd: active.dir,
    });
    const peer = createPeer(
      (line) => {
        if (child.proc.stdin?.writable) child.proc.stdin.write(`${line}\n`);
      },
      (why) => this.d.log(`[plugin ${id}] ${why}`),
    );
    child.proc.stdout?.setEncoding("utf8");
    child.proc.stdout?.on("data", (chunk: string) => peer.feed(chunk));
    child.proc.stdin?.on("error", () => {});
    const p: Proc = {
      child,
      peer,
      inflight: 0,
      warmUntil: 0,
      gone: false,
      ready: Promise.resolve(),
    };
    for (const method of BRIDGE_FOR_COMMANDS)
      peer.handle(method, (params) =>
        runBridge(this.bridge, id, method, params, "backend"),
      );
    p.ready = peer
      .request(
        "init",
        {
          id,
          dir: active.dir,
          main,
          dataDir,
          cacheDir,
          mode: this.d.mode,
          apiVersion: PLUGIN_API_VERSION,
        },
        INIT_TIMEOUT_MS,
      )
      .then(() => undefined);
    // 没起好的进程不留着：不然保温期里的调用都拿到它、立刻再失败，每次失败还给它续保温，插件一直起不来
    p.ready.catch(() => {
      if (this.procs.get(id) === p) void this.retire(id);
    });
    child.onExit((detail) => {
      p.gone = true;
      clearTimeout(p.idle);
      peer.close(`plugin process exited: ${detail}`);
      if (this.procs.get(id) === p) this.procs.delete(id);
    });
    this.procs.set(id, p);
    return p;
  }

  /** 没有在跑的调用了：保温一会儿，再没人调就让它退 */
  private scheduleIdle(id: string, p: Proc): void {
    if (p.inflight > 0 || p.gone) return;
    clearTimeout(p.idle);
    p.idle = setTimeout(
      () => {
        if (p.inflight === 0 && this.procs.get(id) === p) void this.retire(id);
      },
      Math.max(0, p.warmUntil - Date.now()),
    );
    p.idle.unref?.();
  }

  /**
   * 关掉这个插件的进程：先说 bye，它把正在跑的命令、还没回的写盘做完自己退（管道这时还通，照常答它）；
   * 2 秒不退再关 stdin、杀整组
   */
  private retire(id: string): Promise<void> {
    const p = this.procs.get(id);
    if (!p) return this.retiring.get(id) ?? Promise.resolve();
    this.procs.delete(id);
    p.gone = true;
    clearTimeout(p.idle);
    p.peer.notify("bye");
    const leaving = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await new Promise<void>((done) => {
        timer = setTimeout(done, RETIRE_GRACE_MS);
        p.child.onExit(() => done());
        if (p.child.info().state === "exited") done();
      });
      clearTimeout(timer);
      p.child.proc.stdin?.end();
      await p.child.stop(500);
    })().finally(() => {
      if (this.retiring.get(id) === leaving) this.retiring.delete(id);
    });
    this.retiring.set(id, leaving);
    return leaving;
  }

  private watchMedia(id: string, frame?: string): void {
    let set = this.mediaWatchers.get(id);
    if (!set) {
      set = new Set();
      this.mediaWatchers.set(id, set);
    }
    set.add(frame ?? "");
    this.syncMedia();
  }

  private unwatchMedia(id: string, frame: string): void {
    const set = this.mediaWatchers.get(id);
    if (!set?.delete(frame)) return;
    if (set.size === 0) this.mediaWatchers.delete(id);
    this.syncMedia();
  }

  /** 有页面订着才订宿主的正在播放；都关了就退订（media-control 也就能停） */
  private syncMedia(): void {
    const want = this.mediaWatchers.size > 0;
    if (want && !this.mediaOff) {
      const media = this.d.media?.();
      if (!media) return;
      this.mediaOff = media.subscribe((state) => {
        for (const w of this.mediaWatchers.keys())
          this.d.events.publish("plugins.event", {
            id: w,
            type: "media",
            state,
          });
      });
    } else if (!want && this.mediaOff) {
      this.mediaOff();
      this.mediaOff = undefined;
    }
  }

  /** 命令 emit 的、页面 broadcast 的：都推给这个插件开着的页面 */
  private broadcast(
    id: string,
    topic: string,
    data: unknown,
    from: Caller,
    frame?: string,
  ): void {
    // 命令推的只给页面看：这个插件一个页面都没开着就不推（采样类插件组件露着时每秒都 emit，没人收白占推送流）
    if (from === "backend" && this.presence.pages(id).open === 0) return;
    this.d.events.publish("plugins.event", {
      id,
      type: "message",
      topic,
      data,
      ...(frame ? { from: frame } : {}),
    });
  }
}

/** 让退的插件进程最多自己收尾多久 */
const RETIRE_GRACE_MS = 2000;

/** 命令能调的宿主方法（页面能调的另由 bridge 的 only 管） */
const BRIDGE_FOR_COMMANDS = [
  "settings.get",
  "settings.set",
  "data.get",
  "data.read",
  "data.save",
  "data.write",
  "cache.get",
  "cache.read",
  "cache.save",
  "cache.write",
  "cache.clear",
  "widgets.update",
  "desktop.open",
  "desktop.close",
  "secrets.get",
  "secrets.set",
  "secrets.keys",
  "resources.provide",
  "projects.list",
  "media.get",
  "media.control",
  "open",
  "broadcast",
  "session.get",
] as const;

/**
 * 页面调命令，命令抛的错：原因带给页面（插件自己写的字，限长、按纯文本）。
 * 超时、进程没了这些不是插件说的，照旧当内部错误。
 */
export function callFailed(err: unknown): never {
  if (err instanceof RemoteError)
    throw new ApiError(ERRORS.pluginCallFailed, {
      detail: err.message.slice(0, 500),
    });
  throw err;
}
