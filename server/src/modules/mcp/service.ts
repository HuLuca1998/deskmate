import { randomBytes } from "node:crypto";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  exposedName,
  fillPluginDir,
  type McpEntry,
  type McpKind,
  type McpServerView,
  type McpStatus,
  type McpTransport,
  type McpView,
  type OwnerServerInput,
  secretNames,
  slug,
  type ToolApproval,
  type ToolEffect,
  transportTarget,
} from "../../contract/mcp.ts";
import type { EventHub } from "../../http/events-hub.ts";
import { type AskOwner, approve } from "../../mcp/approve.ts";
import { type CallSink, recordCall } from "../../mcp/call-record.ts";
import {
  Downstream,
  type DownstreamTool,
  type ToolResult,
} from "../../mcp/downstream.ts";
import { type Conn, Downstreams } from "../../mcp/downstreams.ts";

export type { Conn };

import {
  capResult,
  errorResult,
  PluginToolHub,
  type ToolOrigin,
} from "../../mcp/plugin-tools.ts";
import {
  type McpState,
  type Mount,
  readMcpState,
  readSecrets,
  type ServerSetting,
  type ToolSetting,
} from "../../mcp/store.ts";
import type { JsonFile } from "../../store/json-file.ts";
import {
  forAgent,
  openTransport,
  sealTransport,
  type Vault,
} from "./secrets.ts";

/**
 * MCP 登记表与网关背后的业务（docs/adr-016-MCP集中管理.md）：插件的工具、插件声明的服务、主人加的服务
 * 汇成一张表；开关、只读会话、免问都在这里判。不认识任何具体的插件或服务（硬规矩 2）。
 */

/** 下游连接：测试里换成假的 */
export interface McpServiceDeps {
  file: JsonFile;
  secretsFile: JsonFile;
  vault: Vault;
  events: EventHub;
  /** 正在用的插件：id、名字、清单里的 contributes.mcp */
  activePlugins(): {
    id: string;
    name: string;
    /** 插件的安装目录：清单 stdio 命令里的 `${plugin}` 换成它（adr-029 §3.1） */
    dir?: string;
    mcp: McpEntry[];
    /** 清单里装时免问的工具（adr-027 §9.5） */
    freeTools?: string[];
  }[];
  connect?: (t: McpTransport, onExit: (reason: string) => void) => Conn;
  log?: (line: string) => void;
}

interface Desc {
  id: string;
  name: string;
  description: string;
  source: McpServerView["source"];
  kind: McpKind;
  prefix: string;
  transport?: McpTransport;
  free?: string[];
  /** 插件开着就起，不等会话用到（adr-029 §3.1） */
  keepAlive?: boolean;
}

/** 一个交出去的工具：网关按 exposed 名找回服务和原名 */

interface Exposure {
  exposed: string;
  desc: Desc;
  tool: DownstreamTool & { pluginEffect?: ToolEffect };
  enabled: boolean;
  effect: ToolEffect;
  /** 主人亲手标过「只看」：只有这种进只读会话 */
  ownerRead: boolean;
  approval: ToolApproval;
}

const MAX_MOUNTS = 200;
const LIST_WAIT_MS = 20_000;

/** 影响等级 → 发给 agent 的 MCP 标注（等级是主人改标过的或工具自报的，adr-016 §5） */
const HINTS = {
  read: { readOnlyHint: true, openWorldHint: false },
  local: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  outward: { readOnlyHint: false, openWorldHint: true },
} as const;
const why = (error: string | undefined) => (error ? ` (${error})` : "");

export class McpService {
  readonly hub: PluginToolHub;
  /** 挂载是哪个对话的：对话那一层装好后填进来（网关不认识对话，adr-022 §4） */
  origin: ((token: string) => ToolOrigin | undefined) | undefined;
  /**
   * 工具没设成「直接用」时，去调用它的那个对话里问主人：这次允许 / 以后都直接用 / 不允许。
   * 同样由对话那一层填；回 undefined 是这个挂载不属于哪个开着的对话，没处问。
   */
  askOwner: AskOwner | undefined;
  /** 每次调用记进那个对话（adr-028 §5）：对话那一层填 */
  onCall: CallSink | undefined;
  private readonly d: McpServiceDeps;
  private state: McpState;
  private secrets: Record<string, Record<string, string>>;
  private readonly runtime: Downstreams;
  private readonly toolListeners = new Set<() => void>();

