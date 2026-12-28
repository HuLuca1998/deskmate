import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  type McpServerView,
  type McpStatus,
  type McpView,
  type OwnerServerInput,
  secretNames,
  slug,
  type ToolApproval,
  type ToolEffect,
  transportTarget,
} from "../../contract/mcp.ts";
import { type AskOwner, approve } from "../../mcp/approve.ts";
import { type CallSink, recordCall } from "../../mcp/call-record.ts";
import {
  Downstream,
  type DownstreamTool,
  type ToolResult,
} from "../../mcp/downstream.ts";
import { type Conn, Downstreams } from "../../mcp/downstreams.ts";

export type { Conn, McpServiceDeps };

import {
  capResult,
  errorResult,
  PluginToolHub,
  type ToolOrigin,
} from "../../mcp/plugin-tools.ts";
import {
  keepMounts,
  type McpState,
  type Mount,
  newMount,
  readMcpState,
  readSecrets,
  type ServerSetting,
  type ToolSetting,
  touchMount,
} from "../../mcp/store.ts";
import { descsOf, exposuresOf } from "./exposure.ts";
import { forAgent, openTransport, sealTransport } from "./secrets.ts";
import {
  type Desc,
  type Exposure,
  HINTS,
  type McpServiceDeps,
} from "./service-types.ts";

/**
 * MCP 登记表与网关背后的业务（docs/adr-016-MCP集中管理.md）：插件的工具、插件声明的服务、主人加的服务
 * 汇成一张表；开关、只读会话、免问都在这里判。不认识任何具体的插件或服务（硬规矩 2）。
 */

const MAX_MOUNTS = 200;
// 取工具表时等下游连上的时间。以前等 20 秒：有一个下游启动卡住时，每个新对话拿工具表都要等满，
// 不少 agent 的 MCP 初始化超时比这短，结果整个 deskmate 的工具都没挂上。连上之后本来就会推 list_changed
const LIST_WAIT_MS = 3_000;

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
  /**
   * 内核自己的工具（派子 agent，adr-026 §3.3）：不在登记表里、没有开关，哪个挂载拿得到由对话那一层说了算。
   * 同样由对话那一层填；call 回 undefined 是「这个名字不是内核的工具」
   */
  kernel:
    | {
        list(token: string): Record<string, unknown>[];
        call(
          token: string,
          name: string,
          args: unknown,
        ): Promise<ToolResult> | undefined;
      }
    | undefined;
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
      connect:
        deps.connect ??
        ((t, onExit, id) =>
          new Downstream(t, onExit, {
            id,
            ...(deps.supervisor ? { supervisor: deps.supervisor } : {}),
          })),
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
            ...(e.locked ? { locked: true } : {}),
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
    if (patch.approval === "auto" && desc.locked?.includes(tool))
      throw new ApiError(ERRORS.invalid, { field: "approval" });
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

  /**
   * 插件卸掉了（不留数据）、或者同一个 id 换了来源重装：它名下的工具设置（「以后都直接用」）、主人填的密钥都清掉。
   * 不清的话，别的来源的同名插件一装上就继承免问和密钥。键是 plugin.<id> 和 plugin.<id>.<服务>
   */
  forgetPlugin(plugin: string): void {
    const mine = (id: string) =>
      id === `plugin.${plugin}` || id.startsWith(`plugin.${plugin}.`);
    let changed = false;
    for (const id of Object.keys(this.state.servers))
      if (mine(id)) {
        this.runtime.stop(id);
        delete this.state.servers[id];
        changed = true;
      }
    for (const id of Object.keys(this.secrets))
      if (mine(id)) {
        delete this.secrets[id];
        changed = true;
      }
    if (!changed) return;
    this.save();
    this.changed();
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
  createMount(label: string, readonly: boolean, role?: "manager"): Mount {
    const mount = newMount(label, readonly, role);
    this.state.mounts = keepMounts([...this.state.mounts, mount], MAX_MOUNTS);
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

  /** 对话起进程时认自己的令牌：还在就记成「刚用过」（留哪些按这个算），回它；不在了回 undefined，由调用方重发一个 */
  useMount(token: string): Mount | undefined {
    const next = touchMount(this.state.mounts, token);
    if (next !== this.state.mounts) {
      this.state.mounts = next;
      this.save();
    }
    return this.mountOf(token);
  }

  onToolsChanged(fn: () => void): () => void {
    this.toolListeners.add(fn);
    return () => this.toolListeners.delete(fn);
  }

  /** 一个会话现在拿得到的工具；开着没连上的先连（最多等一会儿，连不上用上次存的清单） */
  async listFor(mount: Mount): Promise<Record<string, unknown>[]> {
    // 外部管理者只拿内核派活的那一组，不用等下游连上（adr-036 §5）
    if (mount.role === "manager") return this.kernel?.list(mount.token) ?? [];
    const waits = this.descs().map((d) => this.ensure(d));
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      Promise.allSettled(waits),
      new Promise((r) => {
        timer = setTimeout(r, LIST_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    // 只读会话（局域网来的提问）拿不到内核的工具：派活会改东西
    const kernel = mount.readonly ? [] : (this.kernel?.list(mount.token) ?? []);
    return kernel.concat(
      this.visible(mount).map((e) => ({
        name: e.exposed,
        title: `${e.desc.name} · ${e.tool.title ?? e.tool.name}`,
        description: e.tool.description,
        inputSchema: e.tool.inputSchema,
        // 不带的话协议按「有破坏性、会碰外面」算，agent 自己那层会按最坏情况拦
        annotations: HINTS[e.effect],
      })),
    );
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
    const own = mount.readonly
      ? undefined
      : this.kernel?.call(mount.token, name, args);
    if (own) {
      // 内核派遣工具也记进对话流（adr-026 2026-12-15 补记）：不记的话界面只有 agent 报的裸调用、
      // 没有结果，pickView 落到 json:null，每个 agents__* 都显示「没有内容」
      // 标题用工具自己的人话名（出错时界面没有卡片数据，行上显示的就是它）
      const listed = this.kernel
        ?.list(mount.token)
        .find((t) => t.name === name)?.title;
      const title = typeof listed === "string" ? listed : name;
      const rec = recordCall(this.onCall, mount.token, {
        tool: name,
        title,
        args,
      });
      return own.then(
        (r) => rec.done(r),
        (err: unknown) => rec.done(errorResult(String(err))),
      );
    }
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
        ...(e.locked ? { noAlways: true } : {}),
      });
      if (typeof ok !== "string") return { result: ok, denied: true };
      if (ok === "always" && !e.locked)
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
    return descsOf(
      this.d.activePlugins(),
      (plugin) => this.hub.list(plugin) !== undefined,
      this.state.owners,
    );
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
    return exposuresOf(
      this.descs(),
      (id) => this.setting(id),
      (desc) => this.toolsOf(desc),
    );
  }

  private visible(mount: Mount): Exposure[] {
    // 外部管理者只派活：插件和 MCP 服务的工具不给它（adr-036 §5）
    if (mount.role === "manager") return [];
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
