import { randomBytes } from "node:crypto";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  exposedName,
  fillSecrets,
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
import {
  Downstream,
  type DownstreamTool,
  type ToolResult,
} from "../../mcp/downstream.ts";
import { errorResult, PluginToolHub } from "../../mcp/plugin-tools.ts";
import {
  type McpState,
  type Mount,
  readMcpState,
  readSecrets,
  type ServerSetting,
  type ToolSetting,
} from "../../mcp/store.ts";
import type { JsonFile } from "../../store/json-file.ts";

/**
 * MCP 登记表与网关背后的业务（docs/adr-016-MCP集中管理.md）：插件的工具、插件声明的服务、主人加的服务
 * 汇成一张表；开关、只读会话、免问都在这里判。不认识任何具体的插件或服务（硬规矩 2）。
 */

/** 密钥加解密：Electron 的 safeStorage 异步接口，测试里换成假的 */
export interface Vault {
  seal(text: string): Promise<string>;
  open(sealed: string): Promise<string | undefined>;
}

/** 下游连接：测试里换成假的 */
export interface Conn {
  start(): Promise<void>;
  listTools(): Promise<DownstreamTool[]>;
  callTool(name: string, args: unknown): Promise<ToolResult>;
  close(): void;
  lastError(): string;
}

export interface McpServiceDeps {
  file: JsonFile;
  secretsFile: JsonFile;
  vault: Vault;
  events: EventHub;
  /** 正在用的插件：id、名字、清单里的 contributes.mcp */
  activePlugins(): { id: string; name: string; mcp: McpEntry[] }[];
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
}

interface Runtime {
  conn?: Conn;
  status: McpStatus;
  error?: string;
  tools?: DownstreamTool[];
  starting?: Promise<void>;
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

export class McpService {
  readonly hub: PluginToolHub;
  private readonly d: McpServiceDeps;
  private state: McpState;
  private secrets: Record<string, Record<string, string>>;
  private readonly runtime = new Map<string, Runtime>();
  private readonly toolListeners = new Set<() => void>();

  constructor(deps: McpServiceDeps) {
    this.d = deps;
    this.state = readMcpState(deps.file.read());
    this.secrets = readSecrets(deps.secretsFile.read());
    this.hub = new PluginToolHub(() => this.changed());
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
    else this.stop(id);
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
        ...(await this.extractSecrets(input.transport)),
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
    this.stop(id);
    this.state.owners = this.state.owners.filter((o) => o.id !== id);
    delete this.state.servers[id];
    delete this.secrets[id];
    this.runtime.delete(id);
    this.save();
    this.changed();
    return this.view();
  }

  restartServer(id: string): McpView {
    const desc = this.require(id);
    this.stop(id);
    this.runtime.delete(id);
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
    this.changed();
    return mount;
  }

  deleteMount(token: string): McpView {
    this.state.mounts = this.state.mounts.filter((m) => m.token !== token);
    this.save();
    this.changed();
    return this.view();
  }

  /** 插件开了、停了：插件声明的服务跟着出现、消失 */
  syncPlugins(): void {
    // 停了、卸了、出错的插件：它登记的工具收掉，没答完的调用回错误
    const active = new Set(this.d.activePlugins().map((p) => p.id));
    for (const id of this.hub.plugins())
      if (!active.has(id)) this.hub.clear(id);
    const live = new Set(this.descs().map((d) => d.id));
    for (const id of [...this.runtime.keys()]) {
      if (live.has(id)) continue;
      this.stop(id);
      this.runtime.delete(id);
    }
    this.changed();
  }