  constructor(deps: McpServiceDeps) {
    this.d = deps;
    this.state = readMcpState(deps.file.read());
    this.secrets = readSecrets(deps.secretsFile.read());
    this.hub = new PluginToolHub(() => this.changed());
    this.runtime = new Downstreams({
      open: (id, t) => openTransport(deps.vault, t, this.secrets[id] ?? {}),
      connect: deps.connect ?? ((t, onExit) => new Downstream(t, onExit)),
      log: deps.log,
      starting: () => this.viewChanged(),
      settled: (id, tools) => {
        if (tools) {
          this.state.servers[id] = { ...this.setting(id), cache: tools };
          this.save();
        }
        this.changed();
      },
    });
  }

  // —— 管理器用的 ——

  view(): McpView {
    const exp = this.exposures();
    const servers = this.descs().map((desc): McpServerView => {
      const rt = this.runtime.get(desc.id);
      const setting = this.setting(desc.id);
      const status: McpStatus =
        desc.kind === "tools" ? "ready" : (rt?.status ?? "idle");
      return {
        id: desc.id,
        name: desc.name,
        description: desc.description,
        source: desc.source,
        kind: desc.kind,
        target: desc.transport ? transportTarget(desc.transport) : "",
        enabled: setting.enabled,
        approval: setting.approval ?? "ask",
        status,
        ...(rt?.error ? { error: rt.error } : {}),
        secrets: desc.transport
          ? secretNames(desc.transport).map((name) => ({
              name,
              set: this.secrets[desc.id]?.[name] !== undefined,
            }))
          : [],
        tools: exp
          .filter((e) => e.desc.id === desc.id)
          .map((e) => ({
            name: e.tool.name,
            ...(e.tool.title ? { title: e.tool.title } : {}),
            description: e.tool.description,
            // 只是工具自己的开关；服务关了界面另外变淡
            enabled: setting.tools[e.tool.name]?.enabled !== false,
            effect: e.effect,
            approval: e.approval,
            exposedAs: e.exposed,
          })),
      };
    });
    return { servers, mounts: this.state.mounts.length };
  }

  /** 管理器打开时：开着、还没连过的服务连一下，好列出工具 */
  warmUp(): void {
    for (const desc of this.descs()) void this.ensure(desc);
  }

  updateServer(
    id: string,
    patch: { enabled?: boolean; approval?: ToolApproval },
  ): McpView {
    const desc = this.require(id);
    const s = this.setting(id);
    if (patch.enabled !== undefined) s.enabled = patch.enabled;
    if (patch.approval) {
      s.approval = patch.approval;
      for (const name of Object.keys(s.tools)) {
        const { approval: _old, ...rest } = s.tools[name] ?? {};
        s.tools[name] = rest;
      }
    }
    this.state.servers[id] = s;
    this.save();
    if (s.enabled) void this.ensure(desc);
    else this.runtime.stop(id);
    this.changed();
    return this.view();
  }

  updateTool(id: string, tool: string, patch: ToolSetting): McpView {
    const desc = this.require(id);
    if (!this.toolsOf(desc).some((t) => t.name === tool))
      throw new ApiError(ERRORS.invalid, { field: "tool" });
    const s = this.setting(id);
    s.tools[tool] = { ...s.tools[tool], ...patch };
    this.state.servers[id] = s;
    this.save();
    this.changed();
    return this.view();
  }

  /** 主人加的服务：环境变量和请求头的值挪进密钥存储，表里只留占位 */
  async addOwners(inputs: OwnerServerInput[]): Promise<McpView> {
    // 先把密钥都加密好，再在同步段里起 id、写表，两次添加交错也不会撞号
    const ready = await Promise.all(
      inputs.map(async (input) => ({
        input,
        ...(await sealTransport(this.d.vault, input.transport)),
      })),
    );
    for (const { input, transport, sealed } of ready) {
      let id = `owner.${slug(input.name)}`;
      for (let i = 2; this.descs().some((d) => d.id === id); i++)
        id = `owner.${slug(input.name)}-${i}`;
      this.state.owners.push({
        id,
        name: input.name,
        description: input.description,
        transport,
      });
      this.state.servers[id] = { enabled: true, tools: {}, cache: [] };
      this.secrets[id] = sealed;
    }
    this.save();
    this.changed();
    this.warmUp();
    return this.view();
  }

  deleteServer(id: string): McpView {
    if (!this.state.owners.some((o) => o.id === id))
      throw new ApiError(ERRORS.mcpNotFound, { id });
    this.runtime.stop(id);
    this.state.owners = this.state.owners.filter((o) => o.id !== id);
    delete this.state.servers[id];
    delete this.secrets[id];
    this.save();
    this.changed();
    return this.view();
  }

  restartServer(id: string): McpView {
    const desc = this.require(id);
    this.runtime.stop(id);
    void this.ensure(desc);
    this.changed();
    return this.view();
  }

