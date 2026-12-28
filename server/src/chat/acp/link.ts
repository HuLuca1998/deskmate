import type * as acp from "@agentclientprotocol/sdk";
import type { ConfigOption } from "../../contract/chat/views.ts";
import type { ContentBlock } from "../attachments.ts";
import { readConfigOptions } from "./normalize.ts";
import type { Transport } from "./process.ts";
import { loadAcp } from "./sdk.ts";

/**
 * 和一个 agent 进程的 ACP 连接（adr-017 §2、§3）：握手、新建或接上会话、跑一轮、改配置项。
 * 只讲标准 ACP，不认识哪一家；各家的差别在 agents/。不认识 Electron。
 */

/** agent 反过来问客户端的事：交给会话那一层 */
export interface LinkHandlers {
  update(params: unknown): void;
  /** 回 RequestPermissionResponse */
  permission(params: unknown, signal: AbortSignal): Promise<unknown>;
  /** 回 CreateElicitationResponse */
  elicit(params: unknown, signal: AbortSignal): Promise<unknown>;
  exit(detail: string): void;
}

export interface AgentHello {
  name?: string;
  version?: string;
  http: boolean;
  resume: boolean;
  load: boolean;
  /** 能删会话（session/delete）、能关会话（session/close）：拉模型表的临时会话用完收拾掉 */
  delete: boolean;
  close: boolean;
  /** 建会话时认标准的追加系统提示词（`systemPrompt`） */
  systemPrompt: boolean;
  /** 认额外目录（`additionalDirectories`） */
  dirs: boolean;
  /** 话里能带图片、能内嵌文件全文（`promptCapabilities`，adr-033 §5） */
  image: boolean;
  embedded: boolean;
}

/**
 * 建会话、接会话时多带的东西（adr-026 §3.2、§3.12）。接上旧会话时要和建的时候带同一份，漏了等于撤掉。
 * meta 是这家自己的写法（适配给的）；有 meta 就不再发标准的 systemPrompt
 */
export interface SessionSetup {
  systemPrompt?: string;
  meta?: Record<string, unknown>;
  dirs?: readonly string[];
}

/** 插话的结果：injected 进了当前这一轮；idle 现在没有一轮在跑（调用方改走正常的一轮）；failed 没成 */
export type SteerOutcome = "injected" | "idle" | "failed";

export class AgentLink {
  readonly hello: AgentHello;
  private readonly conn: acp.ClientConnection;
  private readonly transport: Transport;
  private readonly sdk: typeof acp;

  private constructor(
    sdk: typeof acp,
    conn: acp.ClientConnection,
    transport: Transport,
    hello: AgentHello,
  ) {
    this.sdk = sdk;
    this.conn = conn;
    this.transport = transport;
    this.hello = hello;
  }

  /** 连上、握手。声明 elicitation.form；不声明 fs、terminal（adr-017 §5） */
  /** agent 进程号（adr-036 §8.3）；进程内的假 agent 没有 */
  get pid(): number | undefined {
    return this.transport.pid;
  }

  static async open(
    transport: Transport,
    handlers: LinkHandlers,
    version: string,
  ): Promise<AgentLink> {
    const sdk = await loadAcp();
    const m = sdk.methods;
    let exited = false;
    // 握手还没回来进程就没了（自己退的、被强停收掉的）：握手那一步跟着失败，不一直等一个不会来的回复
    let gone: (err: Error) => void = () => {};
    const left = new Promise<never>((_, reject) => {
      gone = reject;
    });
    left.catch(() => {});
    transport.onExit((detail) => {
      exited = true;
      gone(new Error(`agent exited before the handshake: ${detail}`));
      handlers.exit(detail);
    });
    const conn = sdk
      .client({ name: "deskmate" })
      .onNotification(m.client.session.update, (ctx) =>
        handlers.update(ctx.params),
      )
      .onRequest(
        m.client.session.requestPermission,
        async (ctx) =>
          (await handlers.permission(
            ctx.params,
            ctx.signal,
          )) as acp.RequestPermissionResponse,
      )
      .onRequest(
        m.client.elicitation.create,
        async (ctx) =>
          (await handlers.elicit(
            ctx.params,
            ctx.signal,
          )) as acp.CreateElicitationResponse,
      )
      .connect(transport.target as acp.Stream);
    void conn.closed.then(() => {
      if (!exited) handlers.exit("closed");
    });
    try {
      const init = await Promise.race([
        conn.agent.request(m.agent.initialize, {
          protocolVersion: sdk.PROTOCOL_VERSION,
          clientCapabilities: { elicitation: { form: {} } },
          clientInfo: { name: "deskmate", version },
        }),
        left,
      ]);
      const caps = init.agentCapabilities ?? {};
      const sc = (caps as { sessionCapabilities?: Record<string, unknown> })
        .sessionCapabilities;
      const hello: AgentHello = {
        http: caps.mcpCapabilities?.http === true,
        resume: Boolean(sc?.resume),
        load: caps.loadSession === true,
        delete: Boolean(sc?.delete),
        close: Boolean(sc?.close),
        systemPrompt: Boolean(sc?.systemPrompt),
        dirs: Boolean(sc?.additionalDirectories),
        image: caps.promptCapabilities?.image === true,
        embedded: caps.promptCapabilities?.embeddedContext === true,
      };
      if (init.agentInfo?.name) hello.name = init.agentInfo.name;
      if (init.agentInfo?.version) hello.version = init.agentInfo.version;
      return new AgentLink(sdk, conn, transport, hello);
    } catch (err) {
      transport.kill();
      conn.close();
      throw err;
    }
  }

