import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import { PLUGIN_API_VERSION } from "../contract/plugins/version.ts";
import type { EventHub } from "../http/events-hub.ts";
import type { PluginToolHub } from "../mcp/plugin-tools.ts";
import type { PluginHosts, PluginService } from "../modules/plugins/service.ts";
import type { PluginState } from "../modules/plugins/state.ts";
import type { SupervisedChild, Supervisor } from "../supervisor/supervisor.ts";
import {
  BRIDGE_METHODS,
  type BridgeDeps,
  type Caller,
  runBridge,
} from "./bridge.ts";
import { createPeer, type Peer, RemoteError } from "./rpc.ts";

/**
 * 插件 2.0 的宿主（adr-030 §4）：每个有后台代码的插件一个 Node 进程，经看护器起（独立进程组）。
 * 进程里跑 runner.ts，和这里一行一条 JSON-RPC；进程没了调 onGone，退避重启由 PluginService 管。
 * 页面那一头（父页面转来的调用、露没露着）也在这里汇总，转接表见 bridge.ts。
 */

export interface NodeHostDeps
  extends Omit<BridgeDeps, "broadcast" | "callBackend" | "tools"> {
  supervisor: Supervisor;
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
}

interface Running {
  child: SupervisedChild;
  peer: Peer;
  stopping: boolean;
  off: (() => void)[];
}

/** 页面多久不报就当关了：父页面每 30 秒报一次露没露着 */
const FRAME_TTL_MS = 90_000;
const INIT_TIMEOUT_MS = 30_000;
const DISPOSE_MS = 3000;

const runnerFile = path.join(
  import.meta.dirname,
  import.meta.filename.endsWith(".ts") ? "runner.ts" : "runner.js",
);

export class NodePluginHosts implements PluginHosts {
  private readonly d: NodeHostDeps;
  private readonly running = new Map<string, Running>();
  /** 每个插件开着的页面：页面的 key → 露没露着、最后一次报的时候 */
  private readonly frames = new Map<
    string,
    Map<string, { visible: boolean; at: number }>
  >();
  private readonly bridge: BridgeDeps;
  /** 要正在播放推送的插件；没人要了就退订 */
  private readonly mediaWatchers = new Set<string>();
  private mediaOff: (() => void) | undefined;

  constructor(deps: NodeHostDeps) {
    this.d = deps;
    this.bridge = {
      ...deps,
      tools: () => deps.tools?.(),
      broadcast: (id, topic, data, from, frame) =>
        this.broadcast(id, topic, data, from, frame),
      watchMedia: (id) => this.watchMedia(id),
      callBackend: (id, method, params) => {
        const r = this.running.get(id);
        if (!r || r.stopping) throw new ApiError(ERRORS.pluginNotFound, { id });
        return r.peer.request("call", { method, params }).catch(callFailed);
      },
    };
    // 设置、数据变了：后台收通知，页面收推送
    deps.state.subscribeAll((id, e) => {
      this.running.get(id)?.peer.notify(e.type, e);
      deps.events.publish("plugins.event", { id, ...e });
    });
  }

  start(id: string, onGone: (reason: string) => void): void {
    const active = this.d.service.active(id);
    const entry = active?.manifest.main;
    if (!active || !entry || this.running.has(id)) return;
    const { manifest, dir } = active;
    const main = path.resolve(dir, entry);
    if (!main.startsWith(dir + path.sep)) {
      onGone("bad main");
      return;
    }
    const { dataDir, cacheDir } = this.d.dirs(id);
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(cacheDir, { recursive: true });
    const env = Object.fromEntries(
      Object.entries(process.env).filter(
        (e): e is [string, string] => typeof e[1] === "string",
      ),
    );
    Object.assign(env, this.d.env?.(id));
    if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = "1";
    const child = this.d.supervisor.spawn({
      key: `plugin:${id}`,
      kind: "plugin",
      command: process.execPath,
      args: [this.d.runner ?? runnerFile],
      env,
      cwd: dir,
    });
    const peer = createPeer(
      (line) => {
        if (child.proc.stdin?.writable) child.proc.stdin.write(`${line}\n`);
      },
      (why) => this.d.log(`[plugin ${id}] ${why}`),
    );
    const r: Running = { child, peer, stopping: false, off: [] };
    this.running.set(id, r);
    child.proc.stdout?.setEncoding("utf8");
    child.proc.stdout?.on("data", (chunk: string) => peer.feed(chunk));
    for (const method of BRIDGE_METHODS)
      peer.handle(method, (params) =>
        runBridge(this.bridge, id, method, params, "backend"),
      );
    const hub = this.d.tools?.();
    if (hub)
      r.off.push(
        hub.subscribe(id, (ev) => {
          peer.request(ev.type, ev).then(
            (result) => hub.answer(id, { callId: ev.callId, result }),
            (err: unknown) =>
              hub.answer(id, {
                callId: ev.callId,
                error: err instanceof Error ? err.message : String(err),
              }),
          );
        }),
      );
    child.onExit((detail) => {
      this.cleanup(id, r, detail);
      if (!r.stopping) onGone(detail);
    });
    peer
      .request(
        "init",
        {
          id,
          dir,
          main,
          dataDir,
          cacheDir,
          mode: this.d.mode,
          apiVersion: PLUGIN_API_VERSION,
          settings: this.d.state.settings(id, manifest.settings.fields),
        },
        INIT_TIMEOUT_MS,
      )
      .then(
        () => peer.notify("presence", this.presence(id)),
        (err: unknown) => {
          if (r.stopping || this.running.get(id) !== r) return;
          onGone(err instanceof Error ? err.message : String(err));
        },
      );
  }