  async updateSecret(
    id: string,
    name: string,
    value: string,
  ): Promise<McpView> {
    const desc = this.require(id);
    if (!desc.transport || !secretNames(desc.transport).includes(name))
      throw new ApiError(ERRORS.invalid, { field: "name" });
    const sealed = await this.d.vault.seal(value);
    this.secrets[id] = { ...this.secrets[id], [name]: sealed };
    this.save();
    return this.restartServer(id);
  }

  /** 给一个会话发挂载（adr-016 §4）：令牌只认网关，调不了 app 的别的接口 */
  createMount(label: string, readonly: boolean): Mount {
    const mount = {
      token: randomBytes(24).toString("base64url"),
      label,
      readonly,
      at: Date.now(),
    };
    this.state.mounts = [...this.state.mounts, mount].slice(-MAX_MOUNTS);
    this.save();
    this.viewChanged();
    return mount;
  }

  deleteMount(token: string): McpView {
    this.state.mounts = this.state.mounts.filter((m) => m.token !== token);
    this.save();
    this.viewChanged();
    return this.view();
  }

  /** 插件开了、停了：插件声明的服务跟着出现、消失 */
  syncPlugins(): void {
    // 停了、卸了、出错的插件：它登记的工具收掉，没答完的调用回错误
    const active = new Set(this.d.activePlugins().map((p) => p.id));
    for (const id of this.hub.plugins())
      if (!active.has(id)) this.hub.clear(id);
    const live = new Set(this.descs().map((d) => d.id));
    for (const id of this.runtime.ids()) {
      if (live.has(id)) continue;
      this.runtime.stop(id);
    }
    // 常驻的：插件一开就起（停了的在上面已经断开）
    for (const desc of this.descs()) if (desc.keepAlive) void this.ensure(desc);
    this.changed();
  }

  stopAll(): void {
    for (const id of this.runtime.ids()) this.runtime.stop(id);
    this.d.file.flush();
    this.d.secretsFile.flush();
  }

  // —— 网关用的 ——

  mountOf(token: string): Mount | undefined {
    return this.state.mounts.find((m) => m.token === token);
  }

  onToolsChanged(fn: () => void): () => void {
    this.toolListeners.add(fn);
    return () => this.toolListeners.delete(fn);
  }

