import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";

/**
 * 主进程代插件发 http（ctx.http）时的网络边界（Fable 审查第 2、6 条，2026-12-01）：
 * 代发不受浏览器的跨域和私网访问限制，所以要自己守——
 * 1. 域名解析出来落在回环、私网、链路本地、CGNAT、组播这些地址的，一律不连。
 *    在连接用的 lookup 里查，解析和连接是同一次，DNS 重绑定钻不了「查的时候是公网、连的时候变内网」的空子。
 *    只有清单里写的就是字面的本机地址（localhost、127.0.0.1）时才放行，安装确认页会单独标出来。
 * 2. 回复边收边数字节，超过上限当场中断，不会先整个读进内存。
 *
 * 198.18.0.0/15 不算内网（2026-12-01 实测）：Clash、Surge 这类代理的 fake-ip 模式把所有域名都解析到这一段，
 * 由代理再去连真地址。办公室里很常见，拦了它插件就一个请求都发不出去。代价：走 fake-ip 时看不到真地址，
 * 有人把域名解析到内网的话，是代理替我们连过去，这一层拦不住（adr-009 补记）。
 */

export interface SafeRequest {
  method: string;
  headers: Record<string, string>;
  body?: string;
}

export interface SafeReply {
  status: number;
  headers: Record<string, string>;
  body: string;
  /** 3xx 的跳转地址（调用方自己跟，每一跳都查） */
  location?: string;
}

export interface SafeOptions {
  /** 允许连本机、内网：只有清单里写的就是字面的本机地址时才给 true */
  allowPrivate: boolean;
  timeoutMs: number;
  maxBytes: number;
}

export class BlockedAddressError extends Error {}
export class TooLargeError extends Error {}

/** 这个地址是不是本机、内网或者别的不该从这里连出去的地方 */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a = 0, b = 0] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped?.[1]) return isPrivateAddress(mapped[1]);
    // 同一个映射的十六进制写法 ::ffff:7f00:1（= 127.0.0.1），换成点分再判（Fable 5.2 最后复查）
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
    if (hex?.[1] && hex[2]) {
      const hi = Number.parseInt(hex[1], 16);
      const lo = Number.parseInt(hex[2], 16);
      return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return (
      lower === "::" ||
      lower === "::1" ||
      /^f[cd]/.test(lower) ||
      /^fe[89ab]/.test(lower) ||
      /^ff/.test(lower)
    );
  }
  return true;
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | dns.LookupAddress[],
  family?: number,
) => void;

/** 连接时用的解析：解析出来有一个落在内网就整个拒绝 */
function guardedLookup(allowPrivate: boolean) {
  return (
    hostname: string,
    options: dns.LookupOptions,
    callback: LookupCallback,
  ): void => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
      if (err) return callback(err, []);
      const list = addresses as dns.LookupAddress[];
      if (!allowPrivate && list.some((a) => isPrivateAddress(a.address))) {
        return callback(
          new BlockedAddressError(`${hostname} resolves to a private address`),
          [],
        );
      }
      if (options.all) return callback(null, list);
      const first = list[0];
      if (!first) return callback(new Error(`no address for ${hostname}`), []);
      callback(null, first.address, first.family);
    });
  };
}

export function safeRequest(
  url: URL,
  req: SafeRequest,
  opts: SafeOptions,
): Promise<SafeReply> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    // 字面的 IP 不经过 lookup，要在这里查
    if (net.isIP(host) && !opts.allowPrivate && isPrivateAddress(host)) {
      return reject(new BlockedAddressError(`${host} is a private address`));
    }
    // 只认第一个结果：超限、超时以后连接上还会冒出别的错误，都不理
    let settled = false;
    const done = (err: Error | undefined, reply?: SafeReply): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err);
      else if (reply) resolve(reply);
    };
    const lib = url.protocol === "https:" ? https : http;
    const r = lib.request(
      url,
      {
        method: req.method,
        headers: req.headers,
        lookup: guardedLookup(
          opts.allowPrivate,
        ) as unknown as typeof dns.lookup,
        timeout: opts.timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > opts.maxBytes) {
            done(new TooLargeError(`reply larger than ${opts.maxBytes} bytes`));
            r.destroy();
            return;
          }
          chunks.push(c);
        });
        res.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (v !== undefined)
              headers[k] = Array.isArray(v) ? v.join(", ") : v;
          }
          const location = res.headers.location;
          done(undefined, {
            status: res.statusCode ?? 0,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
            ...(location ? { location } : {}),
          });
        });
        res.on("error", (e) => done(e));
      },
    );
    // 整体超时：连上了但一直慢慢吐数据也要停
    const timer = setTimeout(() => {
      done(new Error("timeout"));
      r.destroy();
    }, opts.timeoutMs);
    r.on("timeout", () => {
      done(new Error("timeout"));
      r.destroy();
    });
    r.on("error", (e) => done(e));
    if (req.body !== undefined) r.write(req.body);
    r.end();
  });
}