  stopAll(): void {
    for (const id of [...this.runtime.keys()]) this.stop(id);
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
    await Promise.race([
      Promise.allSettled(waits),
      new Promise((r) => setTimeout(r, LIST_WAIT_MS)),
    ]);
    return this.visible(mount).map((e) => ({
      name: e.exposed,
      title: `${e.desc.name} · ${e.tool.title ?? e.tool.name}`,
      description: e.tool.description,
      inputSchema: e.tool.inputSchema,
      ...(e.effect === "read" ? { annotations: { readOnlyHint: true } } : {}),
    }));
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
    if (e.approval !== "auto")
      return errorResult(
        `Tool ${name} needs the Deskmate owner's approval. Ask the owner to set it to "use directly" in Deskmate's MCP page, then try again.`,
      );
    if (e.desc.kind === "tools") {
      const plugin =
        e.desc.source.kind === "plugin" ? e.desc.source.plugin : "";
      return this.hub.call(plugin, e.tool.name, args);
    }
    try {
      await this.ensure(e.desc);
      const conn = this.runtime.get(e.desc.id)?.conn;
      if (!conn)
        return errorResult(`MCP server ${e.desc.name} is not running.`);
      return await conn.callTool(e.tool.name, args);
    } catch (err) {
      return errorResult(
        `MCP server ${e.desc.name} failed: ${err instanceof Error ? err.message : String(err)}`,
      );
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
        });
      for (const m of p.mcp)
        out.push({
          id: `plugin.${p.id}.${m.id}`,
          name: m.name,
          description: m.description,
          source: { kind: "plugin", plugin: p.id },
          kind: m.transport.kind,
          prefix: `${p.id}_${m.id}`,
          transport: m.transport,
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
        out.push({
          exposed: exposedName(desc.prefix, tool.name, taken),
          desc,
          tool,
          enabled: s.enabled && ts.enabled !== false,
          effect:
            ts.effect ??
            tool.pluginEffect ??
            (tool.readOnly ? "read" : "outward"),
          ownerRead: ts.effect === "read",
          approval: ts.approval ?? s.approval ?? "ask",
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
    const rt = this.runtime.get(desc.id) ?? { status: "idle" as McpStatus };
    this.runtime.set(desc.id, rt);
    if (rt.starting) return rt.starting;
    if (rt.status === "ready" || rt.status === "error")
      return Promise.resolve();
    rt.starting = this.start(desc, rt).finally(() => {
      rt.starting = undefined;
    });
    return rt.starting;
  }

  private async start(desc: Desc, rt: Runtime): Promise<void> {
    const transport = desc.transport as McpTransport;
    const opened = new Map<string, string | undefined>();
    for (const name of secretNames(transport)) {
      const sealed = this.secrets[desc.id]?.[name];
      opened.set(
        name,
        sealed === undefined ? undefined : await this.d.vault.open(sealed),
      );
    }
    const filled = fillSecrets(transport, (name) => opened.get(name));
    if (!filled) {
      rt.status = "error";
      rt.error = "err.mcp.secretMissing";
      this.changed();
      return;
    }
    rt.status = "starting";
    delete rt.error;
    this.changed();
    const make = this.d.connect ?? ((t, onExit) => new Downstream(t, onExit));
    const conn = make(filled, (reason) => {
      if (rt.conn !== conn) return;
      rt.conn = undefined;
      rt.status = "error";
      rt.error = reason.slice(0, 300) || "exited";
      this.d.log?.(`mcp ${desc.id} exited: ${reason}`);
      this.changed();
    });
    rt.conn = conn;
    try {
      await conn.start();
      const tools = await conn.listTools();
      if (rt.conn !== conn) return;
      rt.tools = tools;
      rt.status = "ready";
      this.state.servers[desc.id] = { ...this.setting(desc.id), cache: tools };
      this.save();
    } catch (err) {
      if (rt.conn === conn) {
        rt.conn = undefined;
        rt.status = "error";
        const detail =
          conn.lastError() ||
          (err instanceof Error ? err.message : String(err));
        rt.error = detail.slice(0, 300);
      }
      conn.close();
    }
    this.changed();
  }

  private stop(id: string): void {
    const rt = this.runtime.get(id);
    if (!rt) return;
    const conn = rt.conn;
    rt.conn = undefined;
    rt.status = "idle";
    delete rt.error;
    conn?.close();
  }

  private async extractSecrets(t: McpTransport): Promise<{
    transport: McpTransport;
    sealed: Record<string, string>;
  }> {
    const sealed: Record<string, string> = {};
    const move = async (prefix: string, o: Record<string, string>) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(o)) {
        if (v === "" || v.includes("${secret:")) {
          out[k] = v;
          continue;
        }
        const name = `${prefix}${k.replace(/[^A-Za-z0-9_]/g, "_")}`.slice(
          0,
          64,
        );
        sealed[name] = await this.d.vault.seal(v);
        out[k] = `\${secret:${name}}`;
      }
      return out;
    };
    const transport: McpTransport =
      t.kind === "stdio"
        ? { ...t, env: await move("ENV_", t.env) }
        : { ...t, headers: await move("HDR_", t.headers) };
    return { transport, sealed };
  }

  private save(): void {
    this.d.file.write(this.state);
    this.d.secretsFile.write(this.secrets);
  }

  private changed(): void {
    this.d.events.publish("mcp.changed", this.view());
    for (const fn of this.toolListeners) fn();
  }
}