  /** 一个会话现在拿得到的工具；开着没连上的先连（最多等一会儿，连不上用上次存的清单） */
  async listFor(mount: Mount): Promise<Record<string, unknown>[]> {
    const waits = this.descs().map((d) => this.ensure(d));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled(waits),
      new Promise((r) => {
        timer = setTimeout(r, LIST_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    return this.visible(mount).map((e) => ({
      name: e.exposed,
      title: `${e.desc.name} · ${e.tool.title ?? e.tool.name}`,
      description: e.tool.description,
      inputSchema: e.tool.inputSchema,
      // 不带的话协议按「有破坏性、会碰外面」算，agent 自己那层会按最坏情况拦
      annotations: HINTS[e.effect],
    }));
  }

  /** 一个会话现在看得到几个工具：只数，不为了数去连下游（对话的环境卡片用） */
  countFor(mount: Mount): number {
    return this.visible(mount).length;
  }

  /** 调一个工具：每次现查开关、会话类型、免问（adr-016 §5） */
  async callFor(
    mount: Mount,
    name: string,
    args: unknown,
  ): Promise<ToolResult> {
    const e = this.visible(mount).find((x) => x.exposed === name);
    if (!e)
      return errorResult(
        `Tool ${name} is not available: the Deskmate owner turned it off or it does not exist.`,
      );
    const title = `${e.desc.name} · ${e.tool.title ?? e.tool.name}`;
    const rec = recordCall(this.onCall, mount.token, {
      tool: name,
      title,
      ...(e.desc.source.kind === "plugin"
        ? { plugin: e.desc.source.plugin }
        : {}),
      args,
    });
    return this.run(mount, e, name, args, title).then(
      (r) => (r.denied ? rec.denied(r.result) : rec.done(r.result)),
      (err: unknown) => rec.done(errorResult(String(err))),
    );
  }

  /** 真去调：先过免问，再转给插件或下游；denied 是主人没放行 */
  private async run(
    mount: Mount,
    e: Exposure,
    name: string,
    args: unknown,
    title: string,
  ): Promise<{ result: ToolResult; denied?: boolean }> {
    if (e.approval !== "auto") {
      const ok = await approve(this.askOwner, mount.token, name, {
        title,
        effect: e.effect,
        args,
      });
      if (typeof ok !== "string") return { result: ok, denied: true };
      if (ok === "always")
        this.updateTool(e.desc.id, e.tool.name, { approval: "auto" });
    }
    if (e.desc.kind === "tools") {
      const plugin =
        e.desc.source.kind === "plugin" ? e.desc.source.plugin : "";
      return {
        result: await this.hub.call(
          plugin,
          e.tool.name,
          args,
          this.origin?.(mount.token),
        ),
      };
    }
    try {
      await this.ensure(e.desc);
      const conn = this.runtime.get(e.desc.id)?.conn;
      if (!conn)
        return {
          result: errorResult(
            `MCP server ${e.desc.name} is not running${why(this.runtime.get(e.desc.id)?.error)}.`,
          ),
        };
      // 下游服务不许带视图数据（adr-028 §7）
      const { view: _view, ...r } = await conn.callTool(e.tool.name, args);
      return { result: capResult(r) };
    } catch (err) {
      return {
        result: errorResult(
          `MCP server ${e.desc.name} failed: ${forAgent(err instanceof Error ? err.message : String(err))}`,
        ),
      };
    }
  }

  // —— 内部 ——

  private descs(): Desc[] {
    const out: Desc[] = [];
    const active = this.d.activePlugins();
    for (const p of active) {
      if (this.hub.list(p.id))
        out.push({
          id: `plugin.${p.id}`,
          name: p.name,
          description: "",
          source: { kind: "plugin", plugin: p.id },
          kind: "tools",
          prefix: p.id,
          ...(p.freeTools?.length ? { free: p.freeTools } : {}),
        });
      for (const m of p.mcp)
        out.push({
          id: `plugin.${p.id}.${m.id}`,
          name: m.name,
          description: m.description,
          source: { kind: "plugin", plugin: p.id },
          kind: m.transport.kind,
          prefix: `${p.id}_${m.id}`,
          transport: p.dir ? fillPluginDir(m.transport, p.dir) : m.transport,
          ...(m.keepAlive ? { keepAlive: true } : {}),
        });
    }
    for (const o of this.state.owners)
      out.push({
        id: o.id,
        name: o.name,
        description: o.description,
        source: { kind: "owner" },
        kind: o.transport.kind,
        prefix: o.id.slice("owner.".length),
        transport: o.transport,
      });
    return out;
  }

  private require(id: string): Desc {
    const desc = this.descs().find((d) => d.id === id);
    if (!desc) throw new ApiError(ERRORS.mcpNotFound, { id });
    return desc;
  }

  private setting(id: string): ServerSetting {
    return this.state.servers[id] ?? { enabled: true, tools: {}, cache: [] };
  }

  private toolsOf(
    desc: Desc,
  ): (DownstreamTool & { pluginEffect?: ToolEffect })[] {
    if (desc.kind === "tools") {
      const plugin = desc.source.kind === "plugin" ? desc.source.plugin : "";
      return (this.hub.list(plugin) ?? []).map((t) => ({
        ...t,
        pluginEffect: t.effect,
      }));
    }
    return this.runtime.get(desc.id)?.tools ?? this.setting(desc.id).cache;
  }

  private exposures(): Exposure[] {
    const taken = new Set<string>();
    const out: Exposure[] = [];
    for (const desc of this.descs()) {
      const s = this.setting(desc.id);
      for (const tool of this.toolsOf(desc)) {
        const ts = s.tools[tool.name] ?? {};
        const effect =
          ts.effect ??
          tool.pluginEffect ??
          (tool.readOnly ? "read" : "outward");
        out.push({
          exposed: exposedName(desc.prefix, tool.name, taken),
          desc,
          tool,
          enabled: s.enabled && ts.enabled !== false,
          effect,
          ownerRead: ts.effect === "read",
          approval:
            ts.approval ??
            s.approval ??
            // 装时免问：主人装的时候点过头；自标「别人会看到」的不算（adr-027 §9.5）
            (desc.free?.includes(tool.name) && effect !== "outward"
              ? "auto"
              : "ask"),
        });
      }
    }
    return out;
  }

  private visible(mount: Mount): Exposure[] {
    return this.exposures().filter(
      (e) => e.enabled && (!mount.readonly || e.ownerRead),
    );
  }

  /** 开着、要连下游、还没连的：连上并拿工具清单 */
  private ensure(desc: Desc): Promise<void> {
    if (
      desc.kind === "tools" ||
      !desc.transport ||
      !this.setting(desc.id).enabled
    )
      return Promise.resolve();
    return this.runtime.ensure(desc.id, desc.name, desc.transport);
  }

  private save(): void {
    this.d.file.write(this.state);
    this.d.secretsFile.write(this.secrets);
  }

  /** 只是管理器里看到的变了（挂载数、正在启动） */
  private viewChanged(): void {
    this.d.events.publish("mcp.changed", this.view());
  }

  /** agent 拿得到的工具可能变了：管理器更新，开着的会话各推一条 list_changed */
  private changed(): void {
    this.viewChanged();
    for (const fn of this.toolListeners) fn();
  }
}
