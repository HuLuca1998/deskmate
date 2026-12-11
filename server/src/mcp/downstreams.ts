import type { McpStatus, McpTransport } from "../contract/mcp.ts";
import type { Downstream, DownstreamTool } from "./downstream.ts";

/**
 * 下游 MCP 服务的生死（adr-016 §6）：开着的服务第一次用到时连上并拿工具清单，关了、删了就断开。
 * 只管连接这一件事；开没开、谁能用由 McpService 定。
 */
export type Conn = Pick<
  Downstream,
  "start" | "listTools" | "callTool" | "close" | "lastError"
>;

interface Runtime {
  conn?: Conn;
  status: McpStatus;
  error?: string;
  tools?: DownstreamTool[];
  starting?: Promise<void>;
}

export interface DownstreamsDeps {
  /** 把密钥填进连接方式；缺密钥回 undefined */
  open(id: string, t: McpTransport): Promise<McpTransport | undefined>;
  connect(t: McpTransport, onExit: (reason: string) => void, id: string): Conn;
  log?: ((line: string) => void) | undefined;
  /** 开始连了：只是管理器里的状态变了 */
  starting(): void;
  /** 连上了（带工具清单）、没连上或中途断了（不带）：agent 拿得到的工具可能变了 */
  settled(id: string, tools?: DownstreamTool[]): void;
}

export class Downstreams {
  private readonly d: DownstreamsDeps;
  private readonly runtime = new Map<string, Runtime>();

  constructor(deps: DownstreamsDeps) {
    this.d = deps;
  }

  get(id: string): Readonly<Runtime> | undefined {
    return this.runtime.get(id);
  }

  ids(): string[] {
    return [...this.runtime.keys()];
  }

  /** 没连的连上；正在连的等同一个；连着的、上次失败的（等主人重启）直接回 */
  ensure(id: string, name: string, transport: McpTransport): Promise<void> {
    const rt = this.runtime.get(id) ?? { status: "idle" as McpStatus };
    this.runtime.set(id, rt);
    if (rt.starting) return rt.starting;
    if (rt.status === "ready" || rt.status === "error")
      return Promise.resolve();
    rt.starting = this.start(id, name, transport, rt).finally(() => {
      rt.starting = undefined;
    });
    return rt.starting;
  }

  /** 断开并忘掉：关了马上再开是一次全新的连接，不会拿到上一次的结果 */
  stop(id: string): void {
    const rt = this.runtime.get(id);
    if (!rt) return;
    const conn = rt.conn;
    rt.conn = undefined;
    this.runtime.delete(id);
    conn?.close();
  }

  private async start(
    id: string,
    name: string,
    transport: McpTransport,
    rt: Runtime,
  ): Promise<void> {
    const filled = await this.d.open(id, transport);
    if (!filled) {
      rt.status = "error";
      rt.error = "err.mcp.secretMissing";
      this.d.settled(id);
      return;
    }
    rt.status = "starting";
    delete rt.error;
    this.d.starting();
    const conn = this.d.connect(
      filled,
      (reason) => {
        if (rt.conn !== conn) return;
        rt.conn = undefined;
        rt.status = "error";
        rt.error = reason.slice(0, 300) || "exited";
        this.d.log?.(`mcp ${name} exited: ${reason}`);
        this.d.settled(id);
      },
      id,
    );
    rt.conn = conn;
    try {
      await conn.start();
      const tools = await conn.listTools();
      // 期间被停掉了：这次连接作废
      if (rt.conn !== conn) return conn.close();
      rt.tools = tools;
      rt.status = "ready";
      this.d.settled(id, tools);
    } catch (err) {
      conn.close();
      if (rt.conn !== conn) return;
      rt.conn = undefined;
      rt.status = "error";
      rt.error = (
        conn.lastError() || (err instanceof Error ? err.message : String(err))
      ).slice(0, 300);
      this.d.settled(id);
    }
  }
}
