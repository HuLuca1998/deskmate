import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import type { AgentId, ConfigOption } from "../contract/chat/views.ts";
import { readConfigOptions } from "./normalize.ts";

/**
 * 和一个 agent 进程的 ACP 连接（adr-017 §2、§3）。认识的 agent 是一张内置的表；
 * 进程经主人的登录 shell 起（和 MCP 下游一样），程序坞打开的 app 也找得到 Homebrew、nvm 装的命令。
 * 不认识 Electron，测试里换成进程内的假 agent（acp.agent()）。
 */

export interface AgentSpec {
  id: AgentId;
  name: string;
  command: string;
  args: string[];
}

export const AGENTS: Record<AgentId, AgentSpec> = {
  codex: { id: "codex", name: "Codex", command: "codex-acp", args: [] },
  agy: { id: "agy", name: "Antigravity", command: "agy", args: ["acp"] },
};

const STDERR_KEEP = 4000;

/** 起好的一个 agent：ACP 流（或进程内的假 agent）、怎么杀、退出时告诉谁 */
export interface Transport {
  target: acp.Stream | acp.AgentApp;
  kill(): void;
  onExit(cb: (detail: string) => void): void;
}

export type Launch = (spec: AgentSpec, cwd: string) => Transport;

const loginShell = () => process.env.SHELL || "/bin/zsh";

/** 真起进程：stdout 走 ACP，stderr 留最后一截，出错时给主人看 */
export const launchProcess: Launch = (spec, cwd) => {
  const proc = spawn(
    loginShell(),
    ["-lc", 'exec "$0" "$@"', spec.command, ...spec.args],
    { cwd, env: process.env, stdio: ["pipe", "pipe", "pipe"] },
  );
  let stderr = "";
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (c: string) => {
    stderr = (stderr + c).slice(-STDERR_KEEP);
  });
  const exits: ((detail: string) => void)[] = [];
  let gone = false;
  const done = (reason: string) => {
    if (gone) return;
    gone = true;
    const detail = stderr.trim().split("\n").slice(-4).join("\n") || reason;
    for (const cb of exits) cb(detail);
  };
  proc.on("error", (err) => done(err.message));
  proc.on("exit", (code, signal) => done(`exit ${code ?? signal ?? ""}`));
  return {
    target: acp.ndJsonStream(
      Writable.toWeb(proc.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(proc.stdout) as ReadableStream<Uint8Array>,
    ),
    kill: () => {
      if (!gone) proc.kill();
    },
    onExit: (cb) => exits.push(cb),
  };
};

/** 主人的登录 shell 里有没有这个命令 */
export function isInstalled(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn(loginShell(), ["-lc", 'command -v "$0"', command], {
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      proc.kill();
      resolve(false);
    }, 8000);
    proc.on("error", () => resolve(false));
    proc.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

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
}

export class AgentLink {
  readonly hello: AgentHello;
  private readonly conn: acp.ClientConnection;
  private readonly transport: Transport;

  private constructor(
    conn: acp.ClientConnection,
    transport: Transport,
    hello: AgentHello,
  ) {
    this.conn = conn;
    this.transport = transport;
    this.hello = hello;
  }

  /** 连上、握手。声明 elicitation.form；不声明 fs、terminal（adr-017 §5） */
  static async open(
    transport: Transport,
    handlers: LinkHandlers,
    version: string,
  ): Promise<AgentLink> {
    const m = acp.methods;
    let exited = false;
    transport.onExit((detail) => {
      exited = true;
      handlers.exit(detail);
    });
    const conn = acp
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
      const init = await conn.agent.request(m.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: { elicitation: { form: {} } },
        clientInfo: { name: "deskmate", version },
      });
      const caps = init.agentCapabilities ?? {};
      const sc = (caps as { sessionCapabilities?: Record<string, unknown> })
        .sessionCapabilities;
      const hello: AgentHello = {
        http: caps.mcpCapabilities?.http === true,
        resume: Boolean(sc?.resume),
        load: caps.loadSession === true,
      };
      if (init.agentInfo?.name) hello.name = init.agentInfo.name;
      if (init.agentInfo?.version) hello.version = init.agentInfo.version;
      return new AgentLink(conn, transport, hello);
    } catch (err) {
      transport.kill();
      conn.close();
      throw err;
    }
  }

  async newSession(
    cwd: string,
    mcpServers: unknown[],
  ): Promise<{ sessionId: string; config: ConfigOption[] }> {
    const r = await this.conn.agent.request(acp.methods.agent.session.new, {
      cwd,
      mcpServers: mcpServers as acp.McpServer[],
    });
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
  ): Promise<ConfigOption[]> {
    const params = {
      sessionId,
      cwd,
      mcpServers: mcpServers as acp.McpServer[],
    };
    const m = acp.methods.agent.session;
    if (this.hello.resume) {
      const r = await this.conn.agent.request(m.resume, params);
      return (
        readConfigOptions(
          (r as { configOptions?: unknown } | null)?.configOptions,
        ) ?? []
      );
    }
    if (this.hello.load) {
      const r = await this.conn.agent.request(m.load, params);
      return (
        readConfigOptions(
          (r as { configOptions?: unknown } | null)?.configOptions,
        ) ?? []
      );
    }
    throw new Error("agent cannot resume or load sessions");
  }

  async prompt(sessionId: string, text: string): Promise<string> {
    const r = await this.conn.agent.request(acp.methods.agent.session.prompt, {
      sessionId,
      prompt: [{ type: "text", text }],
    });
    return r.stopReason;
  }

  async cancel(sessionId: string): Promise<void> {
    await this.conn.agent.notify(acp.methods.agent.session.cancel, {
      sessionId,
    });
  }

  async setConfig(
    sessionId: string,
    configId: string,
    value: string,
  ): Promise<ConfigOption[] | undefined> {
    const r = await this.conn.agent.request(
      acp.methods.agent.session.setConfigOption,
      { sessionId, configId, value },
    );
    return readConfigOptions(r?.configOptions);
  }

  close(): void {
    this.conn.close();
    this.transport.kill();
  }
}
