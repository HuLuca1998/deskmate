/**
 * 宿主和插件进程之间的 JSON-RPC（adr-030 §4.1）：stdio 上一行一条，和 MCP 的 stdio 一样的传法。
 * 两边对称：都能发请求（带 id，等回复）、发通知（不带 id）。收到的每一行都当 unknown 逐项检查（硬规矩 4）。
 * 这个文件两边共用：宿主 import 它，runner（插件进程里）也 import 它，所以只用 Node 自带的东西。
 */

export interface RpcError {
  code: number;
  message: string;
}

/** 对面回了错（处理函数抛了、没有这个方法）；超时、断开仍是普通 Error */
export class RemoteError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export type Message =
  | { id: number; method: string; params?: unknown }
  | { method: string; params?: unknown }
  | { id: number; result: unknown }
  | { id: number; error: RpcError };

/**
 * 一行最长 32 MB：要装得下整份插件数据（ctx.data 配额最多 16 MB，转成一行 JSON 还会再长一点），
 * 又不让对面一直不换行把内存吃光
 */
export const MAX_LINE = 32 * 1024 * 1024;

const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** 一行读成一条消息；认不出回 undefined（丢掉，不报错） */
export function readMessage(line: string): Message | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!isRec(raw)) return undefined;
  const id = raw.id;
  const hasId = typeof id === "number" && Number.isSafeInteger(id);
  if (typeof raw.method === "string" && raw.method.length <= 200)
    return hasId
      ? { id, method: raw.method, params: raw.params }
      : { method: raw.method, params: raw.params };
  if (!hasId) return undefined;
  if ("result" in raw) return { id, result: raw.result };
  if (isRec(raw.error) && typeof raw.error.message === "string")
    return {
      id,
      error: {
        code: typeof raw.error.code === "number" ? raw.error.code : -1,
        message: raw.error.message.slice(0, 2000),
      },
    };
  return undefined;
}

export type Handler = (params: unknown) => unknown;

export interface Peer {
  /** 发请求，等对面回；对面断了、超时都 reject */
  request(
    method: string,
    params?: unknown,
    timeoutMs?: number,
  ): Promise<unknown>;
  /** 发通知，不等回 */
  notify(method: string, params?: unknown): void;
  /** 收对面的请求或通知 */
  handle(method: string, fn: Handler): void;
  /** 喂进一段收到的字节（stdout / stdin 的 data） */
  feed(chunk: string): void;
  /** 对面没了：挂着的请求全部 reject */
  close(reason: string): void;
  /** 发出去还没等到回的请求有几条（插件进程退之前等它们落地） */
  waiting(): number;
}

/**
 * 一端：write 是往对面写一行（不含换行）。onBad 收到超长行、认不出的消息时调（记日志用）。
 * 请求方法没人接时回 -32601；处理函数抛错回 -32000 带它的 message。
 */
export function createPeer(
  write: (line: string) => void,
  onBad: (why: string) => void = () => {},
): Peer {
  let next = 1;
  let buffer = "";
  let closed: string | undefined;
  const pending = new Map<
    number,
    {
      resolve(v: unknown): void;
      reject(e: Error): void;
      timer?: ReturnType<typeof setTimeout>;
    }
  >();
  const handlers = new Map<string, Handler>();
  const send = (msg: Message) => {
    if (closed) return;
    write(JSON.stringify(msg));
  };

  async function dispatch(msg: Message): Promise<void> {
    if ("method" in msg) {
      const fn = handlers.get(msg.method);
      const id = "id" in msg ? msg.id : undefined;
      if (!fn) {
        if (id !== undefined)
          send({
            id,
            error: { code: -32601, message: `no method ${msg.method}` },
          });
        return;
      }
      try {
        const result = await fn(msg.params);
        if (id !== undefined) send({ id, result: result ?? null });
      } catch (err) {
        if (id !== undefined)
          send({
            id,
            error: {
              code: -32000,
              message: err instanceof Error ? err.message : String(err),
            },
          });
        else onBad(`notification ${msg.method} failed: ${String(err)}`);
      }
      return;
    }
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if ("error" in msg)
      p.reject(new RemoteError(msg.error.code, msg.error.message));
    else p.resolve(msg.result);
  }

  return {
    request(method, params, timeoutMs = 30_000) {
      if (closed) return Promise.reject(new Error(closed));
      const id = next++;
      return new Promise((resolve, reject) => {
        const entry: {
          resolve(v: unknown): void;
          reject(e: Error): void;
          timer?: ReturnType<typeof setTimeout>;
        } = { resolve, reject };
        if (timeoutMs > 0)
          entry.timer = setTimeout(() => {
            pending.delete(id);
            reject(new Error(`${method} timed out after ${timeoutMs}ms`));
          }, timeoutMs);
        pending.set(id, entry);
        send({ id, method, ...(params === undefined ? {} : { params }) });
      });
    },
    notify(method, params) {
      send({ method, ...(params === undefined ? {} : { params }) });
    },
    handle(method, fn) {
      handlers.set(method, fn);
    },
    feed(chunk) {
      buffer += chunk;
      if (buffer.length > MAX_LINE && !buffer.includes("\n")) {
        buffer = "";
        onBad("line too long");
        return;
      }
      let nl = buffer.indexOf("\n");
      while (nl >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (line) {
          const msg = readMessage(line);
          if (msg) void dispatch(msg);
          else onBad(`bad line: ${line.slice(0, 120)}`);
        }
        nl = buffer.indexOf("\n");
      }
    },
    waiting: () => pending.size,
    close(reason) {
      if (closed) return;
      closed = reason;
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(reason));
      }
      pending.clear();
    },
  };
}