  /** 系统提示词有没有地方放：适配给了自己的写法，或者 agent 认标准字段。都没有的由调用方拼进第一句话 */
  carries(setup: SessionSetup | undefined): boolean {
    return (
      setup?.systemPrompt === undefined ||
      setup.meta !== undefined ||
      this.hello.systemPrompt
    );
  }

  /** setup 变成请求里多带的几个字段；agent 没报的能力不发（不认的 agent 收到会报错，不是忽略） */
  private extras(setup: SessionSetup | undefined): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (!setup) return out;
    if (setup.dirs && setup.dirs.length > 0 && this.hello.dirs)
      out.additionalDirectories = [...setup.dirs];
    if (setup.meta) out._meta = setup.meta;
    else if (setup.systemPrompt !== undefined && this.hello.systemPrompt)
      out.systemPrompt = {
        mode: "append",
        content: [{ type: "text", text: setup.systemPrompt }],
      };
    return out;
  }

  async newSession(
    cwd: string,
    mcpServers: unknown[],
    setup?: SessionSetup,
  ): Promise<{ sessionId: string; config: ConfigOption[] }> {
    const r = await this.conn.agent.request(
      this.sdk.methods.agent.session.new,
      {
        cwd,
        mcpServers: mcpServers as acp.McpServer[],
        ...this.extras(setup),
      },
    );
    return {
      sessionId: r.sessionId,
      config: readConfigOptions(r.configOptions) ?? [],
    };
  }

  /** 接上旧会话：能 resume 就 resume（不回放），否则 load（回放的内容由调用方丢掉） */
  async reopen(
    sessionId: string,
    cwd: string,
    mcpServers: unknown[],
    setup?: SessionSetup,
  ): Promise<ConfigOption[]> {
    const params = {
      sessionId,
      cwd,
      mcpServers: mcpServers as acp.McpServer[],
      ...this.extras(setup),
    };
    const m = this.sdk.methods.agent.session;
    const method = this.hello.resume
      ? m.resume
      : this.hello.load
        ? m.load
        : undefined;
    if (!method) throw new Error("agent cannot resume or load sessions");
    const r: unknown = await this.conn.agent.request(
      method as typeof m.load,
      params,
    );
    return (
      readConfigOptions(
        (r as { configOptions?: unknown } | null)?.configOptions,
      ) ?? []
    );
  }

  /** 一轮：主人的话在前，附件转成的内容块跟在后面（adr-033 §5） */
  async prompt(
    sessionId: string,
    text: string,
    extra: readonly ContentBlock[] = [],
  ): Promise<string> {
    const r = await this.conn.agent.request(
      this.sdk.methods.agent.session.prompt,
      {
        sessionId,
        // 只带附件、没说话时不发空的文字块
        prompt: [
          ...(text || extra.length === 0 ? [{ type: "text", text }] : []),
          ...extra,
        ] as acp.ContentBlock[],
      },
    );
    return r.stopReason;
  }

  /**
   * 一轮进行中插话（adr-026 §2.5）：method 是这家的扩展方法（适配给的，不是标准 ACP）。
   * 带 idleBehavior: "promptRequired"：现在没有一轮在跑时 agent 不替我们开轮，退回来由调用方走正常的一轮
   */
  async steer(
    sessionId: string,
    text: string,
    method: string,
    extra: readonly ContentBlock[] = [],
  ): Promise<SteerOutcome> {
    const r: unknown = await this.conn.agent
      .request(
        method as never,
        {
          sessionId,
          // 和 prompt 一样：话在前、附件转成的内容块在后，只带附件时不发空的文字块
          prompt: [
            ...(text || extra.length === 0 ? [{ type: "text", text }] : []),
            ...extra,
          ],
          _meta: { steering: { idleBehavior: "promptRequired" } },
        } as never,
      )
      .catch(() => undefined);
    const outcome =
      typeof r === "object" && r !== null
        ? (r as { outcome?: unknown }).outcome
        : undefined;
    return outcome === "injected"
      ? "injected"
      : outcome === "promptRequired"
        ? "idle"
        : "failed";
  }

  async cancel(sessionId: string): Promise<void> {
    await this.conn.agent.notify(this.sdk.methods.agent.session.cancel, {
      sessionId,
    });
  }

  async setConfig(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<ConfigOption[] | undefined> {
    const r = await this.conn.agent.request(
      this.sdk.methods.agent.session.setConfigOption,
      { sessionId, configId, value },
    );
    return readConfigOptions(r?.configOptions);
  }

  /** 不再要的会话：能删就删（agent 那边不留记录），不能删能关就关；都不支持就不动 */
  async discard(sessionId: string): Promise<"deleted" | "closed" | "kept"> {
    if (this.hello.delete) {
      await this.conn.agent.request(this.sdk.methods.agent.session.delete, {
        sessionId,
      });
      return "deleted";
    }
    if (this.hello.close) {
      await this.conn.agent.request(this.sdk.methods.agent.session.close, {
        sessionId,
      });
      return "closed";
    }
    return "kept";
  }

  close(): void {
    this.conn.close();
    this.transport.kill();
  }
}
