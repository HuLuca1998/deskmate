import {
  type McpStatus,
  type McpTransport,
  scrubSecrets,
  secretValues,
} from "../contract/mcp.ts";
import { RestartPolicy } from "../supervisor/restart-policy.ts";
import type { Downstream, DownstreamTool } from "./downstream.ts";

/**
 * 下游 MCP 服务的生死（adr-016 §6）：开着的服务第一次用到时连上并拿工具清单，关了、删了就断开。
 * 只管连接这一件事；开没开、谁能用由 McpService 定。
 * 连不上、中途掉了按插件同一套退避自动重连（1 / 5 / 30 秒，十分钟里第 4 次就停在「出错」等主人）；缺密钥不重连。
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
  /** 掉线后等着重连的定时器 */
  retry?: ReturnType<typeof setTimeout>;
  /** 这次连接填进去的密钥的值：出错文字往外发之前盖掉 */
  secrets?: string[];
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
  /** 测试换掉时钟 */
  now?: () => number;
}

export class Downstreams {
  private readonly d: DownstreamsDeps;
  private readonly runtime = new Map<string, Runtime>();
  private readonly policy = new RestartPolicy();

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

  /** 断开并忘掉：关了马上再开是一次全新的连接，不会拿到上一次的结果；退避也从头数 */
  stop(id: string): void {
    this.policy.reset(id);
    const rt = this.runtime.get(id);
    if (!rt) return;
    clearTimeout(rt.retry);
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
    rt.secrets = secretValues(transport, filled);
    const clean = (text: string) => scrubSecrets(text, rt.secrets ?? []);
    this.d.starting();
    const conn = this.d.connect(
      filled,
      (reason) => {
        if (rt.conn !== conn) return;
        rt.conn = undefined;
        rt.status = "error";
        rt.error = clean(reason).slice(0, 300) || "exited";
        this.d.log?.(`mcp ${name} exited: ${clean(reason)}`);
        this.d.settled(id);
        this.retryLater(id, name, transport, rt);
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
      // 走到这里进程还活着（退了的在上面 onExit 里已经记过，这里前一行就返回了），或者是 HTTP 的：
      // 真正的原因是这条错误（握手超时、对面回的 JSON-RPC 错误），stderr 最后几行只是参考，附在后面。
      // 以前 stderr 优先：服务启动时往 stderr 打的一句日志，就把「timeout: initialize」盖成了那句日志
      const message = err instanceof Error ? err.message : String(err);
      const tail = conn.lastError();
      rt.error = clean(tail ? `${message}\n${tail}` : message).slice(0, 300);
      this.d.settled(id);
      this.retryLater(id, name, transport, rt);
    }
  }

  /** 出错了：按退避等一会儿再连；期间被停掉、删掉就作罢 */
  private retryLater(
    id: string,
    name: string,
    transport: McpTransport,
    rt: Runtime,
  ): void {
    const wait = this.policy.record(id, this.d.now?.() ?? Date.now());
    if (wait === null) {
      this.d.log?.(`mcp ${name} gave up after repeated failures`);
      return;
    }
    clearTimeout(rt.retry);
    rt.retry = setTimeout(() => {
      rt.retry = undefined;
      if (this.runtime.get(id) !== rt || rt.status !== "error") return;
      rt.status = "idle";
      void this.ensure(id, name, transport);
    }, wait);
    rt.retry.unref?.();
  }
}