  async stop(id: string, opts?: { graceful?: boolean }): Promise<void> {
    this.unwatchMedia(id);
    const r = this.running.get(id);
    if (!r) return;
    r.stopping = true;
    if (opts?.graceful !== false)
      await r.peer.request("dispose", null, DISPOSE_MS).catch(() => {});
    await r.child.stop(2000);
    this.cleanup(id, r, "stopped");
  }

  /** 父页面转来的调用（插件的页面没有令牌，见 adr-030 补记） */
  page(id: string, method: string, params: unknown, frame?: string) {
    return runBridge(this.bridge, id, method, params, "page", frame);
  }

  /** 页面报露没露着；visible 是 null = 页面关了 */
  presenceFrom(id: string, frame: string, visible: boolean | null): void {
    let set = this.frames.get(id);
    if (!set) {
      set = new Map();
      this.frames.set(id, set);
    }
    const before = JSON.stringify(this.presence(id));
    if (visible === null) set.delete(frame);
    else set.set(frame, { visible, at: Date.now() });
    const now = this.presence(id);
    if (JSON.stringify(now) !== before)
      this.running.get(id)?.peer.notify("presence", now);
  }

  presence(id: string): { open: number; visible: number } {
    const set = this.frames.get(id);
    if (!set) return { open: 0, visible: 0 };
    const now = Date.now();
    for (const [key, f] of set) if (now - f.at > FRAME_TTL_MS) set.delete(key);
    return {
      open: set.size,
      visible: [...set.values()].filter((f) => f.visible).length,
    };
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  private watchMedia(id: string): void {
    this.mediaWatchers.add(id);
    const media = this.d.media?.();
    if (this.mediaOff || !media) return;
    this.mediaOff = media.subscribe((state) => {
      for (const w of this.mediaWatchers) {
        this.running.get(w)?.peer.notify("media", state);
        this.d.events.publish("plugins.event", { id: w, type: "media", state });
      }
    });
  }

  private unwatchMedia(id: string): void {
    this.mediaWatchers.delete(id);
    if (this.mediaWatchers.size > 0) return;
    this.mediaOff?.();
    this.mediaOff = undefined;
  }

  private broadcast(
    id: string,
    topic: string,
    data: unknown,
    from: Caller,
    frame?: string,
  ): void {
    if (from === "page")
      this.running.get(id)?.peer.notify("message", { topic, data });
    this.d.events.publish("plugins.event", {
      id,
      type: "message",
      topic,
      data,
      ...(frame ? { from: frame } : {}),
    });
  }

  private cleanup(id: string, r: Running, reason: string): void {
    if (this.running.get(id) !== r) return;
    this.running.delete(id);
    for (const off of r.off.splice(0)) off();
    r.peer.close(reason);
    this.d.tools?.()?.clear(id);
    this.unwatchMedia(id);
  }
}

/**
 * 页面调后台，后台处理函数抛的错：原因带给页面（插件自己写的字，限长、按纯文本）。
 * 超时、进程没了这些不是插件说的，照旧当内部错误。
 */
export function callFailed(err: unknown): never {
  if (err instanceof RemoteError)
    throw new ApiError(ERRORS.pluginCallFailed, {
      detail: err.message.slice(0, 500),
    });
  throw err;
}
